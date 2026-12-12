#!/usr/bin/env bash
# 用法：run_agent.sh <阶段号> <角色: 编码|测试第1次|测试第2次> <日志> -- <命令...>
# 启动前写「已开始」，结束后写「已结束（退出码）」。Agent 本身不需要做任何事。
set -eo pipefail
n="$1"; role="$2"; log="$3"; shift 3; [ "$1" = "--" ] && shift
S=/mnt/e/app/password/scripts/agent_status.sh
"$S" "$n" "$role" "已开始" "pid $$"
set +e; "$@" > "$log" 2>&1 < /dev/null; rc=$?; set -e
"$S" "$n" "$role" "已结束" "退出码 $rc"
exit $rc
