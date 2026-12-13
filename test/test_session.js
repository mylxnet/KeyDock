'use strict';

/**
 * 本机会话共享：vault.exportVK / resumeVK 的往返用例。
 *
 * 覆盖油猴脚本「同一浏览器多标签只解锁一次」所依赖的两个方法：
 * 解锁后能导出库密钥原始字节，新实例能凭它恢复并继续同步。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
// 油猴脚本使用纯 JS 后端；这里按同样方式装配 noble 束。
vm.runInThisContext(
  fs.readFileSync(path.join(ROOT, 'userscript', 'vendor', 'noble', 'noble.bundle.js'), 'utf8'),
  { filename: 'noble.bundle.js' }
);
const C = require(path.join(ROOT, 'userscript', 'crypto-pure.js'));
const KDVault = require(path.join(ROOT, 'app', 'web', 'js', 'vault.js'));

const ITER = 100000;
const PASSWORD = 'session-pass-0001';

function b64(u8) { return Buffer.from(u8).toString('base64'); }

async function buildFixture() {
  const kdfSalt = C.randomBytes(16);
  const mk = await C.deriveMaster(PASSWORD, kdfSalt, ITER);
  const authKey = await C.deriveAuth(mk);
  const wk = await C.deriveWrapKey(mk);
  const vk = C.randomBytes(32);
  const wrappedVK = await C.wrapVK(wk, vk);

  const calls = [];
  const api = {
    token: '',
    async call(method, p) {
      calls.push(method + ' ' + p);
      if (p === '/prelogin') return { kdfSalt: b64(kdfSalt), kdfIter: ITER };
      if (p === '/login') {
        assert.equal(method, 'POST');
        return { token: 'session-token', wrappedVK };
      }
      if (p.indexOf('/sync') === 0) {
        return { items: [], groups: [], neverSave: [], cursor: 1, more: false };
      }
      throw new Error('未预期的请求：' + method + ' ' + p + ' auth=' + b64(authKey));
    },
    setToken(v) { this.token = v || ''; },
    getToken() { return this.token; }
  };
  return { api, vk, calls };
}

test('解锁后可导出库密钥，新实例可恢复并继续同步', async () => {
  const fx = await buildFixture();
  const first = KDVault.create({ api: fx.api, crypto: C, iter: ITER });
  await first.unlock(PASSWORD, '测试设备');
  assert.equal(first.state, 'unlocked');

  const exported = first.exportVK();
  assert.equal(exported, C.b64encode(fx.vk), '导出的应是同一份库密钥');

  const second = KDVault.create({ api: fx.api, crypto: C, iter: ITER });
  second.resumeVK(exported);
  assert.equal(second.state, 'unlocked');
  assert.equal(second.exportVK(), exported, '恢复后库密钥不变');
  await second.sync();
  assert.deepEqual(second.items(), []);
});

test('未解锁时导出直接报错', () => {
  const vault = KDVault.create({ api: { call: async () => null }, crypto: C, iter: ITER });
  assert.throws(() => vault.exportVK(), (e) => e && e.code === 'LOCKED');
});

test('非法的会话数据被拒绝', () => {
  const vault = KDVault.create({ api: { call: async () => null }, crypto: C, iter: ITER });
  assert.throws(() => vault.resumeVK('不是base64'), (e) => e && e.code === 'BAD_SESSION');
  assert.throws(() => vault.resumeVK(C.b64encode(C.randomBytes(16))), (e) => e && e.code === 'BAD_SESSION');
  assert.equal(vault.state, 'unknown', '失败后不应变成已解锁');
});
