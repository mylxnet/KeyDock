/**
 * 纯 JS 加密后端（userscript/crypto-pure.js）与原生后端（shared/crypto.js）一致性测试。
 * 对应 PROJECT.md 用例 T01b、T02b：
 *   - 同一组参数两路派生结果逐字节一致；
 *   - 固定 IV 下 AES-GCM 密文（含 tag）逐字节一致；
 *   - 原生加密的密文纯 JS 能解，纯 JS 加密的密文原生能解；
 *   - 错误密钥、篡改密文、AAD 不符、版本不符均失败。
 * 运行：node --test test/
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// 把 vendored 的 noble 束装到全局，模拟油猴脚本里的加载方式。
vm.runInThisContext(
  fs.readFileSync(path.join(__dirname, '..', 'userscript', 'vendor', 'noble', 'noble.bundle.js'), 'utf8'),
  { filename: 'noble.bundle.js' }
);
assert.ok(globalThis.KDNoble, 'noble 束应暴露 KDNoble');

const Pure = require('../userscript/crypto-pure.js');
const Native = require('../app/web/shared/crypto.js');

const ITER = 100000; // 测试用最小允许迭代次数，加速
const PASSWORD = 'correct horse battery staple';
const SALT = new Uint8Array(16);
for (let i = 0; i < 16; i++) SALT[i] = i + 1;
const FIXED_IV = new Uint8Array(12);
for (let i = 0; i < 12; i++) FIXED_IV[i] = 0xa0 + i;

function hex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

async function expectCode(fn, code) {
  let err = null;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, '应当抛出 ' + code);
  assert.equal(err.name, 'KDError');
  assert.equal(err.code, code);
}

// 原生后端需要 CryptoKey；用原始字节导入（extractable 才能被 wrapVK 导出）。
async function importAes(raw, extractable) {
  return globalThis.crypto.subtle.importKey(
    'raw', raw, { name: 'AES-GCM', length: 256 }, !!extractable, ['encrypt', 'decrypt']
  );
}

test('常量与接口面一致', () => {
  for (const key of ['KDF_ITER', 'SALT_LEN', 'IV_LEN', 'INFO_AUTH', 'INFO_WRAP',
    'RK_ALPHABET', 'RK_GROUPS', 'RK_GROUP_LEN', 'CIPHER_VERSION']) {
    assert.equal(Pure[key], Native[key], key + ' 应一致');
  }
  assert.equal(Pure.backend, 'pure');
  for (const fn of ['deriveMaster', 'deriveAuth', 'deriveWrapKey', 'newVaultKey', 'wrapVK',
    'unwrapVK', 'encItem', 'decItem', 'itemAAD', 'newRecoveryKey', 'parseRecoveryKey',
    'deriveFromRecovery', 'randomBytes', 'b64encode', 'b64decode', 'bytesEqual']) {
    assert.equal(typeof Pure[fn], 'function', fn + ' 应为函数');
  }
});

test('PBKDF2 派生结果两路一致，AuthKey/WK 也一致', async () => {
  const mkNative = await Native.deriveMaster(PASSWORD, SALT, ITER);
  const mkPure = await Pure.deriveMaster(PASSWORD, SALT, ITER);
  assert.equal(mkPure.length, 32, 'MK 应为 32 字节');

  const authNative = await Native.deriveAuth(mkNative);
  const authPure = await Pure.deriveAuth(mkPure);
  assert.equal(hex(authPure), hex(authNative), 'AuthKey 应逐字节一致');

  // WK 在原生侧是 CryptoKey，无法直接比较字节；用固定 IV 加密同一明文比较密文。
  const wkNative = await Native.deriveWrapKey(mkNative);
  const wkPure = await Pure.deriveWrapKey(mkPure);
  const plain = new TextEncoder().encode('keydock-wrap-check');
  const ctNative = await Native._test.encWithIV(wkNative, plain, FIXED_IV, 'aad');
  const ctPure = await Pure._test.encWithIV(wkPure, plain, FIXED_IV, 'aad');
  assert.equal(ctPure, ctNative, 'WK 加密结果应一致');
});

test('AES-GCM 固定 IV 密文逐字节一致', async () => {
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = 0x10 + i;
  const keyNative = await importAes(raw);
  const plain = new TextEncoder().encode(JSON.stringify({ u: 'demo@example.com', p: 'p@ss' }));
  const aad = 'item-1:3';
  const ctNative = await Native._test.encWithIV(keyNative, plain, FIXED_IV, aad);
  const ctPure = await Pure._test.encWithIV(raw, plain, FIXED_IV, aad);
  assert.equal(ctPure, ctNative);
});

test('后台密文脚本能解，脚本密文后台能解', async () => {
  const raw = new Uint8Array(32);
  for (let i = 0; i < 32; i++) raw[i] = 0x40 + i;
  const keyNative = await importAes(raw);
  const aad = Pure.itemAAD('item-42', 7);
  const plain = { title: '示例', url: 'https://example.com', username: 'demo', password: 'secret', groupId: '' };

  const cipherByNative = await Native.encItem(keyNative, plain, aad);
  const backByPure = await Pure.decItem(raw, cipherByNative, aad);
  assert.deepEqual(backByPure, plain);

  const cipherByPure = await Pure.encItem(raw, plain, aad);
  const backByNative = await Native.decItem(keyNative, cipherByPure, aad);
  assert.deepEqual(backByNative, plain);
});

test('VK 包装与解包两路互通', async () => {
  const mkNative = await Native.deriveMaster(PASSWORD, SALT, ITER);
  const mkPure = await Pure.deriveMaster(PASSWORD, SALT, ITER);
  const wkNative = await Native.deriveWrapKey(mkNative);
  const wkPure = await Pure.deriveWrapKey(mkPure);

  const vk = Pure.randomBytes(32);
  const wrappedByNative = await Native.wrapVK(wkNative, await importAes(vk, true));
  const unwrappedByPure = await Pure.unwrapVK(wkPure, wrappedByNative);
  assert.equal(hex(unwrappedByPure), hex(vk));

  const wrappedByPure = await Pure.wrapVK(wkPure, vk);
  const unwrappedByNative = await Native.unwrapVK(wkNative, wrappedByPure);
  const raw = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', unwrappedByNative));
  assert.equal(hex(raw), hex(vk));
});

test('错误密钥 / 篡改密文 / AAD 不符 / 版本不符均失败', async () => {
  const key = Pure.randomBytes(32);
  const wrong = Pure.randomBytes(32);
  const aad = Pure.itemAAD('item-1', 1);
  const cipher = await Pure.encItem(key, { u: 'x' }, aad);

  await expectCode(() => Pure.decItem(wrong, cipher, aad), 'DECRYPT_FAILED');
  await expectCode(() => Pure.decItem(key, cipher, 'item-1:2'), 'DECRYPT_FAILED');

  const parsed = JSON.parse(cipher);
  const tampered = Buffer.from(parsed.ct, 'base64');
  tampered[0] ^= 0xff;
  const badCt = JSON.stringify({ v: 1, iv: parsed.iv, ct: tampered.toString('base64') });
  await expectCode(() => Pure.decItem(key, badCt, aad), 'DECRYPT_FAILED');

  const badVersion = JSON.stringify({ v: 2, iv: parsed.iv, ct: parsed.ct });
  await expectCode(() => Pure.decItem(key, badVersion, aad), 'BAD_VERSION');

  await expectCode(() => Pure.decItem(key, 'not-json', aad), 'DECRYPT_FAILED');
});

test('参数校验与原后端一致', async () => {
  await expectCode(() => Pure.deriveMaster('', SALT, ITER), 'EMPTY_PASSWORD');
  await expectCode(() => Pure.deriveMaster(123, SALT, ITER), 'EMPTY_PASSWORD');
  await expectCode(() => Pure.deriveMaster(PASSWORD, new Uint8Array(15), ITER), 'BAD_SALT');
  await expectCode(() => Pure.deriveMaster(PASSWORD, SALT, 99999), 'BAD_ITER');
  await expectCode(() => Pure.encItem(Pure.randomBytes(31), {}, 'a'), 'BAD_KEY');
  await expectCode(() => Pure.randomBytes(-1), 'BAD_LENGTH');
});

test('恢复密钥格式、解析容错与派生一致', async () => {
  const rk = Pure.newRecoveryKey();
  assert.match(rk, /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){5}$/);
  assert.equal(Pure.parseRecoveryKey(rk.toLowerCase().replace(/-/g, ' ')), rk);
  assert.equal(Native.parseRecoveryKey(rk), rk);

  const rkSalt = new Uint8Array(16).fill(9);
  const mkNative = await Native.deriveFromRecovery(rk, rkSalt, ITER);
  const mkPure = await Pure.deriveFromRecovery(rk, rkSalt, ITER);
  assert.equal(hex(await Pure.deriveAuth(mkPure)), hex(await Native.deriveAuth(mkNative)));

  await expectCode(() => Pure.parseRecoveryKey('OOOOO-OOOOO-OOOOO-OOOOO-OOOOO-OOOOO'), 'BAD_RECOVERY_KEY');
  await expectCode(() => Pure.parseRecoveryKey('ABC'), 'BAD_RECOVERY_KEY');
});

test('在函数作用域（模拟 Tampermonkey @grant 包裹）下仍能取到 noble', async () => {
  const bundle = fs.readFileSync(path.join(__dirname, '..', 'userscript', 'vendor', 'noble', 'noble.bundle.js'), 'utf8');
  const pure = fs.readFileSync(path.join(__dirname, '..', 'userscript', 'crypto-pure.js'), 'utf8');
  // new Function 的 body 就是函数作用域：var KDNoble 不会成为全局属性。
  const factory = new Function(
    'globalThis',
    bundle + '\n' + pure + '\nreturn (typeof KDCrypto !== "undefined") ? KDCrypto : globalThis.KDCrypto;'
  );
  const api = factory(globalThis);
  assert.equal(api.backend, 'pure');
  const mk = await api.deriveMaster('scope-check', new Uint8Array(16).fill(3), 100000);
  assert.equal(mk.length, 32);
});

test('Base64 与常数时间比较行为一致', async () => {
  const bytes = Pure.randomBytes(40);
  const b64 = Pure.b64encode(bytes);
  assert.equal(hex(Pure.b64decode(b64)), hex(bytes));
  assert.equal(Pure.b64encode(bytes), Native.b64encode(bytes));
  assert.equal(Pure.bytesEqual(bytes, bytes), true);
  assert.equal(Pure.bytesEqual(bytes, Pure.randomBytes(40)), false);
  await expectCode(() => Pure.b64decode('===='), 'BAD_BASE64');
});
