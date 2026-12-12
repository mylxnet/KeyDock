#!/usr/bin/env bash
# 阶段 2c 同步 / 冲突 / 历史 / 修改主密码端到端测试。
# 临时证书 + 临时 KD_ROOT，全程无需人工输入；结束自动停服务并删除临时目录。
# 依赖：go、node（调用 app/web/shared/crypto.js 生成真实凭证与密文）、openssl、sqlite3。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMPBASE=${KD_TMP_ROOT:-$HOME/build/keydock/tmp}
mkdir -p "$TMPBASE"
TMP=$(mktemp -d "$TMPBASE/stage2c.XXXXXX")
PORT=${KD_TEST_PORT:-18446}
BASE="https://127.0.0.1:$PORT/api/v1"
SERVER_LOG="$TMP/server.log"
SUMMARY="$TMP/summary.json"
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
  echo "--- 服务日志（最近 40 行）---" >&2
  tail -n 40 "$SERVER_LOG" 2>/dev/null >&2 || true
  exit 1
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

echo "==> 准备临时证书"
openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 1 \
  -keyout "$TMP/key.pem" -out "$TMP/cert.pem" \
  -subj "/CN=127.0.0.1" -addext "subjectAltName=IP:127.0.0.1" >/dev/null 2>&1

echo "==> 构建二进制"
(cd "$ROOT/app" && CGO_ENABLED=0 go build -trimpath -o "$TMP/keydock" ./cmd/keydock)

echo "==> 启动临时 HTTPS 服务（端口 $PORT，KD_ROOT=$TMP/root）"
start_server

echo "==> 运行同步流程（Node + crypto.js）"
NODE_TLS_REJECT_UNAUTHORIZED=0 node - "$ROOT/app/web/shared/crypto.js" "$BASE" "$SUMMARY" <<'NODE'
const fs = require('fs');
const C = require(process.argv[2]);
const BASE = process.argv[3];
const SUMMARY = process.argv[4];

const ITER = 100000;
const b64 = (u8) => Buffer.from(u8).toString('base64');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, path, { token, device, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (device) headers['X-KD-Device'] = device;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(BASE + path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { /* 保留原文 */ }
  return { status: res.status, body: json, text };
}

function expect(cond, message) {
  if (!cond) throw new Error(message);
}

async function derive(password, salt) {
  const mk = await C.deriveMaster(password, salt, ITER);
  return { auth: await C.deriveAuth(mk), wk: await C.deriveWrapKey(mk) };
}

async function rekeyCreds(password, kdfSalt, rkSalt, recoveryKey) {
  const main = await derive(password, kdfSalt);
  const rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, ITER);
  return {
    main,
    rkAuth: await C.deriveAuth(rkMk),
    rkWk: await C.deriveWrapKey(rkMk),
  };
}

(async () => {
  const devA = require('node:crypto').randomBytes(16).toString('hex');
  const devB = require('node:crypto').randomBytes(16).toString('hex');

  // ---- 初始化与两设备登录 ----
  const vk = await C.newVaultKey();
  const kdfSalt = C.randomBytes(16);
  const rkSalt = C.randomBytes(16);
  const password = 'stage2c-test-password';
  const recoveryKey = C.newRecoveryKey();
  const main = await derive(password, kdfSalt);
  const rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, ITER);
  const rkAuth = await C.deriveAuth(rkMk);
  const rkWk = await C.deriveWrapKey(rkMk);
  const wrappedVK = await C.wrapVK(main.wk, vk);
  const wrappedVKRk = await C.wrapVK(rkWk, vk);

  let r = await api('POST', '/init', {
    device: devA,
    body: {
      kdfSalt: b64(kdfSalt), kdfIter: ITER, authKey: b64(main.auth), wrappedVK,
      rkSalt: b64(rkSalt), rkAuth: b64(rkAuth), wrappedVKRk, deviceName: '同步设备A',
    },
  });
  expect(r.status === 201, 'init 失败: ' + r.status + ' ' + r.text);
  const tokenA = r.body.token;

  r = await api('POST', '/login', {
    device: devB,
    body: { authKey: b64(main.auth), deviceName: '同步设备B' },
  });
  expect(r.status === 200, 'B 登录失败: ' + r.status + ' ' + r.text);
  const tokenB = r.body.token;
  console.log('  ✓ 设备 A、B 登录');

  // ---- A 推送 3 条 ----
  const t0 = Date.now() - 5000;
  const plains = {
    item_0001: { title: 'one', user: 'u1', pass: 'p1' },
    item_0002: { title: 'two', user: 'u2', pass: 'p2' },
    item_0003: { title: 'three', user: 'u3', pass: 'p3' },
  };
  const ids = Object.keys(plains);
  const items = [];
  for (const id of ids) {
    items.push({
      id,
      cipher: await C.encItem(vk, plains[id], C.itemAAD(id, 1)),
      rev: 1,
      updatedAt: t0,
      deleted: false,
    });
  }
  r = await api('POST', '/sync/push', { token: tokenA, device: devA, body: { items, groups: [], neverSave: [] } });
  expect(r.status === 200, 'A push 失败: ' + r.status + ' ' + r.text);
  expect(r.body.results.every((x) => x.status === 'accepted'), 'A push 结果异常: ' + r.text);
  console.log('  ✓ A 推送 3 条');

  // ---- B 同步并解密 ----
  async function pull(token, device, since) {
    const res = await api('GET', '/sync?since=' + since, { token, device });
    expect(res.status === 200, 'sync 失败: ' + res.status + ' ' + res.text);
    return res.body;
  }
  let pullB = await pull(tokenB, devB, 0);
  expect(pullB.items.length === 3, 'B 拉取条数 = ' + pullB.items.length);
  for (const it of pullB.items) {
    const plain = await C.decItem(vk, it.cipher, C.itemAAD(it.id, it.rev));
    expect(JSON.stringify(plain) === JSON.stringify(plains[it.id]), 'B 解密内容不符: ' + it.id);
  }
  console.log('  ✓ B 同步 3 条并全部解密成功');

  // ---- 离线冲突：B 先 push 较旧版本，A 后 push 较新版本 ----
  const bPlain = { title: 'one-B', user: 'u1', pass: 'B' };
  const aPlain = { title: 'one-A', user: 'u1', pass: 'A' };
  const bCipher = await C.encItem(vk, bPlain, C.itemAAD('item_0001', 2));
  r = await api('POST', '/sync/push', {
    token: tokenB, device: devB,
    body: { items: [{ id: 'item_0001', cipher: bCipher, rev: 2, updatedAt: t0 + 1000, deleted: false }], groups: [], neverSave: [] },
  });
  expect(r.status === 200 && r.body.results[0].status === 'accepted', 'B 冲突 push 失败: ' + r.text);

  const aCipher = await C.encItem(vk, aPlain, C.itemAAD('item_0001', 3));
  r = await api('POST', '/sync/push', {
    token: tokenA, device: devA,
    body: { items: [{ id: 'item_0001', cipher: aCipher, rev: 3, updatedAt: t0 + 2000, deleted: false }], groups: [], neverSave: [] },
  });
  expect(r.status === 200 && r.body.results[0].status === 'accepted', 'A 冲突 push 失败: ' + r.text);

  for (const [label, token, device] of [['A', tokenA, devA], ['B', tokenB, devB]]) {
    const p = await pull(token, device, 0);
    const it = p.items.find((x) => x.id === 'item_0001');
    expect(it && it.cipher === aCipher, label + ' 同步后应为 A 的版本');
    const hist = await api('GET', '/items/item_0001/history', { token, device });
    expect(hist.status === 200, label + ' 读取历史失败: ' + hist.text);
    const bEntry = hist.body.find((h) => h.cipher === bCipher);
    expect(bEntry, label + ' 历史中缺少 B 的版本');
    expect(bEntry.reason === 'edit' || bEntry.reason === 'conflict', label + ' 历史 reason 异常: ' + bEntry.reason);
  }
  console.log('  ✓ A、B 离线冲突：A 版本胜出，B 版本进入历史');

  // ---- 连续修改 12 次，历史裁剪到 10 ----
  for (let i = 0; i < 12; i++) {
    const rev = 4 + i;
    const plain = { title: 'one', seq: i };
    const cipher = await C.encItem(vk, plain, C.itemAAD('item_0001', rev));
    r = await api('POST', '/sync/push', {
      token: tokenA, device: devA,
      body: { items: [{ id: 'item_0001', cipher, rev, updatedAt: t0 + 3000 + i * 1000, deleted: false }], groups: [], neverSave: [] },
    });
    expect(r.status === 200 && r.body.results[0].status === 'accepted', '第 ' + (i + 1) + ' 次修改失败: ' + r.text);
  }
  let histA = await api('GET', '/items/item_0001/history', { token: tokenA, device: devA });
  expect(histA.status === 200 && histA.body.length === 10, '历史应裁剪到 10 条，实际 ' + histA.text);
  console.log('  ✓ 连续修改 12 次，历史只剩 10 条');

  // ---- 修改主密码：begin ----
  r = await api('POST', '/rekey/begin', {
    token: tokenA, device: devA, body: { authKey: b64(main.auth) },
  });
  expect(r.status === 200, 'rekey begin 失败: ' + r.status + ' ' + r.text);
  const begin = r.body;
  expect(begin.rekeyId && begin.backup && begin.items.length === 3, 'begin 响应不完整: ' + r.text);
  console.log('  ✓ rekey begin：pre_change 备份 ' + begin.backup);

  // 新主密码 / 新恢复密钥 / 新库密钥，逐条重新加密（含历史）。
  const newKdfSalt = C.randomBytes(16);
  const newRkSalt = C.randomBytes(16);
  const newPassword = 'stage2c-test-new-password';
  const newRecoveryKey = C.newRecoveryKey();
  const nc = await rekeyCreds(newPassword, newKdfSalt, newRkSalt, newRecoveryKey);
  const newVK = await C.newVaultKey();
  const newWrappedVK = await C.wrapVK(nc.main.wk, newVK);
  const newWrappedVKRk = await C.wrapVK(nc.rkWk, newVK);

  const reItems = [];
  for (const it of begin.items) {
    if (it.deleted && !it.cipher) {
      reItems.push({ id: it.id, cipher: '' });
      continue;
    }
    const plain = await C.decItem(vk, it.cipher, C.itemAAD(it.id, it.rev));
    reItems.push({ id: it.id, cipher: await C.encItem(newVK, plain, C.itemAAD(it.id, it.rev)) });
  }
  const reHistory = [];
  for (const h of begin.history) {
    const plain = await C.decItem(vk, h.cipher, C.itemAAD(h.itemId, h.rev));
    reHistory.push({ id: h.id, cipher: await C.encItem(newVK, plain, C.itemAAD(h.itemId, h.rev)) });
  }
  expect(begin.groups.length === 0 && begin.neverSave.length === 0, '本流程不应有分组 / 永不保存记录');

  r = await api('POST', '/rekey/commit', {
    token: tokenA, device: devA,
    body: {
      rekeyId: begin.rekeyId,
      vaultVersion: begin.vaultVersion,
      vault: {
        kdfSalt: b64(newKdfSalt), kdfIter: ITER, authKey: b64(nc.main.auth), wrappedVK: newWrappedVK,
        rkSalt: b64(newRkSalt), rkAuth: b64(nc.rkAuth), wrappedVKRk: newWrappedVKRk,
      },
      items: reItems,
      history: reHistory,
      groups: [],
      neverSave: [],
    },
  });
  expect(r.status === 200, 'rekey commit 失败: ' + r.status + ' ' + r.text);
  const newTokenA = r.body.token;
  expect(r.body.vaultVersion === 2, 'vaultVersion 应为 2: ' + r.text);
  console.log('  ✓ rekey commit 成功，vaultVersion=2');

  // ---- 旧令牌 401、旧主密码 401、新主密码可登录 ----
  r = await api('GET', '/devices', { token: tokenA, device: devA });
  expect(r.status === 401, '旧令牌 A 应为 401，实际 ' + r.status);
  r = await api('GET', '/devices', { token: tokenB, device: devB });
  expect(r.status === 401, '旧令牌 B 应为 401，实际 ' + r.status);

  r = await api('POST', '/login', { device: devB, body: { authKey: b64(main.auth) } });
  expect(r.status === 401, '旧主密码应 401，实际 ' + r.status + ' ' + r.text);
  r = await api('POST', '/login', { device: devB, body: { authKey: b64(nc.main.auth) } });
  expect(r.status === 200, '新主密码登录失败: ' + r.status + ' ' + r.text);
  const newTokenB = r.body.token;
  console.log('  ✓ 旧令牌 / 旧主密码失效，新主密码可登录');

  // ---- 新主密码 + 新 VK 解开全部条目与历史 ----
  const p = await pull(newTokenB, devB, 0);
  expect(p.items.length === 3, 'rekey 后条目数 = ' + p.items.length);
  const expected = {
    item_0001: { title: 'one', seq: 11 },
    item_0002: plains.item_0002,
    item_0003: plains.item_0003,
  };
  for (const it of p.items) {
    const plain = await C.decItem(newVK, it.cipher, C.itemAAD(it.id, it.rev));
    expect(JSON.stringify(plain) === JSON.stringify(expected[it.id]), 'rekey 后解密不符: ' + it.id);
  }
  histA = await api('GET', '/items/item_0001/history', { token: newTokenB, device: devB });
  expect(histA.status === 200 && histA.body.length === 10, 'rekey 后历史条数异常: ' + histA.text);
  for (const h of histA.body) {
    await C.decItem(newVK, h.cipher, C.itemAAD(h.itemId, h.rev));
  }
  // 另外两条无历史，也应可正常查询。
  for (const id of ['item_0002', 'item_0003']) {
    const h = await api('GET', '/items/' + id + '/history', { token: newTokenB, device: devB });
    expect(h.status === 200 && h.body.length === 0, id + ' 历史应为空: ' + h.text);
  }
  console.log('  ✓ 新主密码解开全部条目与历史');

  fs.writeFileSync(SUMMARY, JSON.stringify({
    backup: begin.backup,
    itemCount: begin.items.length,
    historyCount: begin.history.length,
  }));
  console.log('  ✓ 全流程通过');
})().catch((e) => {
  console.error('同步流程失败:', e && e.stack ? e.stack : e);
  process.exit(1);
});
NODE

echo "==> 校验 pre_change 备份与数据库状态"
BACKUP_NAME=$(node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).backup)' "$SUMMARY")
[[ -n "$BACKUP_NAME" ]] || fail "未取得备份文件名"
BACKUP="$TMP/root/backup/$BACKUP_NAME"
[[ -f "$BACKUP" ]] || fail "pre_change 备份不存在: $BACKUP"
[[ "$(sqlite3 "$BACKUP" 'PRAGMA integrity_check;')" == "ok" ]] || fail "pre_change 备份 integrity_check 失败"
[[ "$(sqlite3 "$BACKUP" 'SELECT COUNT(*) FROM items;')" == "3" ]] || fail "pre_change 备份条目数不为 3"
echo "  ✓ pre_change 备份存在且可被 SQLite 打开（items=3）"

MAIN_DB="$TMP/root/data/keydock.db"
[[ "$(sqlite3 "$MAIN_DB" "SELECT COUNT(*) FROM backups WHERE kind = 'pre_change';")" -ge 1 ]] || fail "backups 表中的 pre_change 记录缺失"
VERSION=$(sqlite3 "$MAIN_DB" 'SELECT vault_version FROM vault;')
[[ "$VERSION" == "2" ]] || fail "vault_version 应为 2，实际 $VERSION"
SESSIONS=$(sqlite3 "$MAIN_DB" 'SELECT COUNT(*) FROM sessions;')
# commit 时清空全部旧令牌；脚本随后又用新主密码登录了设备 B，因此这里只应剩 1–2 个新令牌。
[[ "$SESSIONS" -ge 1 && "$SESSIONS" -le 2 ]] || fail "rekey 后 sessions 应为 1–2，实际 $SESSIONS"
echo "  ✓ 主库 vault_version=2，sessions=$SESSIONS（仅 commit 新令牌与随后新主密码登录的令牌）"

echo "==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据"
