#!/usr/bin/env bash
# 阶段 2d 备份 / 目录 / 恢复 / 证书热加载端到端测试。
# 临时证书 + 临时 KD_ROOT，全程无需人工输入；结束自动停服务并删除临时目录。
# 依赖：go、node（调用 app/web/shared/crypto.js 生成真实凭证与密文）、openssl、curl、sqlite3。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMPBASE=${KD_TMP_ROOT:-$HOME/build/keydock/tmp}
mkdir -p "$TMPBASE"
TMP=$(mktemp -d "$TMPBASE/stage2d.XXXXXX")
PORT=${KD_TEST_PORT:-18447}
BASE="https://127.0.0.1:$PORT/api/v1"
RESP="$TMP/resp.json"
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
  echo "--- 服务日志（最近 40 行）---" >&2
  tail -n 40 "$SERVER_LOG" 2>/dev/null >&2 || true
  exit 1
}

# field <json 文件> <点分字段>
field() {
  node -e '
    const fs = require("fs");
    const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const v = process.argv[2].split(".").reduce((o, k) => (o == null ? o : o[k]), body);
    if (v === undefined || v === null) process.exit(3);
    process.stdout.write(String(v));
  ' "$1" "$2"
}

# api <方法> <路径> <令牌> <设备> [JSON 请求体]；状态码写入 stdout，响应写入 $RESP
api() {
  local method=$1 path=$2 token=$3 device=$4 body=${5-}
  local args=(-sk -X "$method" -o "$RESP" -w '%{http_code}')
  [[ -n "$token" ]] && args+=(-H "Authorization: Bearer $token")
  [[ -n "$device" ]] && args+=(-H "X-KD-Device: $device")
  if [[ -n "$body" ]]; then
    args+=(-H "Content-Type: application/json" --data-binary "$body")
  fi
  curl "${args[@]}" "$BASE$path"
}

expect_error() { # 期望错误码
  local code
  code=$(field "$RESP" error.code 2>/dev/null) || fail "响应不是错误体: $(cat "$RESP")"
  [[ "$code" == "$1" ]] || fail "错误码 = $code, want $1（$(cat "$RESP")）"
}

start_server() {
  KD_ROOT="$TMP/root" KD_LISTEN="127.0.0.1:$PORT" KD_CERT="$TMP/cert.pem" KD_KEY="$TMP/key.pem" \
    KD_CERT_CHECK=2s "$TMP/keydock" >>"$SERVER_LOG" 2>&1 &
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

echo "==> 准备临时证书"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" \
  -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" >/dev/null 2>&1

echo "==> 构建二进制"
(cd "$ROOT/app" && CGO_ENABLED=0 go build -trimpath -o "$TMP/keydock" ./cmd/keydock)

echo "==> 启动临时 HTTPS 服务（端口 $PORT，KD_ROOT=$TMP/root）"
start_server

echo "==> 初始化并推送 2 条"
NODE_TLS_REJECT_UNAUTHORIZED=0 node - "$ROOT/app/web/shared/crypto.js" "$BASE" "$TMP/phase1.json" <<'NODE'
const fs = require('fs');
const crypto = require('node:crypto');
const C = require(process.argv[2]);
const BASE = process.argv[3];
const OUT = process.argv[4];
const ITER = 100000;
const b64 = (u8) => Buffer.from(u8).toString('base64');

async function api(method, path, { token, device, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (device) headers['X-KD-Device'] = device;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 保留原文 */ }
  return { status: res.status, body: json, text };
}

function expect(cond, message) {
  if (!cond) throw new Error(message);
}

(async () => {
  const device = crypto.randomBytes(16).toString('hex');
  const vk = await C.newVaultKey();
  const kdfSalt = C.randomBytes(16);
  const rkSalt = C.randomBytes(16);
  const password = 'stage2d-test-password';
  const recoveryKey = C.newRecoveryKey();
  const mk = await C.deriveMaster(password, kdfSalt, ITER);
  const auth = await C.deriveAuth(mk);
  const wk = await C.deriveWrapKey(mk);
  const rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, ITER);
  const rkAuth = await C.deriveAuth(rkMk);
  const rkWk = await C.deriveWrapKey(rkMk);
  const wrappedVK = await C.wrapVK(wk, vk);
  const wrappedVKRk = await C.wrapVK(rkWk, vk);

  let r = await api('POST', '/init', {
    device,
    body: {
      kdfSalt: b64(kdfSalt), kdfIter: ITER, authKey: b64(auth), wrappedVK,
      rkSalt: b64(rkSalt), rkAuth: b64(rkAuth), wrappedVKRk, deviceName: '备份设备',
    },
  });
  expect(r.status === 201, 'init 失败: ' + r.status + ' ' + r.text);
  const token = r.body.token;

  const t0 = Date.now() - 5000;
  const plains = {
    item_0001: { title: 'one', user: 'u1', pass: 'p1' },
    item_0002: { title: 'two', user: 'u2', pass: 'p2' },
  };
  const items = [];
  for (const id of Object.keys(plains)) {
    items.push({
      id, cipher: await C.encItem(vk, plains[id], C.itemAAD(id, 1)),
      rev: 1, updatedAt: t0, deleted: false,
    });
  }
  r = await api('POST', '/sync/push', { token, device, body: { items, groups: [], neverSave: [] } });
  expect(r.status === 200, 'push 失败: ' + r.status + ' ' + r.text);
  expect(r.body.results.every((x) => x.status === 'accepted'), 'push 结果异常: ' + r.text);

  fs.writeFileSync(OUT, JSON.stringify({ token, device }));
  console.log('  ✓ init + 推送 item_0001、item_0002');
})().catch((e) => {
  console.error('初始化流程失败:', e && e.stack ? e.stack : e);
  process.exit(1);
});
NODE

TOKEN1=$(field "$TMP/phase1.json" token)
DEV1=$(field "$TMP/phase1.json" device)
[[ -n "$TOKEN1" && -n "$DEV1" ]] || fail "未取得初始令牌"

echo "==> 手动备份"
CODE=$(api POST /backups "$TOKEN1" "$DEV1")
[[ "$CODE" == "201" ]] || fail "手动备份 = $CODE $(cat "$RESP")"
MANUAL1=$(field "$RESP" file)
[[ -f "$TMP/root/backup/$MANUAL1" ]] || fail "手动备份文件不存在: $TMP/root/backup/$MANUAL1"
echo "  ✓ 手动备份 $MANUAL1"

echo "==> 推送第 3 条后恢复"
NOW_MS=$(date +%s%3N)
cat >"$TMP/push3.json" <<EOF
{"items":[{"id":"item_0003","cipher":"{\"v\":1,\"iv\":\"AAAAAAAAAAAAAAAA\",\"ct\":\"AAAA\"}","rev":1,"updatedAt":$NOW_MS,"deleted":false}],"groups":[],"neverSave":[]}
EOF
CODE=$(api POST /sync/push "$TOKEN1" "$DEV1" "$(cat "$TMP/push3.json")")
[[ "$CODE" == "200" ]] || fail "推送第 3 条 = $CODE $(cat "$RESP")"
[[ "$(field "$RESP" results.0.status)" == "accepted" ]] || fail "第 3 条未被接受: $(cat "$RESP")"

CODE=$(api POST "/backups/$MANUAL1/restore" "$TOKEN1" "$DEV1")
[[ "$CODE" == "200" ]] || fail "恢复 = $CODE $(cat "$RESP")"
PRERESTORE=$(field "$RESP" preRestore)
[[ "$PRERESTORE" =~ ^keydock-pre_restore-[0-9]{8}-[0-9]{6}(-[0-9]+)?\.db$ ]] || fail "preRestore 文件名异常: $PRERESTORE"
[[ -f "$TMP/root/backup/$PRERESTORE" ]] || fail "pre_restore 文件不存在"
echo "  ✓ 已恢复，生成 pre_restore=$PRERESTORE"

CODE=$(api GET /devices "$TOKEN1" "$DEV1")
[[ "$CODE" == "401" ]] || fail "恢复后旧令牌 = $CODE, want 401"

echo "==> 用原主密码重新登录并校验只剩 2 条"
NODE_TLS_REJECT_UNAUTHORIZED=0 node - "$ROOT/app/web/shared/crypto.js" "$BASE" "$TMP/phase1.json" "$TMP/phase2.json" <<'NODE'
const fs = require('fs');
const C = require(process.argv[2]);
const BASE = process.argv[3];
const IN = process.argv[4];
const OUT = process.argv[5];
const b64 = (u8) => Buffer.from(u8).toString('base64');
const p1 = JSON.parse(fs.readFileSync(IN, 'utf8'));

async function api(method, path, { token, device, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (device) headers['X-KD-Device'] = device;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 保留原文 */ }
  return { status: res.status, body: json, text };
}

function expect(cond, message) {
  if (!cond) throw new Error(message);
}

(async () => {
  const pre = await api('GET', '/prelogin');
  expect(pre.status === 200, 'prelogin 失败: ' + pre.status + ' ' + pre.text);
  const salt = new Uint8Array(Buffer.from(pre.body.kdfSalt, 'base64'));
  const mk = await C.deriveMaster('stage2d-test-password', salt, pre.body.kdfIter);
  const auth = await C.deriveAuth(mk);
  const login = await api('POST', '/login', {
    device: p1.device,
    body: { authKey: b64(auth), deviceName: '恢复设备' },
  });
  expect(login.status === 200, '登录失败: ' + login.status + ' ' + login.text);
  const token = login.body.token;

  const sync = await api('GET', '/sync?since=0', { token, device: p1.device });
  expect(sync.status === 200, 'sync 失败: ' + sync.status + ' ' + sync.text);
  const ids = sync.body.items.map((x) => x.id).sort();
  expect(ids.length === 2, '恢复后条目数 = ' + ids.length + '，应为 2');
  expect(!ids.includes('item_0003'), '恢复后不应包含 item_0003');

  fs.writeFileSync(OUT, JSON.stringify({ token, device: p1.device }));
  console.log('  ✓ 旧令牌 401，重新登录后只剩 item_0001、item_0002');
})().catch((e) => {
  console.error('恢复校验失败:', e && e.stack ? e.stack : e);
  process.exit(1);
});
NODE

TOKEN2=$(field "$TMP/phase2.json" token)
DEV2=$(field "$TMP/phase2.json" device)

echo "==> 上传随机字节应返回 BAD_BACKUP 且数据不变"
head -c 128 /dev/urandom >"$TMP/bad.bin"
CODE=$(curl -sk -X POST -o "$RESP" -w '%{http_code}' \
  -H "Authorization: Bearer $TOKEN2" -H "X-KD-Device: $DEV2" \
  -H "Content-Type: application/octet-stream" --data-binary @"$TMP/bad.bin" \
  "$BASE/restore/upload")
[[ "$CODE" == "400" ]] || fail "上传坏文件 = $CODE $(cat "$RESP")"
expect_error BAD_BACKUP
MAIN_DB="$TMP/root/data/keydock.db"
COUNT=$(sqlite3 "$MAIN_DB" 'SELECT COUNT(*) FROM items;')
[[ "$COUNT" == "2" ]] || fail "上传坏文件后条目数 = $COUNT, want 2"
[[ "$(sqlite3 "$MAIN_DB" "SELECT COUNT(*) FROM items WHERE id='item_0003';")" == "0" ]] || fail "上传坏文件后 item_0003 不应存在"
echo "  ✓ BAD_BACKUP 且数据库仍为 2 条"

echo "==> 备份列表包含 pre_restore"
CODE=$(api GET /backups "$TOKEN2" "$DEV2")
[[ "$CODE" == "200" ]] || fail "备份列表 = $CODE"
node -e '
  const fs = require("fs");
  const list = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const pre = process.argv[2];
  if (!list.some((b) => b.kind === "pre_restore" && b.name === pre)) {
    console.error("列表中缺少 pre_restore: " + pre);
    process.exit(1);
  }
' "$RESP" "$PRERESTORE" || fail "备份列表缺少 pre_restore"

echo "==> 路径越界与 mkdir"
CODE=$(api PUT /settings/backup "$TOKEN2" "$DEV2" '{"dir":"../x"}')
[[ "$CODE" == "400" ]] || fail "dir=../x = $CODE $(cat "$RESP")"
expect_error PATH_DENIED

CODE=$(api POST /fs/mkdir "$TOKEN2" "$DEV2" '{"path":"bk2"}')
[[ "$CODE" == "200" ]] || fail "mkdir bk2 = $CODE $(cat "$RESP")"
CODE=$(api POST /fs/mkdir "$TOKEN2" "$DEV2" '{"path":"bk2"}')
[[ "$CODE" == "409" ]] || fail "重复 mkdir = $CODE $(cat "$RESP")"
expect_error EXISTS

CODE=$(api GET "/fs/dirs?path=" "$TOKEN2" "$DEV2")
[[ "$CODE" == "200" ]] || fail "fs/dirs = $CODE"
node -e '
  const fs = require("fs");
  const body = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const data = body.dirs.find((d) => d.name === "data");
  if (!data || data.writable !== false) {
    console.error("fs/dirs 中 data 应为 writable:false");
    process.exit(1);
  }
' "$RESP" || fail "fs/dirs 的 data 可写标记不符"

echo "==> 设置备份目录为 bk2 并手动备份"
CODE=$(api PUT /settings/backup "$TOKEN2" "$DEV2" \
  '{"freq":"day","weekday":1,"monthday":1,"time":"03:00","keep":30,"dir":"bk2"}')
[[ "$CODE" == "200" ]] || fail "设置 dir=bk2 = $CODE $(cat "$RESP")"
CODE=$(api POST /backups "$TOKEN2" "$DEV2")
[[ "$CODE" == "201" ]] || fail "bk2 手动备份 = $CODE $(cat "$RESP")"
MANUAL2=$(field "$RESP" file)
[[ -f "$TMP/root/bk2/$MANUAL2" ]] || fail "备份未落在 bk2: $TMP/root/bk2/$MANUAL2"
echo "  ✓ 新备份落在 bk2/$MANUAL2"

echo "==> 删除 auto 应 409"
AUTO_NAME="keydock-auto-20200101-000000.db"
sqlite3 "$MAIN_DB" ".timeout 5000" "INSERT OR REPLACE INTO backups(file,kind,size,created_at) VALUES('backup/$AUTO_NAME','auto',1,1);"
CODE=$(api DELETE "/backups/$AUTO_NAME" "$TOKEN2" "$DEV2")
[[ "$CODE" == "409" ]] || fail "删除 auto = $CODE $(cat "$RESP")"
expect_error AUTO_PROTECTED
echo "  ✓ auto 备份不可删除"

echo "==> 证书热加载（KD_CERT_CHECK=2s）"
fp() {
  timeout 5 openssl s_client -connect "127.0.0.1:$PORT" </dev/null 2>/dev/null \
    | openssl x509 -noout -fingerprint -sha256 2>/dev/null || true
}
OLD_FP=$(fp)
[[ -n "$OLD_FP" ]] || fail "未取得旧证书指纹"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 \
  -keyout "$TMP/key-new.pem" -out "$TMP/cert-new.pem" \
  -subj "/CN=127.0.0.1-new" -addext "subjectAltName=IP:127.0.0.1" >/dev/null 2>&1
mv "$TMP/key-new.pem" "$TMP/key.pem"
mv "$TMP/cert-new.pem" "$TMP/cert.pem"
NEW_FP=""
for i in $(seq 1 30); do
  NEW_FP=$(fp)
  if [[ -n "$NEW_FP" && "$NEW_FP" != "$OLD_FP" ]]; then
    break
  fi
  sleep 0.2
done
[[ -n "$NEW_FP" && "$NEW_FP" != "$OLD_FP" ]] || fail "证书未在热加载间隔内生效"
echo "  ✓ 证书指纹已变化（$NEW_FP）"

echo "==> 全部通过：手动备份 → 恢复回滚数据 → 旧令牌 401 → 上传坏文件 → 目录越界 → bk2 备份 → auto 保护 → 证书热加载"
