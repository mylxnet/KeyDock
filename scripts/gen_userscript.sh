#!/usr/bin/env bash
# 生成 go:embed 用的油猴脚本模板副本。
#
# go:embed 只能引用 app/ 目录内的文件，因此把 userscript/keydock.user.js 与
# 它依赖的模块拼接成单文件，写到 app/internal/userscript/embed/keydock.user.js（副本入库）。
#
# 拼接顺序固定为：元数据头 → vendor/noble → crypto-pure → shared/api → shared/psl → shared/vault → cache → 脚本主体。
# 占位符（__KD_VERSION__ / __KD_PUBLIC_URL__ / __KD_HOST__）保留原样，
# 由服务端 userscript.Render 在响应时注入，构建脚本不做替换。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TPL="$ROOT/userscript/keydock.user.js"
DST_DIR="$ROOT/app/internal/userscript/embed"
DST="$DST_DIR/keydock.user.js"
MARKER='// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/keydock.user.js 与 userscript/vendor/noble/'

VERSION=$(tr -d ' \r\n' < "$ROOT/VERSION")
[ -n "$VERSION" ] || { echo "错误：VERSION 为空" >&2; exit 1; }

# 参与拼接的模块（顺序敏感）。
MODULES=(
  "userscript/vendor/noble/noble.bundle.js"
  "userscript/crypto-pure.js"
  "app/web/shared/api.js"
  "app/web/shared/psl.js"
  "app/web/js/vault.js"
  "userscript/cache.js"
)

[ -s "$TPL" ] || { echo "错误：脚本模板不存在或为空: $TPL" >&2; exit 1; }
for m in "${MODULES[@]}"; do
  [ -s "$ROOT/$m" ] || { echo "错误：模块不存在或为空: $m" >&2; exit 1; }
done

grep -q '^// __KEYDOCK_BUNDLED_MODULES__$' "$TPL" || {
  echo "错误：模板缺少拼接占位行 // __KEYDOCK_BUNDLED_MODULES__" >&2
  exit 1
}

BUNDLE=$(mktemp)
trap 'rm -f "$BUNDLE"' EXIT

: > "$BUNDLE"
for m in "${MODULES[@]}"; do
  {
    echo "// ==== 来源：$m ===="
    cat "$ROOT/$m"
    echo
  } >> "$BUNDLE"

  # Tampermonkey 在 @grant 模式下整段脚本处于函数作用域，vendor 束的 var KDNoble
  # 不会自动成为全局属性；紧跟着补一次导出，供后续模块读取。
  if [ "$m" = "userscript/vendor/noble/noble.bundle.js" ]; then
    echo 'if (typeof globalThis !== "undefined" && typeof KDNoble !== "undefined") globalThis.KDNoble = KDNoble;' >> "$BUNDLE"
    echo >> "$BUNDLE"
  fi
done

mkdir -p "$DST_DIR"
awk -v marker="$MARKER" -v bundle="$BUNDLE" '
  NR == 1 { print marker }
  /^\/\/ __KEYDOCK_BUNDLED_MODULES__$/ {
    while ((getline line < bundle) > 0) print line
    close(bundle)
    next
  }
  { print }
' "$TPL" > "$DST.tmp"

# 占位符必须保留，否则服务端注入会失效。
for ph in __KD_VERSION__ __KD_PUBLIC_URL__ __KD_HOST__ __KD_NAME__ __KD_NS__ __KD_FILE__ __KD_META_MATCH__ __KD_LAN_MODE__; do
  grep -q "$ph" "$DST.tmp" || { echo "错误：生成结果缺少占位符 $ph" >&2; rm -f "$DST.tmp"; exit 1; }
done

mv "$DST.tmp" "$DST"
chmod 0644 "$DST"

# 纯 JS 加密后端副本：内网 HTTP 页面的管理后台没有 crypto.subtle，
# 由服务端以 /shared/crypto-pure.js 提供给后台页面使用（内容与脚本内拼接一致）。
PURE_DST="$DST_DIR/crypto-pure.js"
{
  echo "$MARKER"
  echo "// ==== 来源：userscript/vendor/noble/noble.bundle.js ===="
  cat "$ROOT/userscript/vendor/noble/noble.bundle.js"
  echo
  echo "// ==== 来源：userscript/crypto-pure.js ===="
  cat "$ROOT/userscript/crypto-pure.js"
  echo
} > "$PURE_DST.tmp"
mv "$PURE_DST.tmp" "$PURE_DST"
chmod 0644 "$PURE_DST"

echo "已生成 $DST（版本 $VERSION，$(wc -c < "$DST") 字节）"
echo "已生成 $PURE_DST（$(wc -c < "$PURE_DST") 字节）"
