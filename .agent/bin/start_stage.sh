#!/usr/bin/env bash
# 用法：start_stage.sh <阶段号> [最长等待分钟=90]
# 同时后台启动：编码 Agent、测试 Agent 第 1 次；等待编码报告出现后，
# 先终止仍未退出的测试第 1 次（记「已终止」），再启动测试第 2 次。
# 编码 / 测试使用的命令与模型在 .agent/agents.env 中配置（开工前必须先问用户用哪个模型）。
set -eo pipefail
[ $# -ge 1 ] || { echo "用法：$0 <阶段号> [最长等待分钟]" >&2; exit 2; }
N="$1"; WAIT="${2:-90}"
B="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; R="$(cd "$B/../.." && pwd)"
# shellcheck disable=SC1091
. "$R/.agent/agents.env"
export PATH="$HOME/bin:$HOME/.local/bin:/usr/local/node/bin:$PATH"
L="${LOG_DIR:-$HOME/build/$(basename "$R")/logs}"; mkdir -p "$L"
for f in RULES.md "stage$N.md" "stage${N}_interfaces.md"; do [ -s "$R/doc/tasks/$f" ] || { echo "缺少 doc/tasks/$f" >&2; exit 1; }; done
P="请先完整阅读 doc/tasks/RULES.md、doc/tasks/stage$N.md、doc/tasks/stage${N}_interfaces.md 以及其中引用的 doc/PROJECT.md 章节。"
CODE_P="$P 你是编码 Agent，按 stage$N.md 的编码任务完成阶段 $N，严格遵守 RULES.md，逐模块编译/测试并记录 doc/tasks/stage${N}_progress.md，最后写 doc/tasks/stage${N}_report.md。"
T1_P="$P 你是测试 Agent，这是第 1 次运行：只按 stage${N}_interfaces.md 和 stage$N.md 的测试任务写黑盒测试，不要看实现代码；不等待、不轮询，能编译的先编译，写完在 doc/tasks/stage${N}_test_progress.md 记录用例清单后立即退出。"
T2_P="$P 你是测试 Agent，这是第 2 次运行：编码报告 doc/tasks/stage${N}_report.md 已出现。请重新编译并全量运行测试，补齐缺漏用例，输出缺陷单，并写 doc/tasks/stage${N}_test_report.md。仍然不要看实现代码。"
cd "$R"
setsid nohup "$B/run_agent.sh" "$N" 编码 "$L/code_stage$N.log" -- $CODE_CMD "$CODE_P" >/dev/null 2>&1 </dev/null & disown
sleep 2   # 错开两个「已开始」的写入
setsid nohup "$B/run_agent.sh" "$N" 测试第1次 "$L/test_stage${N}_r1.log" -- $TEST_CMD "$T1_P" >/dev/null 2>&1 </dev/null & disown
printf '%s\n' "$T2_P" > "$L/.t2_prompt_$N"
setsid nohup "$B/wait_then_run.sh" "$R/doc/tasks/stage${N}_report.md" "$WAIT" "$L/wait_stage$N.log" -- bash -c '
  N="$1"; B="$2"; L="$3"; shift 3
  f="$L/.pgid_${N}_测试第1次"
  if [ -s "$f" ]; then pg=$(cat "$f"); kill -TERM -- "-$pg" 2>/dev/null || true; sleep 2; kill -KILL -- "-$pg" 2>/dev/null || true; rm -f "$f"
    "$B/agent_status.sh" "$N" 测试第1次 已终止 "编码报告已出现仍未退出，整组终止（进程组 $pg）"; fi
  exec "$B/run_agent.sh" "$N" 测试第2次 "$L/test_stage${N}_r2.log" -- "$@" "$(cat "$L/.t2_prompt_$N")"
' _ "$N" "$B" "$L" $TEST_CMD >/dev/null 2>&1 </dev/null & disown
sleep 6
pgrep -af "run_agent.sh $N |wait_then_run" | cut -c1-120 || true
tail -3 "$R/doc/tasks/STATUS.md"
