#!/usr/bin/env bash
# 用法：agent_status.sh <阶段号> <角色> <事件> [说明]
# 由启动脚本调用（不由 Agent 调用），向 doc/tasks/STATUS.md 追加一行，供监督 agent 只读文档即可判断进度。
# 项目根目录按本脚本位置自动推算（.agent/bin/ 的上两级），不写死路径。
# /mnt/<盘> 上多进程同时追加不是原子的：用 WSL 本地锁文件串行化，并写后核对。
set -eo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
f="$root/doc/tasks/STATUS.md"
lock="/tmp/agent_status_$(echo "$root" | md5sum | cut -c1-8).lock"
[ $# -ge 3 ] || { echo "用法：$0 <阶段号> <角色> <事件> [说明]" >&2; exit 2; }
mkdir -p "$(dirname "$f")"
exec 9>"$lock"; flock -w 10 9
[ -f "$f" ] || printf '# 当前阶段状态（由启动脚本自动写入，勿手改）\n\n| 时间 | 阶段 | 角色 | 事件 | 说明 |\n|---|---|---|---|---|\n' > "$f"
line="| $(date '+%F %T') | $1 | $2 | $3 | ${4:-} |"
echo "$line" >> "$f"
grep -qF "$line" "$f" || { sleep 1; echo "$line" >> "$f"; }
