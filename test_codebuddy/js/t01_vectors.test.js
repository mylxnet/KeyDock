'use strict';
// S1-T01 向量独立计算：用 Node 内置 crypto.pbkdf2Sync / hkdfSync / createCipheriv('aes-256-gcm')
// 自行算出 V1/V2/V3，与 KDCrypto 的实际输出比对。不读取 test/crypto.vectors.json。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_helpers.js');

const PASSWORD_V1 = 'KeyDock-Test-2026';
const PASSWORD_V3 = '密钥坞🔑'; // 含中文与 emoji，NFC 后即原串
const SALT = h.range(0x00, 0x0f); // 16 字节 0x00..0x0f
const ITER = 100000; // 接口允许的加速迭代数
const VK_PLAIN = h.range(0x20, 0x3f); // 32 字节 0x20..0x3f
const V2_IV = h.range(0x40, 0x4b); // 12 字节 0x40..0x4b
const V2_AAD = 'keydock-vk';

test('S1-T01 V1：deriveAuth 与 Node 内置 PBKDF2+HKDF 独立计算一致', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD_V1, SALT, ITER);
  const auth = await KDCrypto.deriveAuth(mk);
  assert.ok(auth instanceof Uint8Array, 'deriveAuth 应返回 Uint8Array');
  assert.strictEqual(auth.length, 32, 'deriveAuth 输出应为 32 字节');

  const want = h.refAuthHex(PASSWORD_V1, SALT, ITER);
  assert.strictEqual(h.hex(auth), want, 'V1 deriveAuth 输出与独立计算不一致');
});

test('S1-T01 V2：wrapVK 路径（固定 IV）密文与独立计算一致', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  assert.ok(KDCrypto._test && typeof KDCrypto._test.encWithIV === 'function', '缺少测试钩子 KDCrypto._test.encWithIV');

  const mk = await KDCrypto.deriveMaster(PASSWORD_V1, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);

  // 接口第 1 节规定 _test.encWithIV 返回「密文 hex」（密文 + 16 字节 tag，不含 JSON 外壳）
  const gotHex = await KDCrypto._test.encWithIV(wk, VK_PLAIN, V2_IV, V2_AAD);
  assert.strictEqual(typeof gotHex, 'string', '_test.encWithIV 应返回 hex 字符串');
  assert.match(gotHex, /^[0-9a-fA-F]+$/, `_test.encWithIV 返回值应为 hex，实际: ${gotHex}`);

  const wantKey = h.refWrapKeyRaw(PASSWORD_V1, SALT, ITER);
  const wantCt = h.refGcmHex(wantKey, VK_PLAIN, V2_IV, V2_AAD);

  assert.strictEqual(gotHex.toLowerCase(), wantCt, 'V2 密文 hex 与独立计算不一致');
  // 32 字节明文 + 16 字节 tag = 48 字节 = 96 个 hex 字符
  assert.strictEqual(gotHex.length, (VK_PLAIN.length + 16) * 2, 'V2 密文长度应为明文 32 字节 + tag 16 字节');
});

test('S1-T01 V2 交叉：unwrapVK 解 V2 密文应还原 0x20..0x3f 的原始 VK 字节', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;
  if (!KDCrypto._test || typeof KDCrypto._test.encWithIV !== 'function') {
    t.skip('缺少 KDCrypto._test.encWithIV');
    return;
  }

  const mk = await KDCrypto.deriveMaster(PASSWORD_V1, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);

  // V2 的明文就是 VK 的原始 32 字节；把 hex 结果按接口的密文 JSON 格式包装后再解开，
  // 应逐字节相等（同时验证 IV 与 AAD 与固定向量一致）
  const gotHex = await KDCrypto._test.encWithIV(wk, VK_PLAIN, V2_IV, V2_AAD);
  const s = JSON.stringify({
    v: 1,
    iv: KDCrypto.b64encode(V2_IV),
    ct: KDCrypto.b64encode(h.fromHex(gotHex)),
  });
  const back = await KDCrypto.unwrapVK(wk, s);
  const raw = await globalThis.crypto.subtle.exportKey('raw', back);
  assert.strictEqual(Buffer.from(raw).toString('hex'), h.hex(VK_PLAIN), 'unwrapVK 解出的 VK 原始字节与 V2 明文不一致');
});

test('S1-T01 V3：中文 + emoji 密码（NFC）的 deriveAuth 与独立计算一致', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster(PASSWORD_V3, SALT, ITER);
  const auth = await KDCrypto.deriveAuth(mk);

  const want = h.refAuthHex(PASSWORD_V3, SALT, ITER);
  assert.strictEqual(h.hex(auth), want, 'V3 deriveAuth 输出与独立计算不一致');

  // NFC 归一化：等价分解形式的密码必须得到同一结果
  const decomposed = PASSWORD_V3.normalize('NFD');
  if (decomposed !== PASSWORD_V3) {
    const mk2 = await KDCrypto.deriveMaster(decomposed, SALT, ITER);
    const auth2 = await KDCrypto.deriveAuth(mk2);
    assert.strictEqual(h.hex(auth2), want, 'decompose 形式的密码未按 NFC 归一化');
  }
});
