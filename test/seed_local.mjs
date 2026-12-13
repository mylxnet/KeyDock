#!/usr/bin/env node
/**
 * 本地补测用：把一份 KeyDock 服务初始化为测试密码库并预置账号。
 * 仅用于本地/测试环境，不得用于正式库。
 *
 * 用法：
 *   KD_URL=https://172.25.209.179:10086 NODE_TLS_REJECT_UNAUTHORIZED=0 \
 *   node test/seed_local.mjs
 *
 * 默认主密码 test-master-123（与脚本内「测试：用测试主密码解锁」一致），
 * 预置账号：目标站点 + demo / demo-pass-123，以及第二条 demo2 用于多账号用例。
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const C = require(path.join(ROOT, 'app', 'web', 'shared', 'crypto.js'));

const BASE = (process.env.KD_URL || 'https://127.0.0.1:10086').replace(/\/+$/, '');
const MASTER = process.env.KD_MASTER || 'test-master-123';
const SITE = process.env.KD_SITE || 'https://127.0.0.1:8443';
const ITER = 600000;
const DEVICE = 'seed-device-local-0001';

function b64(u8) { return Buffer.from(u8).toString('base64'); }
function idFor() {
  return Buffer.from(C.randomBytes(16)).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function call(method, p, body, token) {
  const headers = { 'Content-Type': 'application/json', 'X-KD-Device': DEVICE };
  if (token) headers.Authorization = 'Bearer ' + token;
  const res = await fetch(BASE + '/api/v1' + p, {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON */ }
  if (!res.ok) {
    const err = new Error('HTTP ' + res.status + ' ' + p + ' ' + text.slice(0, 200));
    err.code = (data && data.code) || ('HTTP_' + res.status);
    throw err;
  }
  return data;
}

async function main() {
  const status = await call('GET', '/status');

  // 已初始化时，KD_SECOND=1 走「补一条账号」流程：登录后追加 demo2。
  if (status && status.inited) {
    if (process.env.KD_SECOND !== '1') {
      console.log('已初始化，跳过建库。如需重置请删除服务端数据目录。');
      return;
    }
    const pre = await call('GET', '/prelogin');
    const mk = await C.deriveMaster(MASTER, C.b64decode(pre.kdfSalt), pre.kdfIter);
    const authKey = await C.deriveAuth(mk);
    const wk = await C.deriveWrapKey(mk);
    const login = await call('POST', '/login', { authKey: b64(authKey), deviceName: '本地补测种子' });
    const token = login.token;
    const vk = await C.unwrapVK(wk, login.wrappedVK);

    const existing = await call('GET', '/sync', undefined, token);
    const names = new Set((existing.items || []).map((it) => it.id));
    const id = idFor();
    if (names.has(id)) {
      console.log('第二账号已存在，跳过。');
      return;
    }
    const plain = {
      title: '本地测试站（第二账号）', url: SITE + '/basic.html',
      username: 'demo2', password: 'demo2-pass-456', groupId: ''
    };
    const cipher = await C.encItem(vk, plain, C.itemAAD(id, 1));
    await call('POST', '/sync/push', {
      items: [{ id, cipher, rev: 1, updatedAt: Date.now(), deleted: false }]
    }, token);
    console.log('已追加第二账号：demo2 / demo2-pass-456');
    return;
  }

  const kdfSalt = C.randomBytes(16);
  const mk = await C.deriveMaster(MASTER, kdfSalt, ITER);
  const authKey = await C.deriveAuth(mk);
  const wk = await C.deriveWrapKey(mk);
  const vk = await C.newVaultKey();
  const wrappedVK = await C.wrapVK(wk, vk);

  const rk = C.newRecoveryKey();
  const rkSalt = C.randomBytes(16);
  const rkMk = await C.deriveFromRecovery(rk, rkSalt, ITER);
  const rkAuth = await C.deriveAuth(rkMk);
  const rkWk = await C.deriveWrapKey(rkMk);
  const wrappedVKRk = await C.wrapVK(rkWk, vk);

  const res = await call('POST', '/init', {
    kdfSalt: b64(kdfSalt),
    kdfIter: ITER,
    authKey: b64(authKey),
    wrappedVK,
    rkSalt: b64(rkSalt),
    rkAuth: b64(rkAuth),
    wrappedVKRk,
    deviceName: '本地补测种子'
  });

  const token = res.token;
  const now = Date.now();
  const accounts = [
    { title: '本地测试站', username: 'demo', password: 'demo-pass-123' }
  ];
  // KD_SECOND=1 时再补一条账号，用于验证「多账号弹选择列表」。
  if (process.env.KD_SECOND === '1') {
    accounts.push({ title: '本地测试站（第二账号）', username: 'demo2', password: 'demo2-pass-456' });
  }

  const items = [];
  for (const a of accounts) {
    const id = idFor();
    const plain = {
      title: a.title, url: SITE + '/basic.html',
      username: a.username, password: a.password, groupId: ''
    };
    const cipher = await C.encItem(vk, plain, C.itemAAD(id, 1));
    items.push({ id, cipher, rev: 1, updatedAt: now, deleted: false });
  }
  await call('POST', '/sync/push', { items }, token);

  console.log('初始化完成');
  console.log('主密码：' + MASTER);
  console.log('恢复密钥：' + rk);
  console.log('预置账号：' + accounts.map((a) => a.username + ' / ' + a.password).join('；'));
  console.log('账号站点：' + SITE);
}

main().catch((e) => {
  console.error('失败：' + (e && e.message));
  process.exit(1);
});
