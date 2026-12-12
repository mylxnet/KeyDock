#!/usr/bin/env node
/**
 * 生成固定测试向量 test/crypto.vectors.json。
 *
 * 直接调用 app/web/shared/crypto.js 计算，生成后请勿手工修改；
 * 需要更新时重新执行：node scripts/gen_vectors.js
 */
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const KDCrypto = require(path.join(ROOT, 'app/web/shared/crypto.js'));

function bytesToHex(bytes) {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

function rangeBytes(start, count) {
  const out = new Uint8Array(count);
  for (let i = 0; i < count; i++) out[i] = (start + i) & 0xff;
  return out;
}

async function main() {
  const salt = rangeBytes(0x00, 16);          // 0x00..0x0f
  const iter = 100000;                        // 测试用加速迭代次数

  // V1：主密码 KeyDock-Test-2026 → deriveAuth
  const mk1 = await KDCrypto.deriveMaster('KeyDock-Test-2026', salt, iter);
  const auth1 = await KDCrypto.deriveAuth(mk1);

  // V2：同一 mk 派生包装密钥，对 VK 原始字节 0x20..0x3f 用 IV 0x40..0x4b 加密
  const wk = await KDCrypto.deriveWrapKey(mk1);
  const vkPlain = rangeBytes(0x20, 32);
  const iv = rangeBytes(0x40, 12);
  const cipherHex = await KDCrypto._test.encWithIV(wk, vkPlain, iv, 'keydock-vk');

  // V3：含中文与 emoji 的密码（NFC）→ deriveAuth
  const mk3 = await KDCrypto.deriveMaster('密钥坞🔑', salt, iter);
  const auth3 = await KDCrypto.deriveAuth(mk3);

  const vectors = {
    generatedBy: 'scripts/gen_vectors.js',
    note: '固定测试向量，由 Node 调用 app/web/shared/crypto.js 生成，人工不可改。hex 均为小写。',
    params: { saltHex: bytesToHex(salt), iter },
    V1: {
      password: 'KeyDock-Test-2026',
      saltHex: bytesToHex(salt),
      iter,
      authHex: bytesToHex(auth1)
    },
    V2: {
      aad: 'keydock-vk',
      vkPlainHex: bytesToHex(vkPlain),
      ivHex: bytesToHex(iv),
      cipherHex
    },
    V3: {
      password: '密钥坞🔑',
      saltHex: bytesToHex(salt),
      iter,
      authHex: bytesToHex(auth3)
    }
  };

  const outPath = path.join(ROOT, 'test/crypto.vectors.json');
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(vectors, null, 2) + '\n', 'utf8');
  console.log('已生成 ' + path.relative(ROOT, outPath));
  console.log('V1 auth: ' + vectors.V1.authHex);
  console.log('V2 cipher: ' + vectors.V2.cipherHex);
  console.log('V3 auth: ' + vectors.V3.authHex);
}

main().catch((err) => {
  console.error('生成测试向量失败:', err);
  process.exit(1);
});
