#!/usr/bin/env bash
# 阶段 2b 接口冒烟测试：临时证书 + 临时 KD_ROOT，全程无需人工输入。
# 依赖：go、node（调用 app/web/shared/crypto.js 生成真实 authKey / wrappedVK，iter=100000）、curl、openssl。
# 说明：登录连续失败会按接口锁定当前 IP（与恢复共用计数）。脚本在验证 LOCKED 后重启一次服务，
#       利用「限流与锁定为内存状态，重启清零」继续 refresh/recover 流程；数据库与令牌均保留。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMPBASE=${KD_TMP_ROOT:-$HOME/build/keydock/tmp}
mkdir -p "$TMPBASE"
TMP=$(mktemp -d "$TMPBASE/stage2b.XXXXXX")
PORT=${KD_TEST_PORT:-18445}
BASE="https://127.0.0.1:$PORT/api/v1"
RESP="$TMP/resp.json"
HDRS="$TMP/headers.txt"
SERVER_LOG="$TMP/server.log"
SERVER_PID=""

export GOPATH=${GOPATH:-$HOME/build/keydock/gopath}
export GOCACHE=${GOCACHE:-$HOME/build/keydock/gocache}
export GOPROXY=${GOPROXY:-https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct}

cleanup() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

fail() {
  echo "FAIL: $*" >&2
  echo "--- 最近响应 ---" >&2
  cat "$RESP" 2>/dev/null >&2 || true
  echo >&2
  echo "--- 服务日志 ---" >&2
  tail -n 30 "$SERVER_LOG" 2>/dev/null >&2 || true
  exit 1
}

json_file_field() { # 文件 字段路径
  node -e '
    const fs = require("fs");
    const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const v = process.argv[2].split(".").reduce((o, k) => (o == null ? o : o[k]), body);
    if (v === undefined || v === null) process.exit(3);
    process.stdout.write(String(v));
  ' "$1" "$2"
}

cred() { json_file_field "$CREDS" "$1"; }
resp_field() { json_file_field "$RESP" "$1"; }

call() { # 方法 路径 [请求体] [令牌] [设备ID]
  local method=$1 path=$2 body=${3-} auth=${4-} dev=${5-}
  local args=(-sk -o "$RESP" -D "$HDRS" -w '%{http_code}' -X "$method")
  [[ -n "$dev" ]] && args+=(-H "X-KD-Device: $dev")
  [[ -n "$auth" ]] && args+=(-H "Authorization: Bearer $auth")
  if [[ -n "$body" ]]; then
    args+=(-H 'Content-Type: application/json' --data-binary "$body")
  fi
  CODE=$(curl "${args[@]}" "$BASE$path")
}

expect_code() { # 期望码 说明
  if [[ "$CODE" != "$1" ]]; then
    fail "$2：期望 HTTP $1，实际 $CODE"
  fi
}

start_server() {
  KD_ROOT="$TMP/root" KD_LISTEN="127.0.0.1:$PORT" KD_CERT="$TMP/cert.pem" KD_KEY="$TMP/key.pem" \
    "$TMP/keydock" >>"$SERVER_LOG" 2>&1 &
  SERVER_PID=$!
  local i code
  for i in $(seq 1 100); do
    code=$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PORT/api/v1/status" || true)
    if [[ "$code" == "200" ]]; then
      return 0
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      fail "服务启动后退出"
    fi
    sleep 0.1
  done
  fail "服务 10 秒内未就绪"
}

stop_server() {
  if [[ -n "$SERVER_PID" ]] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  SERVER_PID=""
}

echo "==> 准备临时证书与随机设备 ID"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" \
  -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" >/dev/null 2>&1
chmod 644 "$TMP/key.pem"
DEV_A=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')
DEV_B=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(16).toString("hex"))')

echo "==> 用 Node 调用 crypto.js 生成真实凭证（iter=100000）"
CREDS="$TMP/creds.json"
node - "$ROOT/app/web/shared/crypto.js" "$CREDS" <<'NODE'
const fs = require('fs');
const C = require(process.argv[2]);
const out = process.argv[3];
const ITER = 100000;
const b64 = (u8) => Buffer.from(u8).toString('base64');

async function deriveSet(password, salt) {
  const mk = await C.deriveMaster(password, salt, ITER);
  return { auth: await C.deriveAuth(mk), wk: await C.deriveWrapKey(mk) };
}

(async () => {
  const vk = await C.newVaultKey();
  const kdfSalt = C.randomBytes(16);
  const rkSalt = C.randomBytes(16);
  const password = 'stage2b-test-password';
  const recoveryKey = C.newRecoveryKey();
  const main = await deriveSet(password, kdfSalt);
  const rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, ITER);
  const rkAuth = await C.deriveAuth(rkMk);
  const rkWk = await C.deriveWrapKey(rkMk);

  const newKdfSalt = C.randomBytes(16);
  const newRkSalt = C.randomBytes(16);
  const newPassword = 'stage2b-new-password';
  const newRecoveryKey = C.newRecoveryKey();
  const newMain = await deriveSet(newPassword, newKdfSalt);
  const newRkMk = await C.deriveFromRecovery(newRecoveryKey, newRkSalt, ITER);
  const newRkAuth = await C.deriveAuth(newRkMk);
  const newRkWk = await C.deriveWrapKey(newRkMk);

  const authKey = b64(main.auth);
  const wrappedVK = await C.wrapVK(main.wk, vk);
  const rkAuthB64 = b64(rkAuth);
  const wrappedVKRk = await C.wrapVK(rkWk, vk);
  const newAuthKey = b64(newMain.auth);
  const newWrappedVK = await C.wrapVK(newMain.wk, vk);
  const newRkAuthB64 = b64(newRkAuth);
  const newWrappedVKRk = await C.wrapVK(newRkWk, vk);
  const badAuthKey = b64(C.randomBytes(32));

  fs.writeFileSync(out, JSON.stringify({
    kdfIter: ITER,
    kdfSalt: b64(kdfSalt),
    authKey,
    wrappedVK,
    rkSalt: b64(rkSalt),
    rkAuth: rkAuthB64,
    wrappedVKRk,
    newKdfSalt: b64(newKdfSalt),
    newAuthKey,
    newWrappedVK,
    newRkSalt: b64(newRkSalt),
    newRkAuth: newRkAuthB64,
    newWrappedVKRk,
    badAuthKey,
    // 请求体直接用 JSON.stringify 生成，避免手工拼接时嵌套 JSON 的引号未转义。
    initBody: JSON.stringify({
      kdfSalt: b64(kdfSalt), kdfIter: ITER, authKey, wrappedVK,
      rkSalt: b64(rkSalt), rkAuth: rkAuthB64, wrappedVKRk, deviceName: '冒烟设备A',
    }),
    loginBody: JSON.stringify({ authKey, deviceName: '冒烟设备A' }),
    oldLoginBody: JSON.stringify({ authKey }),
    newLoginBody: JSON.stringify({ authKey: newAuthKey }),
    wrongLoginBody: JSON.stringify({ authKey: badAuthKey }),
    recoverBody: JSON.stringify({
      rkAuth: rkAuthB64, kdfSalt: b64(newKdfSalt), authKey: newAuthKey,
      wrappedVK: newWrappedVK, rkSalt: b64(newRkSalt),
      rkAuthNew: newRkAuthB64, wrappedVKRk: newWrappedVKRk, deviceName: '冒烟设备A',
    }),
  }));
})().catch((e) => { console.error('生成凭证失败:', e); process.exit(1); });
NODE

echo "==> 构建二进制"
(cd "$ROOT/app" && CGO_ENABLED=0 go build -trimpath -o "$TMP/keydock" ./cmd/keydock)

echo "==> 启动临时 HTTPS 服务（端口 $PORT，KD_ROOT=$TMP/root）"
start_server

echo "==> 1. init（201）"
INIT_BODY=$(cred initBody)
call POST /init "$INIT_BODY" "" "$DEV_A"
expect_code 201 "init"
TOKEN_INIT=$(resp_field token)
[[ -n "$TOKEN_INIT" ]] || fail "init 未返回 token"

echo "==> 2. prelogin（200，salt 一致）"
call GET /prelogin
expect_code 200 "prelogin"
[[ "$(resp_field kdfSalt)" == "$(cred kdfSalt)" ]] || fail "prelogin 的 kdfSalt 不一致"

echo "==> 3. login（200，返回 wrappedVK）"
LOGIN_BODY=$(cred loginBody)
call POST /login "$LOGIN_BODY" "" "$DEV_A"
expect_code 200 "login"
TOKEN_LOGIN=$(resp_field token)
[[ "$(resp_field wrappedVK)" == "$(cred wrappedVK)" ]] || fail "login 的 wrappedVK 不一致"

echo "==> 4. devices（200，含当前设备）"
call GET /devices "" "$TOKEN_LOGIN" "$DEV_A"
expect_code 200 "devices"
grep -q "$DEV_A" "$RESP" || fail "devices 未包含当前设备"

echo "==> 5. 连续 5 次错误密码（401），第 6 次正确密码也应 429 LOCKED"
WRONG_BODY=$(cred wrongLoginBody)
for i in $(seq 1 5); do
  call POST /login "$WRONG_BODY" "" "$DEV_A"
  expect_code 401 "第 $i 次错误密码"
done
call POST /login "$LOGIN_BODY" "" "$DEV_A"
expect_code 429 "锁定后的正确密码"
[[ "$(resp_field error.code)" == "LOCKED" ]] || fail "锁定错误码不是 LOCKED"
grep -qi '^Retry-After:' "$HDRS" || fail "LOCKED 响应缺少 Retry-After 头"
[[ "$(resp_field retryAfter)" -gt 0 ]] || fail "LOCKED 响应缺少 retryAfter"

echo "==> 6. 重启服务清空内存锁定（数据库与令牌保留）"
stop_server
start_server

echo "==> 7. token/refresh（200，旧令牌立即失效）"
call POST /token/refresh "" "$TOKEN_LOGIN" "$DEV_A"
expect_code 200 "refresh"
TOKEN_REFRESHED=$(resp_field token)
[[ "$TOKEN_REFRESHED" != "$TOKEN_LOGIN" ]] || fail "refresh 令牌未变化"
call GET /devices "" "$TOKEN_LOGIN" "$DEV_A"
expect_code 401 "refresh 后的旧令牌"

echo "==> 8. recover（200，单事务替换凭证并吊销全部令牌）"
RECOVER_BODY=$(cred recoverBody)
call POST /recover "$RECOVER_BODY" "" "$DEV_A"
expect_code 200 "recover"
TOKEN_RECOVER=$(resp_field token)
call GET /devices "" "$TOKEN_REFRESHED" "$DEV_A"
expect_code 401 "recover 前的旧令牌"

echo "==> 9. 旧主密码失效（401），新主密码可登录（200）"
OLD_LOGIN=$(cred oldLoginBody)
call POST /login "$OLD_LOGIN" "" "$DEV_B"
expect_code 401 "旧主密码"
NEW_LOGIN=$(cred newLoginBody)
call POST /login "$NEW_LOGIN" "" "$DEV_B"
expect_code 200 "新主密码"
TOKEN_NEW_LOGIN=$(resp_field token)

echo "==> 10. sessions/revoke-all（200，含当前令牌）"
call POST /sessions/revoke-all "" "$TOKEN_RECOVER" "$DEV_A"
expect_code 200 "revoke-all"
REVOKED=$(resp_field revoked)
[[ "$REVOKED" -ge 1 ]] || fail "revoked 数量异常: $REVOKED"
call GET /devices "" "$TOKEN_RECOVER" "$DEV_A"
expect_code 401 "revoke-all 后的当前令牌"
call GET /devices "" "$TOKEN_NEW_LOGIN" "$DEV_B"
expect_code 401 "revoke-all 后的其他令牌"

echo "==> 11. 日志中不得出现 authKey 或令牌原文"
for secret in "$(cred authKey)" "$(cred rkAuth)" "$TOKEN_INIT" "$TOKEN_RECOVER"; do
  if grep -qF "$secret" "$SERVER_LOG"; then
    fail "日志出现敏感原文"
  fi
done

echo "==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all"
