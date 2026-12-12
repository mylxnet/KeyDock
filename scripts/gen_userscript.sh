#!/usr/bin/env bash
# 生成 go:embed 用的油猴脚本副本。
# go:embed 只能引用 app/ 目录内的文件，因此把 userscript/probe.user.js
# 拷贝到 app/internal/userscript/embed/probe.user.js（该副本入库）。
# 阶段 2a 起生成标记写在文件首行，其后内容与源脚本逐字节一致。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC="$ROOT/userscript/probe.user.js"
DST_DIR="$ROOT/app/internal/userscript/embed"
DST="$DST_DIR/probe.user.js"
MARKER='// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js'

if [ ! -s "$SRC" ]; then
  echo "错误：油猴脚本源文件不存在或为空: $SRC" >&2
  exit 1
fi

mkdir -p "$DST_DIR"

# 首行写生成标记，其余内容原样拷贝，保证可重复生成。
awk -v marker="$MARKER" '
  BEGIN { print marker }
  { print }
' "$SRC" > "$DST.tmp"

mv "$DST.tmp" "$DST"
chmod 0644 "$DST"
echo "已生成 $DST"
