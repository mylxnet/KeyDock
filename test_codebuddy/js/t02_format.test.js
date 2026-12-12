'use strict';
// S1-T02 常量值、密文 JSON 格式与键顺序、IV 每次不同（1000 次）、往返任意对象。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_helpers.js');

// 与接口表逐项比对（期望值在此独立硬编码，不复用实现的常量）
const EXPECT_CONSTANTS = {
  KDF_ITER: 600000,
  SALT_LEN: 16,
  IV_LEN: 12,
  INFO_AUTH: 'keydock-auth-v1',
  INFO_WRAP: 'keydock-wrap-v1',
  RK_ALPHABET: 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789',
  RK_GROUPS: 6,
  RK_GROUP_LEN: 5,
  CIPHER_VERSION: 1,
};

test('S1-T02 常量值与接口约定逐项一致', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  for (const [k, want] of Object.entries(EXPECT_CONSTANTS)) {
    assert.strictEqual(KDCrypto[k], want, `常量 ${k} = ${String(KDCrypto[k])}，期望 ${String(want)}`);
  }
  // RK 字母表 32 个字符，且不含易混字符 0 O 1 I
  assert.strictEqual(KDCrypto.RK_ALPHABET.length, 32, 'RK_ALPHABET 长度应为 32');
  for (const c of '0O1I') {
    assert.ok(!KDCrypto.RK_ALPHABET.includes(c), `RK_ALPHABET 不应含 ${c}`);
  }
  // 30 字符 = 150 位
  assert.strictEqual(KDCrypto.RK_GROUPS * KDCrypto.RK_GROUP_LEN, 30, 'RK_GROUPS × RK_GROUP_LEN 应为 30');
});

test('S1-T02 randomBytes 返回指定长度的 Uint8Array 且随机', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const a = KDCrypto.randomBytes(16);
  const b = KDCrypto.randomBytes(16);
  assert.ok(a instanceof Uint8Array && b instanceof Uint8Array, 'randomBytes 应返回 Uint8Array');
  assert.strictEqual(a.length, 16);
  assert.notStrictEqual(h.hex(a), h.hex(b), '两次 randomBytes 结果不应相同');
});

test('S1-T02 b64encode 为标准 Base64（带 =）且与 b64decode 互逆', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  // 1 字节 → 带两个 '='；2 字节 → 带一个 '='；3 字节 → 无 '='
  assert.strictEqual(KDCrypto.b64encode(new Uint8Array([0x00])), 'AA==');
  assert.strictEqual(KDCrypto.b64encode(new Uint8Array([0xff, 0xff])), '//8=');
  assert.strictEqual(KDCrypto.b64encode(new Uint8Array([0x01, 0x02, 0x03])), 'AQID');

  const buf = h.range(0, 255);
  const s = KDCrypto.b64encode(buf);
  assert.strictEqual(s, Buffer.from(buf).toString('base64'), 'b64encode 结果与 Node 标准 Base64 不一致');
  assert.strictEqual(h.hex(KDCrypto.b64decode(s)), h.hex(buf), 'b64decode 未还原原文');
});

test('S1-T02 密文格式：JSON 字符串，键顺序固定 v、iv、ct', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const vk = await KDCrypto.newVaultKey();
  const s = await KDCrypto.encItem(vk, { hello: '世界' }, KDCrypto.itemAAD('item-1', 3));

  assert.strictEqual(typeof s, 'string', 'encItem 应返回字符串');
  // 键顺序与键名完全固定：{"v":1,"iv":"...","ct":"..."}，不允许空格
  assert.match(s, /^\{"v":1,"iv":"[^"]+","ct":"[^"]+"\}$/, `密文格式不符，实际: ${s}`);

  const c = h.parseCipher(s);
  assert.deepStrictEqual(Object.keys(c), ['v', 'iv', 'ct'], 'key 顺序应为 v、iv、ct');
  assert.strictEqual(c.v, 1, 'v 应为 1');
  assert.strictEqual(Buffer.from(c.iv, 'base64').length, 12, 'iv 解码后应为 12 字节');
  assert.ok(Buffer.from(c.ct, 'base64').length > 16, 'ct 应为密文 + 16 字节 tag');
  // Base64 必须是标准形式（可被 Node 解回同一字节）
  assert.strictEqual(Buffer.from(c.iv, 'base64').toString('base64'), c.iv, 'iv 不是标准 Base64');
  assert.strictEqual(Buffer.from(c.ct, 'base64').toString('base64'), c.ct, 'ct 不是标准 Base64');
});

test('S1-T02 deriveWrapKey：AES-GCM 256 且不可导出；newVaultKey 可导出', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const mk = await KDCrypto.deriveMaster('KeyDock-Test-2026', h.range(0, 15), 100000);
  const wk = await KDCrypto.deriveWrapKey(mk);
  assert.strictEqual(wk.type, 'secret', 'WK 应为 secret 键');
  assert.strictEqual(wk.extractable, false, 'WK 必须不可导出');
  assert.strictEqual(wk.algorithm.name, 'AES-GCM', 'WK 算法应为 AES-GCM');
  assert.strictEqual(wk.algorithm.length, 256, 'WK 长度应为 256 位');
  await assert.rejects(globalThis.crypto.subtle.exportKey('raw', wk), '导出 WK 原始字节必须失败');

  const vk = await KDCrypto.newVaultKey();
  assert.strictEqual(vk.type, 'secret', 'VK 应为 secret 键');
  assert.strictEqual(vk.extractable, true, 'VK 必须可导出（包装需要）');
  assert.strictEqual(vk.algorithm.name, 'AES-GCM', 'VK 算法应为 AES-GCM');
  assert.strictEqual(vk.algorithm.length, 256, 'VK 长度应为 256 位');
  const raw = await globalThis.crypto.subtle.exportKey('raw', vk);
  assert.strictEqual(Buffer.from(raw).length, 32, 'VK 原始字节应为 32 字节');
});

test('S1-T02 wrapVK 密文格式与 unwrapVK 往返', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const password = 'KeyDock-Test-2026';
  const mk = await KDCrypto.deriveMaster(password, h.range(0, 15), 100000);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const vk = await KDCrypto.newVaultKey();
  const rawBefore = Buffer.from(await globalThis.crypto.subtle.exportKey('raw', vk));

  const s = await KDCrypto.wrapVK(wk, vk);
  assert.match(s, /^\{"v":1,"iv":"[^"]+","ct":"[^"]+"\}$/, `wrapVK 密文格式不符，实际: ${s}`);
  assert.strictEqual(Buffer.from(h.parseCipher(s).iv, 'base64').length, 12, 'wrapVK 的 iv 应为 12 字节');

  const back = await KDCrypto.unwrapVK(wk, s);
  const rawAfter = Buffer.from(await globalThis.crypto.subtle.exportKey('raw', back));
  assert.strictEqual(rawAfter.toString('hex'), rawBefore.toString('hex'), 'wrapVK/unwrapVK 往返后 VK 字节不一致');
});

test('S1-T02 IV 每次不同：1000 次加密无重复 IV', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const vk = await KDCrypto.newVaultKey();
  const aad = KDCrypto.itemAAD('item-iv', 1);
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const c = h.parseCipher(await KDCrypto.encItem(vk, { i }, aad));
    seen.add(c.iv);
  }
  assert.strictEqual(seen.size, 1000, `1000 次加密中产生了重复 IV（唯一数 ${seen.size}）`);
});

test('S1-T02 itemAAD 拼接规则', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  assert.strictEqual(KDCrypto.itemAAD('abc', 7), 'abc:7');
  assert.strictEqual(KDCrypto.itemAAD('', 0), ':0');
});

test('S1-T02 bytesEqual 正确比较', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  assert.strictEqual(KDCrypto.bytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.strictEqual(KDCrypto.bytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.strictEqual(KDCrypto.bytesEqual(new Uint8Array(0), new Uint8Array(0)), true);
  assert.strictEqual(KDCrypto.bytesEqual(new Uint8Array([1]), new Uint8Array([1, 0])), false);
});

test('S1-T02 默认 KDF 迭代次数确为 600000（省略 iter 与显式 600000 结果一致）', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const password = 'KeyDock-Test-2026';
  const salt = h.range(0, 15);
  const mkDefault = await KDCrypto.deriveMaster(password, salt);
  const authDefault = await KDCrypto.deriveAuth(mkDefault);
  const mkExplicit = await KDCrypto.deriveMaster(password, salt, 600000);
  const authExplicit = await KDCrypto.deriveAuth(mkExplicit);

  assert.strictEqual(h.hex(authDefault), h.hex(authExplicit), '省略 iter 时应与 iter=600000 结果一致');
  assert.strictEqual(h.hex(authDefault), h.refAuthHex(password, salt, 600000), '默认 iter 与独立计算的 600000 次不一致');
});

test('S1-T02 任意对象往返（中文、emoji、空串字段、嵌套、特殊值）', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const vk = await KDCrypto.newVaultKey();
  const aad = KDCrypto.itemAAD('id-往返', 42);
  const samples = [
    { name: '淘宝', user: '张三', note: '' },
    { name: '🔑 密钥坞 🔐', emojiField: '😀😃😄', nested: { 中文键: '值', list: [1, '二', true, null] } },
    { empty: '', emptyObj: {}, emptyArr: [] },
    { n: 0, neg: -1, f: 1.5, big: 9007199254740991, b: false, nul: null },
    { s: 'line1\nline2\ttab "quote" \\ back', html: '<script>alert(1)</script>' },
    { とても長い: 'あ'.repeat(1000) },
  ];

  for (const obj of samples) {
    const s = await KDCrypto.encItem(vk, obj, aad);
    const back = await KDCrypto.decItem(vk, s, aad);
    assert.deepStrictEqual(back, obj, `往返后对象不一致: ${JSON.stringify(obj).slice(0, 80)}`);
  }

  // 数组 root 与字符串 root 也按 JSON 序列化处理
  const arr = [1, '二', { 三: '叁' }];
  assert.deepStrictEqual(await KDCrypto.decItem(vk, await KDCrypto.encItem(vk, arr, aad), aad), arr);
  assert.strictEqual(await KDCrypto.decItem(vk, await KDCrypto.encItem(vk, '纯字符串', aad), aad), '纯字符串');
});

test('S1-T02 同一 AAD 下密文不同（含随机 IV），但都能解回同一对象', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const vk = await KDCrypto.newVaultKey();
  const obj = { a: 1 };
  const aad = KDCrypto.itemAAD('same', 1);
  const c1 = await KDCrypto.encItem(vk, obj, aad);
  const c2 = await KDCrypto.encItem(vk, obj, aad);
  assert.notStrictEqual(c1, c2, '相同明文两次加密结果不应相同');
  assert.deepStrictEqual(await KDCrypto.decItem(vk, c1, aad), obj);
  assert.deepStrictEqual(await KDCrypto.decItem(vk, c2, aad), obj);
});
