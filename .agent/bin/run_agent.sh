#!/usr/bin/env bash
# 用法：run_agent.sh <阶段号> <角色: 编码|测试第1次|测试第2次|…> <日志文件> -- <命令...>
# 启动前写「已开始」，结束后写「已结束（退出码）」。Agent 本身不需要写任何状态。
set -eo pipefail
[ $# -ge 4 ] || { echo "用法：$0 <阶段号> <角色> <日志> -- <命令...>" >&2; exit 2; }
n="$1"; role="$2"; log="$3"; shift 3; [ "$1" = "--" ] && shift
S="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/agent_status.sh"
mkdir -p "$(dirname "$log")"
"$S" "$n" "$role" "已开始" "pid $$"
# 记录进程组号，供 start_stage.sh 需要时整组终止（run_agent.sh 由 setsid 启动，是进程组组长）
pidf="$(dirname "$log")/.pgid_${n}_${role}"; echo "$(ps -o pgid= $$ | tr -d ' ')" > "$pidf"
set +e; "$@" > "$log" 2>&1 < /dev/null; rc=$?; set -e
rm -f "$pidf"
"$S" "$n" "$role" "已结束" "退出码 $rc"
exit $rc
