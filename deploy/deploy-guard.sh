#!/usr/bin/env bash
# 部署闭环守护：每分钟由 crontab 调用，监控「远端 main → 线上版本」的一致性。
# 解决的流程缺口（2026-11-27 复盘）：
#   ① 构建失败等异常只写 .deploy.log，无人知道线上卡在旧版本；
#   ② 失败靠人工救，恢复慢。
# 机制：
#   - 远端 main 与线上 /api/version 的 commit 不一致超过 DELAY_MIN 分钟 → 触发一次 auto-update.sh（自愈）；
#   - 远端领先且本地 HEAD 可安全 fast-forward 时，先把本地快进拉齐再自愈（2026-12-10 缺陷 7205200835：
#     外部经 GitHub PR 合入 main 的提交原先没有任何拉取环节，永远无法自动上线）；
#   - 自愈后仍不一致 → 通过飞书 webhook 告警（一天最多一次，避免轰炸）；
#   - 本地有已提交未推送内容也提示（防止「以为部署了其实没推送」）。
# 幂等：无异常时零输出、零副作用。
set -uo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"
export PATH="/usr/local/node20/bin:$PATH"

# 允许的延迟：auto-update */2 分钟一跑，用户要求最多等 2 分钟 → 2 分钟即介入
DELAY_MIN=2
# 告警去重：同一天最多告一次
STATE_FILE=".deploy-guard-state"
WEBHOOK_FILE="deploy/.alert-webhook"

now_epoch=$(date +%s)

# ---------- 工具 ----------

# 读 .build-info 的 commit（线上版本 = 正在运行的构建）
built_commit() {
  [ -f .build-info ] || return 0
  sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' .build-info
}

# 读 .build-info 的 builtAt 并转 epoch（秒）
built_epoch() {
  [ -f .build-info ] || return 0
  local t
  t=$(sed -n 's/.*"builtAt":"\([^"]*\)".*/\1/p' .build-info)
  [ -n "$t" ] || return 0
  date -d "$t" +%s 2>/dev/null || return 0
}

send_alert() {
  local text="$1"
  # 未配置 webhook 则只写日志（本地可见），不报错
  if [ -f "$WEBHOOK_FILE" ]; then
    local url
    url=$(head -n1 "$WEBHOOK_FILE" | tr -d '[:space:]')
    if [ -n "$url" ]; then
      # msg_type=text，内容走 JSON 参数，无敏感信息
      curl -sS -m 10 -H 'Content-Type: application/json' \
        -d "{\"msg_type\":\"text\",\"content\":{\"text\":$(printf '%s' "$text" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))' 2>/dev/null || echo "\"(告警内容序列化失败)\"")}}" \
        "$url" >/dev/null 2>&1 || true
    fi
  fi
  echo "[deploy-guard $(date '+%F %T')] $text"
}

# ---------- 主检查 ----------
# 架构说明（2026-12-08）：本地仓库已是唯一事实源，部署由本地 HEAD 驱动（auto-update.sh），
# GitHub 仅作异步备份（deploy/mirror-push.sh 低频推送）。
# 本守护脚本继续负责「远端备份落后于线上」的告警兜底：远端有、本地没有的提交
# 分为两种情况——① GitHub 上出现服务器还没拉到的新提交（多端协作/紧急热修）；
# ② 备份镜像长时间未推送成功。判断依据仍是 fetch 对账 + 提交时间。

# 1. fetch 远端（网络失败不告警，下一分钟重试）
if ! timeout 20 git fetch origin main --quiet 2>/dev/null; then
  exit 0
fi
REMOTE=$(git rev-parse origin/main)
BUILT=$(built_commit)

if [ "$REMOTE" = "$BUILT" ]; then
  # 线上与远端一致，一切正常；顺带清掉过期的延迟状态
  [ -f "$STATE_FILE" ] && rm -f "$STATE_FILE"
  exit 0
fi

# 2. 不一致：先分清方向
if git merge-base --is-ancestor "$REMOTE" "$BUILT"; then
  # 本地领先远端：线上跑的是服务器本地已提交的代码，部署完全正常（本地即事实源）。
  # 备份是否同步由 mirror-push.sh 自行负责（带超时和重试），此处不再告警，避免双源重复。
  exit 0
fi

# 远端领先线上：是新提交刚到，还是卡住了？
#    判断依据：远端提交时间。若远端最新提交已超过 DELAY_MIN 分钟还没上线 → 异常。
REMOTE_TIME=$(git log -1 --format=%ct "$REMOTE" 2>/dev/null || echo 0)
AGE_MIN=$(( (now_epoch - REMOTE_TIME) / 60 ))

if [ "$AGE_MIN" -lt "$DELAY_MIN" ]; then
  # 新提交刚到，等 auto-update 正常节奏，不算异常
  exit 0
fi

# 3. 确认线上接口报的版本与 .build-info 一致（避免 .build-info 造假）
ONLINE=$(curl -s -m 10 http://127.0.0.1:3100/api/version 2>/dev/null | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p')
if [ "$ONLINE" != "$BUILT" ]; then
  BUILT="$ONLINE" # 以线上接口为准
fi

# 4. 异常：先自愈（触发一次 auto-update，它自带互斥锁与构建流程）
echo "[deploy-guard $(date '+%F %T')] 检测到部署落后（远端 $REMOTE / 线上 $BUILT，落后 ${AGE_MIN} 分钟），尝试自愈"

# 4a. 先尝试把本地 HEAD 快进拉齐到远端（2026-12-10 缺陷 7205200835）：
#     外部（如飞书项目 CodeM 节点经 GitHub PR）合入 main 的提交，本地没有任何拉取环节时，
#     本地 HEAD 不动，auto-update 只会「已是最新」退出，自愈对该场景无效。
#     仅当本地 HEAD 是远端祖先（可纯 fast-forward、无本地独立提交）时才拉齐；
#     分叉或工作区异常时不动本地分支——「本地仓库为唯一事实源」的既定决策不被破坏，走下方常规自愈+告警。
if git merge-base --is-ancestor HEAD "$REMOTE"; then
  # 与 auto-update 共用部署锁：避免构建进行中改源码出现新旧混合构建；锁忙则本轮放弃、下一分钟重试
  if flock -n .deploy.lock git merge --ff-only "$REMOTE" >/dev/null 2>&1; then
    echo "[deploy-guard $(date '+%F %T')] 本地 HEAD 已安全快进到 ${REMOTE:0:7}（拉齐远端领先提交），触发构建"
  else
    echo "[deploy-guard $(date '+%F %T')] fast-forward 未执行（部署锁忙或工作区异常），转常规自愈/告警"
  fi
fi

bash deploy/auto-update.sh

# 5. 自愈后复查；仍失败 → 告警（当天去重）
NEW_BUILT=$(curl -s -m 10 http://127.0.0.1:3100/api/version 2>/dev/null | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p')
if [ "$NEW_BUILT" != "$REMOTE" ]; then
  TODAY=$(date '+%F')
  LAST_ALERT=$(sed -n '1p' "$STATE_FILE" 2>/dev/null)
  if [ "$LAST_ALERT" != "$TODAY" ]; then
    # 本地是否有未推送提交（供告警信息判断原因）
    UNPUSHED=$(git rev-list --count origin/main..HEAD)
    EXTRA=""
    if [ "$UNPUSHED" -gt 0 ]; then
      EXTRA="；注意：服务器本地还有 ${UNPUSHED} 个已提交未推送的 commit（远端落后于本地）"
    fi
    printf '%s\n%s\n' "$TODAY" "$(date '+%s')" >"$STATE_FILE"
    send_alert "【潮海顾问工作台】部署异常：远端 main 为 ${REMOTE:0:7}，线上仍为 ${NEW_BUILT:0:7}（自愈失败）。请检查服务器 .deploy.log${EXTRA}"
  fi
fi

exit 0
