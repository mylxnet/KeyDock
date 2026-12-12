#!/usr/bin/env bash
# 用法：agent_status.sh <阶段号> <角色> <事件> [说明]
# 由启动脚本调用（不由 Agent 调用），向 doc/tasks/STATUS.md 追加一行，供监督 agent 只读文档即可判断进度。
set -eo pipefail
f=/mnt/e/app/password/doc/tasks/STATUS.md
[ -f "$f" ] || printf '# 当前阶段状态（由启动脚本自动写入，勿手改）\n\n| 时间 | 阶段 | 角色 | 事件 | 说明 |\n|---|---|---|---|---|\n' > "$f"
echo "| $(date '+%F %T') | $1 | $2 | $3 | ${4:-} |" >> "$f"
