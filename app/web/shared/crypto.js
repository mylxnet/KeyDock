/**
 * 密钥坞 KeyDock · 加密模块 crypto.js
 *
 * 同一份文件供三处使用：
 *   1) 管理后台通过 <script> 加载（window.KDCrypto）；
 *   2) 油猴脚本构建时直接拼接；
 *   3) Node 18+ 通过 require() 做单元测试。
 *
 * 只依赖 Web Crypto（globalThis.crypto）、TextEncoder/TextDecoder、btoa/atob，
 * 无任何第三方依赖。所有异步函数返回 Promise；参数/解密错误抛出 KDError
 * （err.name === 'KDError'，err.code 为具体错误码）。
 */
(function (root) {
  'use strict';

  // ---------- 常量（测试会断言，不可随意改动） ----------

  var KDF_ITER = 600000;          // PBKDF2 默认迭代次数
  var SALT_LEN = 16;              // KDF salt 字节数
  var IV_LEN = 12;                // AES-GCM IV 字节数
  var INFO_AUTH = 'keydock-auth-v1'; // HKDF 派生 AuthKey 的 info
  var INFO_WRAP = 'keydock-wrap-v1'; // HKDF 派生包装密钥的 info
  // 恢复密钥字母表：32 个字符，去掉易混淆的 0/O/1/I。
  var RK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var RK_GROUPS = 6;              // 恢复密钥组数
  var RK_GROUP_LEN = 5;           // 每组字符数（6 × 5 = 30）
  var CIPHER_VERSION = 1;         // 密文格式版本
  var AAD_VK = 'keydock-vk';      // 包装库密钥 VK 时使用的 AAD

  // Node 18 的 globalThis.crypto 可能不含 subtle，退回 node:crypto 的 webcrypto。
  var webcrypto = (root.crypto && root.crypto.subtle) ? root.crypto : null;
  if (!webcrypto && typeof require === 'function') {
    try { webcrypto = require('node:crypto').webcrypto; } catch (e) { webcrypto = null; }
  }
  if (!webcrypto || !webcrypto.subtle) {
    throw new Error('KDCrypto: 当前环境不支持 Web Crypto');
  }

  var encoder = new TextEncoder();
  var decoder = new TextDecoder();

  // ---------- 基础工具 ----------

  // 构造统一错误对象：name 固定为 KDError，code 为业务错误码。
  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  function utf8Encode(s) {
    return encoder.encode(s);
  }

  function utf8Decode(bytes) {
    return decoder.decode(bytes);
  }

  // 把 Uint8Array / ArrayBuffer 统一成 Uint8Array；其余返回 null。
  function toBytes(v) {
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return null;
  }

  // 字节数组转小写十六进制（仅测试钩子使用）。
  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }

  // 生成 n 个密码学随机字节。
  function randomBytes(n) {
    if (typeof n !== 'number' || !isFinite(n) || n < 0 || Math.floor(n) !== n) {
      throw kdError('BAD_LENGTH', '随机字节数必须为非负整数');
    }
    var out = new Uint8Array(n);
    webcrypto.getRandomValues(out);
    return out;
  }

  // 标准 Base64 编码（带 = 补位）。
  function b64encode(u8) {
    var bytes = toBytes(u8);
    if (bytes === null) throw kdError('BAD_BASE64', '待编码数据必须为字节数组');
    var bin = '';
    // 分块拼接，避免超长数组导致调用栈溢出。
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    if (typeof root.btoa === 'function') return root.btoa(bin);
    return Buffer.from(bytes).toString('base64');
  }

  // 标准 Base64 解码；非法输入抛 BAD_BASE64。
  function b64decode(s) {
    if (typeof s !== 'string') throw kdError('BAD_BASE64', 'Base64 必须为字符串');
    if (s.length === 0) return new Uint8Array(0);
    // 长度须为 4 的倍数，字符集限定为标准 Base64，= 只能出现在末尾且最多两个。
    if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var bin;
    try {
      bin = (typeof root.atob === 'function') ? root.atob(s) : Buffer.from(s, 'base64').toString('binary');
    } catch (e) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  // 常数时间比较两个字节数组，长度不同直接返回 false。
  function bytesEqual(a, b) {
    var x = toBytes(a);
    var y = toBytes(b);
    if (x === null || y === null || x.length !== y.length) return false;
    var diff = 0;
    for (var i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
  }

  // ---------- 密钥派生 ----------

  // 由主密码派生不可导出的 HKDF 基键（MasterKey）。
  // password 先做 NFC 归一化再 UTF-8 编码；salt 必须 16 字节；iter 不得小于 100000。
  async function deriveMaster(password, salt, iter) {
    if (typeof password !== 'string') {
      throw kdError('EMPTY_PASSWORD', '主密码必须为字符串');
    }
    var pw = password.normalize ? password.normalize('NFC') : password;
    if (pw.length === 0) throw kdError('EMPTY_PASSWORD', '主密码不能为空');

    var s = toBytes(salt);
    if (s === null || s.length !== SALT_LEN) {
      throw kdError('BAD_SALT', 'salt 长度必须为 ' + SALT_LEN + ' 字节');
    }
    var it = (iter === undefined || iter === null) ? KDF_ITER : iter;
    if (typeof it !== 'number' || !isFinite(it) || Math.floor(it) !== it || it < 100000) {
      throw kdError('BAD_ITER', '迭代次数必须为不小于 100000 的整数');
    }

    var base = await webcrypto.subtle.importKey(
      'raw', utf8Encode(pw), 'PBKDF2', false, ['deriveBits']
    );
    var bits = await webcrypto.subtle.deriveBits(
      { name: 'PBKDF2', salt: s, iterations: it, hash: 'SHA-256' },
      base, 256
    );
    // 导入为不可导出的 HKDF 基键，后续只能用于派生。
    return webcrypto.subtle.importKey(
      'raw', new Uint8Array(bits), 'HKDF', false, ['deriveBits', 'deriveKey']
    );
  }

  // 由 MasterKey 派生 32 字节 AuthKey（服务端只保存其哈希）。
  async function deriveAuth(mk) {
    var bits = await webcrypto.subtle.deriveBits(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8Encode(INFO_AUTH) },
      mk, 256
    );
    return new Uint8Array(bits);
  }

  // 由 MasterKey 派生 AES-GCM 256 包装密钥（不可导出）。
  async function deriveWrapKey(mk) {
    return webcrypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: utf8Encode(INFO_WRAP) },
      mk,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }

  // ---------- 库密钥（VK）包装 ----------

  // 随机生成可导出的 AES-GCM 256 库密钥（包装时需要导出原始字节）。
  async function newVaultKey() {
    return webcrypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
    );
  }

  // 内部：用 AES-GCM 加密字节数组，返回固定键顺序的密文 JSON。
  async function encBytes(key, plain, aadBytes) {
    var iv = randomBytes(IV_LEN);
    var ct = await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv: iv, additionalData: aadBytes },
      key, plain
    );
    return JSON.stringify({
      v: CIPHER_VERSION,
      iv: b64encode(iv),
      ct: b64encode(new Uint8Array(ct))
    });
  }

  // 解析密文 JSON；JSON 非法、字段缺失、Base64 非法均视为解密失败。
  // 版本不符抛 BAD_VERSION（接口允许）。
  function parseCipher(s) {
    if (typeof s !== 'string') throw kdError('DECRYPT_FAILED', '密文必须为字符串');
    var obj;
    try { obj = JSON.parse(s); } catch (e) { throw kdError('DECRYPT_FAILED', '密文不是合法 JSON'); }
    if (!obj || typeof obj !== 'object') throw kdError('DECRYPT_FAILED', '密文结构非法');
    if (obj.v !== CIPHER_VERSION) throw kdError('BAD_VERSION', '不支持的密文版本: ' + obj.v);
    if (typeof obj.iv !== 'string' || typeof obj.ct !== 'string') {
      throw kdError('DECRYPT_FAILED', '密文字段缺失');
    }
    var iv, ct;
    try {
      iv = b64decode(obj.iv);
      ct = b64decode(obj.ct);
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '密文字段不是合法 Base64');
    }
    if (iv.length !== IV_LEN) throw kdError('DECRYPT_FAILED', 'IV 长度非法');
    return { iv: iv, ct: ct };
  }

  // 用包装密钥加密库密钥原始字节，AAD 固定为 keydock-vk。
  async function wrapVK(wk, vk) {
    var raw = new Uint8Array(await webcrypto.subtle.exportKey('raw', vk));
    if (raw.length !== 32) throw kdError('DECRYPT_FAILED', '库密钥长度非法');
    return encBytes(wk, raw, utf8Encode(AAD_VK));
  }

  // 解包库密钥；密钥错误、IV/密文被篡改、AAD 不符均抛 DECRYPT_FAILED。
  async function unwrapVK(wk, s) {
    var c = parseCipher(s);
    var raw;
    try {
      raw = await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: c.iv, additionalData: utf8Encode(AAD_VK) },
        wk, c.ct
      );
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '库密钥解包失败');
    }
    if (raw.byteLength !== 32) throw kdError('DECRYPT_FAILED', '解包后的库密钥长度非法');
    return webcrypto.subtle.importKey(
      'raw', raw, { name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']
    );
  }

  // ---------- 条目加解密 ----------

  // AAD 规则：条目 ID + ":" + 修订号，防止密文被挪用到其他条目/版本。
  function itemAAD(id, rev) {
    return String(id) + ':' + String(rev);
  }

  // 加密任意可 JSON 序列化对象；AAD 为字符串。
  async function encItem(vk, obj, aad) {
    if (typeof aad !== 'string') throw kdError('BAD_AAD', 'AAD 必须为字符串');
    var plain = utf8Encode(JSON.stringify(obj));
    return encBytes(vk, plain, utf8Encode(aad));
  }

  // 解密条目；AAD 不符、IV/密文被改、版本不符均失败。
  async function decItem(vk, s, aad) {
    if (typeof aad !== 'string') throw kdError('DECRYPT_FAILED', 'AAD 必须为字符串');
    var c = parseCipher(s);
    var plain;
    try {
      plain = await webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv: c.iv, additionalData: utf8Encode(aad) },
        vk, c.ct
      );
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目解密失败');
    }
    var text;
    try { text = utf8Decode(new Uint8Array(plain)); } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目明文不是合法 UTF-8');
    }
    try { return JSON.parse(text); } catch (e) {
      throw kdError('DECRYPT_FAILED', '条目明文不是合法 JSON');
    }
  }

  // ---------- 恢复密钥 ----------

  // 生成 30 个字符的恢复密钥，格式 XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX。
  // 32 个字母表字符恰好整除 256，直接取模即可获得均匀分布。
  function newRecoveryKey() {
    var total = RK_GROUPS * RK_GROUP_LEN;
    var bytes = randomBytes(total);
    var groups = [];
    for (var g = 0; g < RK_GROUPS; g++) {
      var part = '';
      for (var i = 0; i < RK_GROUP_LEN; i++) {
        part += RK_ALPHABET.charAt(bytes[g * RK_GROUP_LEN + i] % RK_ALPHABET.length);
      }
      groups.push(part);
    }
    return groups.join('-');
  }

  // 解析恢复密钥：容错大小写、空格、换行与多余 -；O/0/I/1 一律报错。
  function parseRecoveryKey(s) {
    if (typeof s !== 'string') throw kdError('BAD_RECOVERY_KEY', '恢复密钥必须为字符串');
    var text = s.toUpperCase().replace(/[\s-]/g, '');
    var total = RK_GROUPS * RK_GROUP_LEN;
    if (text.length !== total) {
      throw kdError('BAD_RECOVERY_KEY', '恢复密钥长度必须为 ' + total + ' 个字符');
    }
    for (var i = 0; i < text.length; i++) {
      if (RK_ALPHABET.indexOf(text.charAt(i)) < 0) {
        throw kdError('BAD_RECOVERY_KEY', '恢复密钥含非法字符: ' + text.charAt(i));
      }
    }
    var groups = [];
    for (var g = 0; g < RK_GROUPS; g++) {
      groups.push(text.slice(g * RK_GROUP_LEN, (g + 1) * RK_GROUP_LEN));
    }
    return groups.join('-');
  }

  // 由恢复密钥派生 MasterKey：先规范化为带分隔符的大写格式，再走主密码同一流程。
  async function deriveFromRecovery(rk, salt, iter) {
    return deriveMaster(parseRecoveryKey(rk), salt, iter);
  }

  // ---------- 导出 ----------

  var api = {
    KDF_ITER: KDF_ITER,
    SALT_LEN: SALT_LEN,
    IV_LEN: IV_LEN,
    INFO_AUTH: INFO_AUTH,
    INFO_WRAP: INFO_WRAP,
    RK_ALPHABET: RK_ALPHABET,
    RK_GROUPS: RK_GROUPS,
    RK_GROUP_LEN: RK_GROUP_LEN,
    CIPHER_VERSION: CIPHER_VERSION,

    randomBytes: randomBytes,
    b64encode: b64encode,
    b64decode: b64decode,
    bytesEqual: bytesEqual,

    deriveMaster: deriveMaster,
    deriveAuth: deriveAuth,
    deriveWrapKey: deriveWrapKey,
    newVaultKey: newVaultKey,
    wrapVK: wrapVK,
    unwrapVK: unwrapVK,
    encItem: encItem,
    decItem: decItem,
    itemAAD: itemAAD,
    newRecoveryKey: newRecoveryKey,
    parseRecoveryKey: parseRecoveryKey,
    deriveFromRecovery: deriveFromRecovery,

    // 仅供测试：注入固定 IV 进行加密，返回整段密文（含 tag）的小写 hex。
    _test: {
      encWithIV: async function (key, plain, iv, aad) {
        var p = toBytes(plain);
        var ivb = toBytes(iv);
        if (p === null || ivb === null) throw kdError('BAD_INPUT', 'plain/iv 必须为字节数组');
        if (ivb.length !== IV_LEN) throw kdError('BAD_IV', 'IV 长度必须为 12 字节');
        var aadBytes;
        if (aad === undefined || aad === null) aadBytes = new Uint8Array(0);
        else if (typeof aad === 'string') aadBytes = utf8Encode(aad);
        else {
          aadBytes = toBytes(aad);
          if (aadBytes === null) throw kdError('BAD_INPUT', 'AAD 类型非法');
        }
        var ct = await webcrypto.subtle.encrypt(
          { name: 'AES-GCM', iv: ivb, additionalData: aadBytes },
          key, p
        );
        return toHex(new Uint8Array(ct));
      }
    }
  };

  root.KDCrypto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
