'use strict';
// 测试辅助：加载被测 shared 模块、独立的 Node 内置 crypto 参考实现、断言工具。
// 只依据 doc/tasks/stage1_interfaces.md 写测试，不读取 app/ 下的实现。

const fs = require('node:fs');
const path = require('node:path');
const nodeCrypto = require('node:crypto');
const assert = require('node:assert');

// 被测文件位置：app/web/shared/（接口第 1、2 节）
const SHARED_DIR = path.resolve(__dirname, '..', '..', 'app', 'web', 'shared');

// 接口第 1 节规定的常量（独立硬编码，用于交叉校验实现是否一致）
const SPEC = {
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

/**
 * 加载 shared 模块并校验 UMD 形态。
 * 文件尚未生成时跳过（第 1 次运行编码 Agent 并行进行中），而不是伪造失败。
 */
function loadShared(t, fileName, globalName) {
  const file = path.join(SHARED_DIR, fileName);
  if (!fs.existsSync(file)) {
    t.skip(`${fileName} 尚未生成（app/web/shared/ 为空），本用例未运行`);
    return null;
  }
  delete require.cache[require.resolve(file)];
  const api = require(file);
  assert.ok(api && typeof api === 'object', `${fileName} 未导出对象`);
  assert.strictEqual(
    globalThis[globalName],
    api,
    `${fileName} 未按要求把 api 挂到 globalThis.${globalName}（UMD 形态不符）`,
  );
  return api;
}

function loadCrypto(t) {
  return loadShared(t, 'crypto.js', 'KDCrypto');
}

function loadPsl(t) {
  return loadShared(t, 'psl.js', 'KDPsl');
}

// ---------- 独立的参考实现：只用 Node 内置 crypto，按 PROJECT.md 第 3 节参数计算 ----------

function toBuf(u8) {
  return Buffer.from(u8.buffer ? u8.buffer : u8, u8.byteOffset || 0, u8.byteLength);
}

/** PBKDF2-HMAC-SHA256(密码 NFC 后 UTF-8, salt, iter, 32 字节) → Buffer */
function refMk(password, salt, iter) {
  const pw = Buffer.from(String(password).normalize('NFC'), 'utf8');
  return nodeCrypto.pbkdf2Sync(pw, Buffer.from(salt), iter, 32, 'sha256');
}

/** HKDF-SHA256，salt 为 32 字节全 0，info 指定，输出 32 字节 → Buffer */
function refHkdf(mkRaw, info) {
  const out = nodeCrypto.hkdfSync('sha256', mkRaw, Buffer.alloc(32), Buffer.from(info, 'utf8'), 32);
  return Buffer.from(out);
}

/** 参考 deriveAuth：返回 hex */
function refAuthHex(password, salt, iter) {
  return refHkdf(refMk(password, salt, iter), SPEC.INFO_AUTH).toString('hex');
}

/** 参考 deriveWrapKey：返回 32 字节原始键 */
function refWrapKeyRaw(password, salt, iter) {
  return refHkdf(refMk(password, salt, iter), SPEC.INFO_WRAP);
}

/** 参考 AES-256-GCM 加密：返回「密文 + 16 字节 tag」的 hex */
function refGcmHex(keyRaw, plain, iv, aad) {
  const c = nodeCrypto.createCipheriv('aes-256-gcm', Buffer.from(keyRaw), Buffer.from(iv));
  c.setAAD(Buffer.from(aad, 'utf8'));
  return Buffer.concat([c.update(Buffer.from(plain)), c.final(), c.getAuthTag()]).toString('hex');
}

// ---------- 通用工具 ----------

const hex = (u8) => Buffer.from(u8).toString('hex');
const fromHex = (s) => new Uint8Array(Buffer.from(s, 'hex'));
const range = (start, end) => new Uint8Array(Array.from({ length: end - start + 1 }, (_, i) => start + i));

/** 解析密文 JSON 字符串 */
function parseCipher(s) {
  assert.strictEqual(typeof s, 'string', '密文应为字符串');
  return JSON.parse(s);
}

/** 把 Base64 的第一字节翻转 1 位（保持仍是合法 Base64） */
function flipFirstBit(base64) {
  const b = Buffer.from(base64, 'base64');
  assert.ok(b.length > 0, '待翻转的 Base64 解码后为空');
  b[0] ^= 0x01;
  return b.toString('base64');
}

/**
 * 断言异步调用失败并给出 KDError 及允许的 code 集合。
 * 返回捕获到的错误，便于额外断言。
 */
async function expectKDFailure(promise, allowedCodes, where) {
  let err = null;
  try {
    await promise;
  } catch (e) {
    err = e;
  }
  assert.ok(err, `${where}: 期望抛出 KDError(${allowedCodes.join(' 或 ')})，实际成功返回`);
  assert.strictEqual(err.name, 'KDError', `${where}: err.name 应为 KDError，实际 "${err.name}"`);
  assert.ok(
    allowedCodes.includes(err.code),
    `${where}: err.code = ${String(err.code)}，期望 ${allowedCodes.join(' 或 ')}`,
  );
  return err;
}

/** 生成一个随机测试用 VaultKey（不依赖被测实现的推导，仅用其 newVaultKey） */
async function freshVK(KDCrypto) {
  return KDCrypto.newVaultKey();
}

module.exports = {
  SPEC,
  SHARED_DIR,
  loadCrypto,
  loadPsl,
  refMk,
  refHkdf,
  refAuthHex,
  refWrapKeyRaw,
  refGcmHex,
  hex,
  fromHex,
  range,
  toBuf,
  parseCipher,
  flipFirstBit,
  expectKDFailure,
  freshVK,
};
