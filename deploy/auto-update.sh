#!/usr/bin/env bash
# 自动更新：拉取 origin/main → 有新提交才构建+重启 → 写 .build-info 版本文件
# 由 crontab 定时调用；也可手动执行：auto-update.sh
# 幂等：无新提交时什么都不做，不打断线上服务。
set -uo pipefail

APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$APP_DIR"

# cron 的精简环境不含自定义 PATH（node/npm 装在 /usr/local/node20/bin），
# 不补齐会导致 "npm: command not found"、构建永远失败，线上停留在旧版本
export PATH="/usr/local/node20/bin:$PATH"

LOCK_FILE=".deploy.lock"
LOG_TAG="[auto-update $(date '+%F %T')]"

# ---------- 互斥锁：flock 内核级 ----------
# 进程无论正常退出还是被杀/崩溃，内核都会自动释放锁，不会出现「锁卡死不释放」；
# 锁文件本身会留在磁盘上，但它只在持有期间有效，空文件不阻塞任何人。
exec 9>"$LOCK_FILE"
if ! flock -n 9; then
  echo "$LOG_TAG 上一次更新仍在进行，跳过"
  exit 0
fi

# ---------- 1. 拉取远端 main ----------
# fetch 加 30 秒超时：github 网络抖动时 TCP 超时可挂数分钟并占住部署锁，
# 曾实测 17:02 一轮 fetch 挂起、后续 */2 轮次连续「上一次更新仍在进行」
timeout 30 git fetch origin main --quiet 2>&1 || { echo "$LOG_TAG git fetch 失败/超时（网络），本次跳过"; exit 0; }
LOCAL=$(git rev-parse HEAD)
REMOTE=$(git rev-parse origin/main)

# 只统计「远端有、本地没有」的提交；本地领先远端（如脚本刚提交未推送）不算新版本
NEW_COUNT=$(git rev-list --count HEAD..origin/main)

# 上次成功构建的版本（.build-info 的 commit）：HEAD 已前进但从未成功构建过
# （如上次构建失败遗留）时，即使无新提交也要重新构建，否则该提交会被永久跳过
BUILT_COMMIT=""
if [ -f ".build-info" ]; then
  BUILT_COMMIT=$(sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p' .build-info)
fi

if [ "$NEW_COUNT" -eq 0 ] && [ "$BUILT_COMMIT" = "$LOCAL" ]; then
  echo "$LOG_TAG 已是最新 ($LOCAL)，无需更新"
  exit 0
fi

if [ "$NEW_COUNT" -gt 0 ]; then
  echo "$LOG_TAG 发现新提交 $LOCAL → $REMOTE，开始更新"

  # ---------- 2. ff-only 合并（本地有冲突改动则中止，不动线上） ----------
  if ! git merge --ff-only origin/main; then
    echo "$LOG_TAG 本地有未提交改动阻碍合并，中止本次更新（服务未受影响）"
    exit 1
  fi
else
  echo "$LOG_TAG 本地版本尚未成功构建（$BUILT_COMMIT → $LOCAL），重试构建"
fi

# ---------- 3. 构建（失败则保持旧构建继续跑） ----------
if ! npm run build --silent; then
  echo "$LOG_TAG 构建失败，保持旧版本运行，中止本次更新"
  git rev-parse HEAD >&2
  exit 1
fi

# ---------- 4. 重启服务 ----------
# 注意：服务进程若继承本脚本的锁 fd（fd 9），部署锁会被长期持有、永不释放
# （实测：next-server 继承 fd 后，后续所有轮次都「上一次更新仍在进行」）。
# 所以重启时显式关闭 fd 9，让子进程拿不到锁描述符。
bash deploy/run-service.sh restart 9>&-
sleep 5

# ---------- 5. 自检：本地 HTTP 必须 200，否则报错（不回滚，人工介入） ----------
CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "http://127.0.0.1:3100/login" || echo 000)
if [ "$CODE" != "200" ]; then
  echo "$LOG_TAG 更新后自检失败 (HTTP $CODE)，请人工检查 .next-server.log"
  exit 1
fi

# ---------- 6. 写版本文件（/api/version 原样读出，供人工核对线上版本） ----------
printf '{"commit":"%s","builtAt":"%s"}\n' \
  "$(git rev-parse HEAD)" \
  "$(date '+%F %T')" >.build-info

echo "$LOG_TAG 更新完成：$(git rev-parse --short HEAD) 自检 200"
