#!/usr/bin/env bash
# 用法：agent_status.sh <阶段号> <角色> <事件> [说明]
# 由启动脚本调用（不由 Agent 调用），向 doc/tasks/STATUS.md 追加一行，供监督 agent 只读文档即可判断进度。
# 多个进程可能同时写入（/mnt/e 上追加不是原子的），用 WSL 本地锁文件串行化。
set -eo pipefail
f=/mnt/e/app/password/doc/tasks/STATUS.md
lock=/tmp/keydock_status.lock
exec 9>"$lock"; flock -w 10 9
[ -f "$f" ] || printf '# 当前阶段状态（由启动脚本自动写入，勿手改）\n\n| 时间 | 阶段 | 角色 | 事件 | 说明 |\n|---|---|---|---|---|\n' > "$f"
line="| $(date '+%F %T') | $1 | $2 | $3 | ${4:-} |"
echo "$line" >> "$f"
grep -qF "$line" "$f" || { sleep 1; echo "$line" >> "$f"; }
