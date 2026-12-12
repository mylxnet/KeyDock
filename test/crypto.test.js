/**
 * crypto.js 单元测试（Node 内置 node:test / node:assert，无第三方依赖）。
 * 覆盖：测试向量 V1–V3、往返加解密、失败路径、恢复密钥、Base64 与常数时间比较。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const KDCrypto = require('../app/web/shared/crypto.js');
const vectors = JSON.parse(fs.readFileSync(path.join(__dirname, 'crypto.vectors.json'), 'utf8'));

function bytesFromHex(hex) {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

function hexFromBytes(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

// 断言 Promise 以指定 KDError.code 拒绝。
async function expectCode(fn, code) {
  await assert.rejects(fn, (err) => {
    assert.equal(err.name, 'KDError', '错误 name 应为 KDError');
    assert.equal(err.code, code);
    return true;
  });
}

const SALT = bytesFromHex(vectors.params.saltHex);
const ITER = vectors.params.iter;

test('常量值符合接口约定', () => {
  assert.equal(KDCrypto.KDF_ITER, 600000);
  assert.equal(KDCrypto.SALT_LEN, 16);
  assert.equal(KDCrypto.IV_LEN, 12);
  assert.equal(KDCrypto.INFO_AUTH, 'keydock-auth-v1');
  assert.equal(KDCrypto.INFO_WRAP, 'keydock-wrap-v1');
  assert.equal(KDCrypto.RK_ALPHABET, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789');
  assert.equal(KDCrypto.RK_ALPHABET.length, 32);
  assert.equal(KDCrypto.RK_GROUPS, 6);
  assert.equal(KDCrypto.RK_GROUP_LEN, 5);
  assert.equal(KDCrypto.CIPHER_VERSION, 1);
});

test('V1：deriveAuth 与固定向量一致', async () => {
  const mk = await KDCrypto.deriveMaster(vectors.V1.password, SALT, ITER);
  const auth = await KDCrypto.deriveAuth(mk);
  assert.equal(hexFromBytes(auth), vectors.V1.authHex);
});

test('V2：包装密钥 + 固定 IV 加密与向量一致', async () => {
  const mk = await KDCrypto.deriveMaster(vectors.V1.password, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const plain = bytesFromHex(vectors.V2.vkPlainHex);
  const iv = bytesFromHex(vectors.V2.ivHex);
  const hex = await KDCrypto._test.encWithIV(wk, plain, iv, vectors.V2.aad);
  assert.equal(hex, vectors.V2.cipherHex);
});

test('V3：中文与 emoji 密码（NFC）与向量一致', async () => {
  const mk = await KDCrypto.deriveMaster(vectors.V3.password, SALT, ITER);
  const auth = await KDCrypto.deriveAuth(mk);
  assert.equal(hexFromBytes(auth), vectors.V3.authHex);
});

test('条目加解密往返：中文、emoji、空字符串字段', async () => {
  const vk = await KDCrypto.newVaultKey();
  const obj = {
    title: '密钥坞🔑',
    username: '',
    notes: '第一行\n第二行 "引号" \\反斜杠',
    count: 42,
    nested: { list: [1, 2, 3], ok: true },
    nil: null
  };
  const aad = KDCrypto.itemAAD('item-1', 3);
  assert.equal(aad, 'item-1:3');
  const cipher = await KDCrypto.encItem(vk, obj, aad);
  const back = await KDCrypto.decItem(vk, cipher, aad);
  assert.deepEqual(back, obj);
});

test('密文格式：键顺序固定为 v、iv、ct，且 v=1', async () => {
  const vk = await KDCrypto.newVaultKey();
  const cipher = await KDCrypto.encItem(vk, { a: 1 }, 'x:1');
  assert.match(cipher, /^\{"v":1,"iv":"[A-Za-z0-9+/]+={0,2}","ct":"[A-Za-z0-9+/]+={0,2}"\}$/);
  assert.deepEqual(Object.keys(JSON.parse(cipher)), ['v', 'iv', 'ct']);
  const parsed = JSON.parse(cipher);
  assert.equal(KDCrypto.b64decode(parsed.iv).length, 12);
});

test('每次加密 IV 不同（1000 次无重复）', async () => {
  const vk = await KDCrypto.newVaultKey();
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const cipher = await KDCrypto.encItem(vk, { i }, 'iv:test');
    const iv = JSON.parse(cipher).iv;
    assert.equal(seen.has(iv), false, 'IV 重复: ' + iv);
    seen.add(iv);
  }
  assert.equal(seen.size, 1000);
});

test('库密钥包装/解包往返，且解包后字节一致', async () => {
  const mk = await KDCrypto.deriveMaster(vectors.V1.password, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const vk = await KDCrypto.newVaultKey();
  const wrapped = await KDCrypto.wrapVK(wk, vk);
  const restored = await KDCrypto.unwrapVK(wk, wrapped);

  const a = new Uint8Array(await crypto.subtle.exportKey('raw', vk));
  const b = new Uint8Array(await crypto.subtle.exportKey('raw', restored));
  assert.equal(KDCrypto.bytesEqual(a, b), true);

  // 解包出的库密钥可直接用于条目加解密。
  const cipher = await KDCrypto.encItem(restored, { ok: 1 }, 'id:1');
  assert.deepEqual(await KDCrypto.decItem(vk, cipher, 'id:1'), { ok: 1 });
});

test('失败路径：错误密钥 / 篡改 IV / 篡改密文 / AAD 不符均为 DECRYPT_FAILED', async () => {
  const vk = await KDCrypto.newVaultKey();
  const other = await KDCrypto.newVaultKey();
  const aad = KDCrypto.itemAAD('item-9', 1);
  const cipher = await KDCrypto.encItem(vk, { secret: 'x' }, aad);

  // 错误密钥
  await expectCode(() => KDCrypto.decItem(other, cipher, aad), 'DECRYPT_FAILED');
  // AAD 不符
  await expectCode(() => KDCrypto.decItem(vk, cipher, KDCrypto.itemAAD('item-9', 2)), 'DECRYPT_FAILED');
  // 篡改 IV 1 位
  const ivObj = JSON.parse(cipher);
  const iv = KDCrypto.b64decode(ivObj.iv);
  iv[0] ^= 0x01;
  ivObj.iv = KDCrypto.b64encode(iv);
  await expectCode(() => KDCrypto.decItem(vk, JSON.stringify(ivObj), aad), 'DECRYPT_FAILED');
  // 篡改密文 1 位
  const ctObj = JSON.parse(cipher);
  const ct = KDCrypto.b64decode(ctObj.ct);
  ct[ct.length - 1] ^= 0x01;
  ctObj.ct = KDCrypto.b64encode(ct);
  await expectCode(() => KDCrypto.decItem(vk, JSON.stringify(ctObj), aad), 'DECRYPT_FAILED');
  // 版本不符
  const vObj = JSON.parse(cipher);
  vObj.v = 2;
  await expectCode(() => KDCrypto.decItem(vk, JSON.stringify(vObj), aad), 'BAD_VERSION');
  // 非法 JSON / 非法 Base64
  await expectCode(() => KDCrypto.decItem(vk, 'not-json', aad), 'DECRYPT_FAILED');
  await expectCode(() => KDCrypto.decItem(vk, '{"v":1,"iv":"!!","ct":"@@@"}', aad), 'DECRYPT_FAILED');
});

test('包装密钥失败路径：错误密钥与篡改密文', async () => {
  const mk = await KDCrypto.deriveMaster(vectors.V1.password, SALT, ITER);
  const wk = await KDCrypto.deriveWrapKey(mk);
  const wk2 = await KDCrypto.deriveWrapKey(await KDCrypto.deriveMaster('Other-Password', SALT, ITER));
  const vk = await KDCrypto.newVaultKey();
  const wrapped = await KDCrypto.wrapVK(wk, vk);

  await expectCode(() => KDCrypto.unwrapVK(wk2, wrapped), 'DECRYPT_FAILED');
  const obj = JSON.parse(wrapped);
  obj.iv = KDCrypto.b64encode(new Uint8Array(12));
  await expectCode(() => KDCrypto.unwrapVK(wk, JSON.stringify(obj)), 'DECRYPT_FAILED');
});

test('deriveMaster 参数校验', async () => {
  await expectCode(() => KDCrypto.deriveMaster('', SALT, ITER), 'EMPTY_PASSWORD');
  await expectCode(() => KDCrypto.deriveMaster('pw', new Uint8Array(15), ITER), 'BAD_SALT');
  await expectCode(() => KDCrypto.deriveMaster('pw', SALT, 99999), 'BAD_ITER');
});

test('Base64 编解码与非法输入', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 255]);
  assert.equal(KDCrypto.b64encode(bytes), 'AAEC+v8=');
  assert.deepEqual(KDCrypto.b64decode('AAEC+v8='), bytes);
  assert.deepEqual(KDCrypto.b64decode(''), new Uint8Array(0));
  for (const bad of ['!!!!', 'AAA', 'A===', 'AA=A', 'AA EC']) {
    assert.throws(() => KDCrypto.b64decode(bad), (err) => err.name === 'KDError' && err.code === 'BAD_BASE64');
  }
});

test('bytesEqual 常数时间比较', () => {
  assert.equal(KDCrypto.bytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3])), true);
  assert.equal(KDCrypto.bytesEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4])), false);
  assert.equal(KDCrypto.bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3])), false);
});

test('恢复密钥：1000 次生成格式与字符集均合法，且不重复', () => {
  const re = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}(?:-[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{5}){5}$/;
  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const rk = KDCrypto.newRecoveryKey();
    assert.match(rk, re);
    assert.equal(rk.replace(/-/g, '').length, 30);
    assert.equal(/[0O1I]/.test(rk), false, '恢复密钥不应含 0/O/1/I: ' + rk);
    seen.add(rk);
  }
  // 150 位随机，1000 次不应重复（概率上极低）。
  assert.equal(seen.size, 1000);
});

test('恢复密钥解析：大小写、空格、多余 -、换行容错', () => {
  const canonical = 'ABCDE-FGHJK-MNPQR-STUVW-XYZ23-45678';
  for (const input of [
    canonical,
    canonical.toLowerCase(),
    'abcde fghjk mnpqr stuvw xyz23 45678',
    ' ABCDE--FGHJK---MNPQR-STUVW-XYZ23-45678 ',
    'ABCDE\r\nFGHJK\nMNPQR\tSTUVW XYZ23 45678',
    'abcdeFGHJKmnpqrSTUVWxyz2345678'
  ]) {
    assert.equal(KDCrypto.parseRecoveryKey(input), canonical, '输入: ' + JSON.stringify(input));
  }
});

test('恢复密钥解析：非法字符与长度报 BAD_RECOVERY_KEY', () => {
  const bad = [
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ2O-45678', // O
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ20-45678', // 0
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ2I-45678', // I
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ21-45678', // 1
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ23-4567',  // 少 1 位
    'ABCDE-FGHJK-MNPQR-STUVW-XYZ23-456789', // 多 1 位
    ''
  ];
  for (const s of bad) {
    assert.throws(() => KDCrypto.parseRecoveryKey(s), (err) => err.name === 'KDError' && err.code === 'BAD_RECOVERY_KEY', '输入: ' + JSON.stringify(s));
  }
  assert.throws(() => KDCrypto.parseRecoveryKey(null), (err) => err.code === 'BAD_RECOVERY_KEY');
});

test('deriveFromRecovery：同一密钥不同写法派生结果一致', async () => {
  const canonical = 'ABCDE-FGHJK-MNPQR-STUVW-XYZ23-45678';
  const mk1 = await KDCrypto.deriveFromRecovery(canonical, SALT, ITER);
  const mk2 = await KDCrypto.deriveFromRecovery(canonical.toLowerCase().replace(/-/g, ' '), SALT, ITER);
  const auth1 = await KDCrypto.deriveAuth(mk1);
  const auth2 = await KDCrypto.deriveAuth(mk2);
  assert.equal(hexFromBytes(auth1), hexFromBytes(auth2));
});
