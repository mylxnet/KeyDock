'use strict';

/**
 * 离线能力（vault.js 阶段 6 增量）单测。
 *
 * 覆盖：密文快照 snapshot / 恢复 hydrate、离线解锁 unlockOffline、
 * 离线保存入队（offlineSink）、队列补传 pushQueued 的四种结果。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
vm.runInThisContext(
  fs.readFileSync(path.join(ROOT, 'userscript', 'vendor', 'noble', 'noble.bundle.js'), 'utf8'),
  { filename: 'noble.bundle.js' }
);
const C = require(path.join(ROOT, 'userscript', 'crypto-pure.js'));
const KDVault = require(path.join(ROOT, 'app', 'web', 'js', 'vault.js'));

const ITER = 100000;
const PASSWORD = 'offline-pass-0001';
const DEVICE = '测试设备';

function b64(u8) {
  return Buffer.from(u8).toString('base64');
}

function netError() {
  const err = new Error('无法连接服务端');
  err.name = 'KDApiError';
  err.code = 'NETWORK';
  err.status = 0;
  return err;
}

async function buildVaultKey() {
  const kdfSalt = C.randomBytes(16);
  const mk = await C.deriveMaster(PASSWORD, kdfSalt, ITER);
  const authKey = await C.deriveAuth(mk);
  const wk = await C.deriveWrapKey(mk);
  const vk = C.randomBytes(32);
  const wrappedVK = await C.wrapVK(wk, vk);
  return { kdfSalt, authKey, vk, wrappedVK };
}

// 构造一份「在线解锁 → sync 拿到密文」的固定环境。
async function buildOnline(key, items) {
  const api = {
    calls: [],
    async call(method, p) {
      this.calls.push(method + ' ' + p);
      if (p === '/prelogin') return { kdfSalt: b64(key.kdfSalt), kdfIter: ITER };
      if (p === '/login') {
        assert.equal(method, 'POST');
        return { token: 'offline-token', wrappedVK: key.wrappedVK };
      }
      if (p.indexOf('/sync?') === 0) {
        return { items: items, groups: [], neverSave: [], cursor: 7, more: false };
      }
      throw new Error('未预期的请求：' + method + ' ' + p);
    },
    setToken() {},
    getToken() { return 'offline-token'; }
  };
  return api;
}

async function cipherFor(vk, id, rev, plain) {
  return C.encItem(vk, plain, C.itemAAD(id, rev));
}

test('快照导出密文、离线解锁后可解回明文', async () => {
  const key = await buildVaultKey();
  const id = 'item-offline-01';
  const plain = { title: '示例站', url: 'https://example.com/', username: 'u1', password: 'p1', groupId: '' };
  const cipher = await cipherFor(key.vk, id, 1, plain);

  const onlineApi = await buildOnline(key, [
    { id: id, rev: 1, updatedAt: 10, deleted: false, cipher: cipher }
  ]);
  const online = KDVault.create({ api: onlineApi, crypto: C, iter: ITER });
  await online.unlock(PASSWORD, DEVICE);
  assert.equal(online.items()[0].password, 'p1');

  const snap = online.snapshot();
  assert.equal(snap.cursor, 7);
  assert.equal(snap.items[0].cipher, cipher, '快照里只有密文');
  assert.equal(typeof snap.items[0].password, 'undefined');

  // 断网环境：任何请求都失败。
  const offlineApi = { async call() { throw netError(); } };
  const offline = KDVault.create({ api: offlineApi, crypto: C, iter: ITER });
  const material = { kdfSalt: b64(key.kdfSalt), kdfIter: ITER, wrappedVK: key.wrappedVK };
  await offline.unlockOffline(PASSWORD, material, snap);
  assert.equal(offline.state, 'unlocked');
  assert.equal(offline.items().length, 1);
  assert.equal(offline.items()[0].password, 'p1', '离线也能解出明文');
  assert.equal(offline.lastSyncAt, snap.lastSyncAt);
});

test('离线解锁：主密码错误报 AUTH_FAILED，材料缺失报 NO_OFFLINE_DATA', async () => {
  const key = await buildVaultKey();
  const offlineApi = { async call() { throw netError(); } };
  const vault = KDVault.create({ api: offlineApi, crypto: C, iter: ITER });
  const material = { kdfSalt: b64(key.kdfSalt), kdfIter: ITER, wrappedVK: key.wrappedVK };
  const snap = { cursor: 1, lastSyncAt: 1, items: [], groups: [], neverSave: [] };

  await assert.rejects(
    () => vault.unlockOffline('错误的密码', material, snap),
    (e) => e && e.code === 'AUTH_FAILED'
  );
  assert.equal(vault.state, 'unknown');

  await assert.rejects(
    () => vault.unlockOffline(PASSWORD, null, snap),
    (e) => e && e.code === 'NO_OFFLINE_DATA'
  );
});

test('离线保存：密文入队、本地可见并标记 pending', async () => {
  const key = await buildVaultKey();
  const queued = [];
  const api = {
    async call() { throw netError(); },
    setToken() {},
    getToken() { return ''; }
  };
  const vault = KDVault.create({
    api: api,
    crypto: C,
    iter: ITER,
    offlineSink: (payload) => { queued.push(payload); return 'ok'; }
  });
  vault.resumeVK(b64(key.vk));

  const plainPw = 'offline-save-secret-0001';
  const saved = await vault.saveItem({
    url: 'https://mail.example.com/login', username: 'u1', password: plainPw
  });
  assert.equal(saved.pending, true);
  assert.equal(saved.password, plainPw);
  assert.equal(queued.length, 1);
  assert.equal(queued[0].id, saved.id);
  assert.ok(queued[0].cipher.length > 10, '队列里是密文');
  assert.equal(queued[0].cipher.indexOf(plainPw), -1);

  const items = vault.items();
  assert.equal(items.length, 1);
  assert.equal(items[0].pending, true);

  // 快照能带上刚保存的密文，供离线重启后继续使用。
  const snap = vault.snapshot();
  assert.equal(snap.items[0].cipher, queued[0].cipher);
});

test('队列满时离线保存报错，不假装成功', async () => {
  const key = await buildVaultKey();
  const api = { async call() { throw netError(); } };
  const vault = KDVault.create({
    api: api,
    crypto: C,
    iter: ITER,
    offlineSink: () => 'full'
  });
  vault.resumeVK(b64(key.vk));
  await assert.rejects(
    () => vault.saveItem({ url: 'https://a.example.com/', username: 'u', password: 'p' }),
    (e) => e && e.code === 'NETWORK'
  );
  assert.equal(vault.items().length, 0);
});

test('补传：accepted/unchanged 为 ok，superseded 接受服务端版本，网络失败为 retry', async () => {
  const key = await buildVaultKey();
  const conflictId = 'item-conflict-1';
  const serverCipher = await cipherFor(key.vk, conflictId, 2, {
    title: '服务端版本', url: 'https://conflict.example.com/', username: 'u', password: 'server-pw', groupId: ''
  });

  const api = {
    async call(method, p, body) {
      assert.equal(method, 'POST');
      assert.equal(p, '/sync/push');
      const it = body.items[0];
      if (it.id === 'item-net-1') throw netError();
      if (it.id === conflictId) {
        return {
          results: [{
            id: it.id, status: 'superseded', serverAt: 30,
            current: { id: conflictId, rev: 2, updatedAt: 99, deleted: false, cipher: serverCipher }
          }]
        };
      }
      if (it.id === 'item-same-1') return { results: [{ id: it.id, status: 'unchanged' }] };
      return { results: [{ id: it.id, status: 'accepted', serverAt: 31 }] };
    },
    setToken() {},
    getToken() { return 't'; }
  };
  const vault = KDVault.create({ api: api, crypto: C, iter: ITER });
  vault.resumeVK(b64(key.vk));

  const payload = (id, rev, plain) => cipherFor(key.vk, id, rev, plain).then((cipher) => ({
    id: id, rev: rev, updatedAt: 20, deleted: false, cipher: cipher
  }));
  const plain = { title: '本地版本', url: 'https://conflict.example.com/', username: 'u', password: 'local-pw', groupId: '' };

  const results = await vault.pushQueued([
    await payload('item-new-1', 1, plain),
    await payload('item-same-1', 1, plain),
    await payload(conflictId, 1, plain),
    await payload('item-net-1', 1, plain)
  ]);

  assert.deepEqual(results.map((r) => r.status), ['ok', 'ok', 'superseded', 'retry']);
  assert.equal(results[2].code, 'CONFLICT');
  assert.equal(results[3].code, 'NETWORK');

  // superseded：本地接受服务端版本（旧版本由服务端写入历史）。
  const current = vault.items().filter((it) => it.id === conflictId)[0];
  assert.equal(current.password, 'server-pw');
  assert.equal(current.rev, 2);

  // ok：补传成功的条目立即回填本地内存，当前页面即可看到（无需等下次全量同步）。
  const applied = vault.items().filter((it) => it.id === 'item-new-1')[0];
  assert.ok(applied);
  assert.equal(applied.password, 'local-pw');
  assert.equal(applied.title, '本地版本');
});

test('补传时密文缺失的条目直接判为 rejected，不会卡住队列', async () => {
  const key = await buildVaultKey();
  const vault = KDVault.create({ api: { async call() { throw new Error('不应发请求'); } }, crypto: C, iter: ITER });
  vault.resumeVK(b64(key.vk));
  const results = await vault.pushQueued([{ id: 'item-empty-1', rev: 1, updatedAt: 1, cipher: '' }]);
  assert.equal(results[0].status, 'rejected');
  assert.equal(results[0].code, 'BAD_PAYLOAD');
});
