#!/usr/bin/env bash
# 异步镜像推送（2026-12-08 架构调整）：把服务器本地 main 同步 push 到 GitHub。
# GitHub 在本架构中只是异地备份，不参与部署关键路径：
#   - push 失败仅记录日志 + 飞书告警（当天一次），不影响上线与服务；
#   - 每次运行先 fetch 对账，远端有本地没有的提交时先 pull 再推（防止多端提交分叉）；
#   - 由 crontab 低频调用（*/10 分钟），也可手动执行。
set -uo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

LOG_TAG="[mirror-push $(date '+%F %T')]"
WEBHOOK_FILE="deploy/.alert-webhook"
# 告警去重：同一天最多告一次（避免网络持续故障时每 10 分钟轰炸飞书群）
STATE_FILE=".mirror-push-state"

send_alert() {
  local text="$1"
  TODAY=$(date '+%F')
  LAST_ALERT=$(sed -n '1p' "$STATE_FILE" 2>/dev/null)
  if [ "$LAST_ALERT" = "$TODAY" ]; then
    echo "$LOG_TAG 今日已告警过，跳过飞书通知"
    return 0
  fi
  printf '%s\n%s\n' "$TODAY" "$(date '+%s')" >"$STATE_FILE"
  if [ -f "$WEBHOOK_FILE" ]; then
    local url
    url=$(head -n1 "$WEBHOOK_FILE" | tr -d '[:space:]')
    if [ -n "$url" ]; then
      curl -sS -m 10 -H 'Content-Type: application/json' \
        -d "{\"msg_type\":\"text\",\"content\":{\"text\":$(printf '%s' "$text" | python3 -c 'import json,sys; print(json.dumps(sys.stdin.read()))' 2>/dev/null || echo "\"(告警内容序列化失败)\"")}}" \
        "$url" >/dev/null 2>&1 || true
    fi
  fi
}

# ---------- 1. 待推送量（无网络操作，纯本地计算） ----------
UNPUSHED=$(git rev-list --count origin/main..HEAD 2>/dev/null || echo 0)
if [ "$UNPUSHED" -eq 0 ]; then
  echo "$LOG_TAG 无待推送提交，跳过"
  exit 0
fi

echo "$LOG_TAG 检测到 ${UNPUSHED} 个待推送提交，开始对账推送"

# ---------- 2. 对账 fetch（超时保护，失败仅告警不阻塞任何人） ----------
# 先确认远端没有本地缺失的提交（多端协作场景），避免强推覆盖别人的工作。
# fetch 失败说明网络/GitHub 暂时不可达：记录告警后静默退出，下一轮再试。
if ! timeout 30 git fetch origin main --quiet 2>&1; then
  echo "$LOG_TAG git fetch 失败/超时（网络），本轮跳过，稍后自动重试"
  send_alert "【潮海顾问工作台】镜像备份提醒：服务器 → GitHub 的备份推送暂未完成（网络原因），部署不受影响，会自动重试"
  exit 0
fi

# fetch 后远端出现本地没有的提交（多端分叉）：先拉平再推，不覆盖任何人的提交
if [ "$(git rev-list --count HEAD..origin/main)" -gt 0 ]; then
  echo "$LOG_TAG 远端有本地缺失的提交，先 pull 再推"
  if ! git merge --ff-only origin/main 2>&1; then
    echo "$LOG_TAG 本地与远端分叉，无法 ff 合并，需人工处理（服务不受影响）"
    send_alert "【潮海顾问工作台】镜像备份异常：本地与 GitHub main 出现分叉，需人工处理；部署不受影响"
    exit 1
  fi
fi

# ---------- 3. 推送（失败仅告警，不阻塞任何事） ----------
# push 前 ff 检查：远端在 fetch 之后又前进属极端并发，push 会被拒，留给下一轮
if ! timeout 60 git push origin HEAD:main 2>&1; then
  echo "$LOG_TAG git push 失败（网络或权限），本轮跳过，稍后自动重试"
  send_alert "【潮海顾问工作台】镜像备份提醒：GitHub 备份推送失败（已提交 ${UNPUSHED} 个 commit 未备份），部署不受影响，会自动重试"
  exit 0
fi

echo "$LOG_TAG 推送完成：$(git rev-parse --short HEAD) → GitHub main（共 ${UNPUSHED} 个提交）"
