#!/usr/bin/env bash
# 用法：wait_then_run.sh <等待的文件> <最长等待分钟> <日志文件> -- <要执行的命令...>
# 只用 sleep + 文件检查等待，不调用任何模型；文件出现后执行一次命令，超时则写日志退出。
set -eo pipefail
target="$1"; max_min="$2"; log="$3"; shift 3
[ "$1" = "--" ] && shift
deadline=$(( $(date +%s) + max_min * 60 ))
echo "$(date '+%F %T') 开始等待 $target（最长 ${max_min} 分钟）" >> "$log"
while [ ! -s "$target" ]; do
  if [ "$(date +%s)" -ge "$deadline" ]; then
    echo "$(date '+%F %T') 超时，未执行命令" >> "$log"; exit 2
  fi
  sleep 30
done
echo "$(date '+%F %T') 已出现 $target，开始执行：$*" >> "$log"
set +e
"$@" >> "$log" 2>&1; rc=$?
echo "$(date '+%F %T') 命令结束，退出码 $rc" >> "$log"
exit $rc
