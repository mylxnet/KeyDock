'use strict';
// S1-T03 失败路径：错误密钥、改 1 位 IV、改 1 位 ct、AAD 不符、v=2、非法 Base64、
// 空密码、salt 长度 15、iter 99999 —— 各自的 code。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_helpers.js');

const PASSWORD = 'KeyDock-Test-2026';
const SALT = h.range(0x00, 0x0f);
const ITER = 100000;

async function setup(t) {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return null;
  const vk = await KDCrypto.newVaultKey();
  const aad = KDCrypto.itemAAD('item-9', 5);
  const cipher = await KDCrypto.encItem(vk, { 名称: '值', emoji: '🔑' }, aad);
  return { KDCrypto, vk, aad, cipher };
}

test('S1-T03 decItem：错误密钥 → DECRYPT_FAILED', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, aad, cipher } = env;

  const otherVK = await KDCrypto.newVaultKey();
  await h.expectKDFailure(KDCrypto.decItem(otherVK, cipher, aad), ['DECRYPT_FAILED'], '错误密钥');
});

test('S1-T03 decItem：IV 改 1 位 → DECRYPT_FAILED', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, aad, cipher } = env;

  const c = h.parseCipher(cipher);
  c.iv = h.flipFirstBit(c.iv);
  await h.expectKDFailure(KDCrypto.decItem(vk, JSON.stringify(c), aad), ['DECRYPT_FAILED'], '篡改 IV');
});

test('S1-T03 decItem：密文改 1 位 → DECRYPT_FAILED', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, aad, cipher } = env;

  const c = h.parseCipher(cipher);
  c.ct = h.flipFirstBit(c.ct);
  await h.expectKDFailure(KDCrypto.decItem(vk, JSON.stringify(c), aad), ['DECRYPT_FAILED'], '篡改密文');
});

test('S1-T03 decItem：tag 改 1 位 → DECRYPT_FAILED', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, aad, cipher } = env;

  const c = h.parseCipher(cipher);
  const raw = Buffer.from(c.ct, 'base64');
  raw[raw.length - 1] ^= 0x01; // 最后 16 字节是 tag
  c.ct = raw.toString('base64');
  await h.expectKDFailure(KDCrypto.decItem(vk, JSON.stringify(c), aad), ['DECRYPT_FAILED'], '篡改 tag');
});

test('S1-T03 decItem：AAD 不符 → DECRYPT_FAILED', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, cipher } = env;

  await h.expectKDFailure(KDCrypto.decItem(vk, cipher, 'item-9:6'), ['DECRYPT_FAILED'], 'AAD 不符');
  // 完全不同的 AAD 字符串
  await h.expectKDFailure(KDCrypto.decItem(vk, cipher, 'other'), ['DECRYPT_FAILED'], 'AAD 完全不同');
});

test('S1-T03 decItem：v=2 版本不符 → DECRYPT_FAILED 或 BAD_VERSION', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, aad, cipher } = env;

  const c = h.parseCipher(cipher);
  c.v = 2;
  await h.expectKDFailure(KDCrypto.decItem(vk, JSON.stringify(c), aad), ['DECRYPT_FAILED', 'BAD_VERSION'], 'v=2');
});

test('S1-T03 decItem：非法 Base64 → DECRYPT_FAILED 或 BAD_BASE64', async (t) => {
  const env = await setup(t);
  if (!env) return;
  const { KDCrypto, vk, aad, cipher } = env;

  // 接口只规定了 b64decode 的 BAD_BASE64；decItem 内部解码失败时两种 code 均可接受，
  // 但必须是 KDError，绝不能返回明文。疑问见 stage1_test_report.md。
  const badIv = h.parseCipher(cipher);
  badIv.iv = '!!!!not-base64!!!!';
  await h.expectKDFailure(
    KDCrypto.decItem(vk, JSON.stringify(badIv), aad),
    ['DECRYPT_FAILED', 'BAD_BASE64'],
    'iv 非法 Base64',
  );

  const badCt = h.parseCipher(cipher);
  badCt.ct = '***';
  await h.expectKDFailure(
    KDCrypto.decItem(vk, JSON.stringify(badCt), aad),
    ['DECRYPT_FAILED', 'BAD_BASE64'],
    'ct 非法 Base64',
  );
});

test('S1-T03 b64decode：非法输入 → BAD_BASE64', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  for (const bad of ['!!!!', '====', '%%%%', '中文', '@@@@']) {
    let err = null;
    try {
      KDCrypto.b64decode(bad);
    } catch (e) {
      err = e;
    }
    assert.ok(err, `b64decode(${JSON.stringify(bad)}) 应抛错`);
    assert.strictEqual(err.name, 'KDError', `b64decode(${JSON.stringify(bad)}) err.name 应为 KDError`);
    assert.strictEqual(err.code, 'BAD_BASE64', `b64decode(${JSON.stringify(bad)}) code 应为 BAD_BASE64，实际 ${err.code}`);
  }
});

test('S1-T03 unwrapVK：错误包装密钥 → DECRYPT_FAILED', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk1 = await KDCrypto.deriveMaster(PASSWORD, SALT, ITER);
  const mk2 = await KDCrypto.deriveMaster('另一个密码', SALT, ITER);
  const wk1 = await KDCrypto.deriveWrapKey(mk1);
  const wk2 = await KDCrypto.deriveWrapKey(mk2);

  const s = await KDCrypto.wrapVK(wk1, await KDCrypto.newVaultKey());
  await h.expectKDFailure(KDCrypto.unwrapVK(wk2, s), ['DECRYPT_FAILED'], 'unwrapVK 错误 wk');
});

test('S1-T03 unwrapVK：密文改 1 位 → DECRYPT_FAILED', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const s = await KDCrypto.wrapVK(wk, await KDCrypto.newVaultKey());

  const c = h.parseCipher(s);
  c.ct = h.flipFirstBit(c.ct);
  await h.expectKDFailure(KDCrypto.unwrapVK(wk, JSON.stringify(c)), ['DECRYPT_FAILED'], 'unwrapVK 篡改密文');
});

test('S1-T03 unwrapVK：IV 改 1 位 → DECRYPT_FAILED', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const s = await KDCrypto.wrapVK(wk, await KDCrypto.newVaultKey());

  const c = h.parseCipher(s);
  c.iv = h.flipFirstBit(c.iv);
  await h.expectKDFailure(KDCrypto.unwrapVK(wk, JSON.stringify(c)), ['DECRYPT_FAILED'], 'unwrapVK 篡改 IV');
});

test('S1-T03 unwrapVK：v=2 版本不符 → DECRYPT_FAILED 或 BAD_VERSION', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const s = await KDCrypto.wrapVK(wk, await KDCrypto.newVaultKey());

  const c = h.parseCipher(s);
  c.v = 2;
  await h.expectKDFailure(
    KDCrypto.unwrapVK(wk, JSON.stringify(c)),
    ['DECRYPT_FAILED', 'BAD_VERSION'],
    'unwrapVK v=2',
  );
});

test('S1-T03 deriveMaster：空密码 → EMPTY_PASSWORD', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  await h.expectKDFailure(KDCrypto.deriveMaster('', SALT, ITER), ['EMPTY_PASSWORD'], '空密码');

  // NFC 归一化后仍为空（如零宽字符被去掉时）不在此断言之列，仅断言真正的空串
});

test('S1-T03 deriveMaster：salt 长度 15 → BAD_SALT', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  await h.expectKDFailure(KDCrypto.deriveMaster(PASSWORD, h.range(0, 14), ITER), ['BAD_SALT'], 'salt 15 字节');
  await h.expectKDFailure(KDCrypto.deriveMaster(PASSWORD, h.range(0, 16), ITER), ['BAD_SALT'], 'salt 17 字节');
  await h.expectKDFailure(KDCrypto.deriveMaster(PASSWORD, new Uint8Array(0), ITER), ['BAD_SALT'], 'salt 0 字节');
});

test('S1-T03 deriveMaster：iter 99999 → BAD_ITER，100000 可用', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  await h.expectKDFailure(KDCrypto.deriveMaster(PASSWORD, SALT, 99999), ['BAD_ITER'], 'iter 99999');

  const mk = await KDCrypto.deriveMaster(PASSWORD, SALT, 100000);
  assert.ok(mk, 'iter=100000 应被接受');
  assert.strictEqual(mk.extractable, false, 'MK 必须不可导出');
  await assert.rejects(
    globalThis.crypto.subtle.exportKey('raw', mk),
    '导出 MK 原始字节必须失败（不可导出）',
  );
});

test('S1-T03 deriveMaster：默认 iter 为 600000（省略参数不报错）', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD, SALT);
  assert.ok(mk, '省略 iter 应使用默认值并成功');
});
