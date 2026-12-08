#!/bin/bash
# 每日全量回归：跑运营板块八表全量冒烟 + tsc 类型检查，结果写日志。
# 由 crontab 每日 07:00 调用；失败不阻塞任何人，只留日志供排查。
# 日志：deploy/.regression.log
export PATH=/usr/local/node20/bin:$PATH
cd /home/codem/chaohai_workbench
LOG=.regression.log
echo "[$(date '+%F %T')] 每日全量回归开始" >> $LOG

# tsc 类型检查
if npx tsc --noEmit >> $LOG 2>&1; then
  echo "[$(date '+%F %T')] tsc: PASS" >> $LOG
else
  echo "[$(date '+%F %T')] tsc: FAIL（见上方输出）" >> $LOG
fi

# 八表全量冒烟（读/写/更/删全链路）
if node scripts/check-operations.mjs >> $LOG 2>&1; then
  echo "[$(date '+%F %T')] 冒烟: 全部通过" >> $LOG
else
  echo "[$(date '+%F %T')] 冒烟: 有失败项（见上方输出）" >> $LOG
fi

echo "[$(date '+%F %T')] 每日全量回归结束" >> $LOG
