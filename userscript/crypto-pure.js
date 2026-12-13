/**
 * 密钥坞 KeyDock · 油猴脚本专用加密后端 crypto-pure.js
 *
 * 与 app/web/shared/crypto.js 的函数名、参数、错误码、密文格式完全一致，
 * 但底层不使用 Web Crypto（HTTP 页面没有 crypto.subtle），改用随包携带的
 * @noble/hashes 1.8.0 与 @noble/ciphers 1.3.0（均 MIT，见 vendor/noble/）。
 *
 * 与原生后端的差异只有一点：MK / WK / VK 以 Uint8Array 句柄传递，
 * 而不是不可导出的 CryptoKey。调用方（vault.js）只把这些对象原样传回，
 * 不做任何属性访问，因此两者可互换。
 *
 * 随机数仍只用 crypto.getRandomValues（非安全上下文同样可用），
 * 禁止 Math.random；算法参数不得裁剪。
 */
(function (root) {
  'use strict';

  // ---------- 常量（必须与 shared/crypto.js 一致） ----------
  var KDF_ITER = 600000;
  var SALT_LEN = 16;
  var IV_LEN = 12;
  var INFO_AUTH = 'keydock-auth-v1';
  var INFO_WRAP = 'keydock-wrap-v1';
  var RK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  var RK_GROUPS = 6;
  var RK_GROUP_LEN = 5;
  var CIPHER_VERSION = 1;
  var AAD_VK = 'keydock-vk';
  var KEY_LEN = 32;

  // Tampermonkey 在 @grant 模式下会把整段脚本包进函数作用域，
  // vendor 束里的 var KDNoble 可能是局部变量而不是 globalThis 属性，故两种都查。
  var noble = (typeof KDNoble !== 'undefined' && KDNoble) || root.KDNoble;
  if (!noble || !noble.pbkdf2 || !noble.sha256 || !noble.hkdf || !noble.gcm) {
    throw new Error('KDCrypto: 缺少纯 JS 加密束（KDNoble）');
  }
  if (!root.crypto || typeof root.crypto.getRandomValues !== 'function') {
    throw new Error('KDCrypto: 当前环境不支持 crypto.getRandomValues');
  }

  var encoder = new TextEncoder();
  var decoder = new TextDecoder();

  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  function utf8Encode(s) { return encoder.encode(s); }
  function utf8Decode(bytes) { return decoder.decode(bytes); }

  function toBytes(v) {
    if (v instanceof Uint8Array) return v;
    if (v instanceof ArrayBuffer) return new Uint8Array(v);
    if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
    return null;
  }

  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += ('0' + bytes[i].toString(16)).slice(-2);
    }
    return out;
  }

  // 生成 n 个密码学随机字节；仅使用 getRandomValues。
  function randomBytes(n) {
    if (typeof n !== 'number' || !isFinite(n) || n < 0 || Math.floor(n) !== n) {
      throw kdError('BAD_LENGTH', '随机字节数必须为非负整数');
    }
    var out = new Uint8Array(n);
    root.crypto.getRandomValues(out);
    return out;
  }

  function b64encode(u8) {
    var bytes = toBytes(u8);
    if (bytes === null) throw kdError('BAD_BASE64', '待编码数据必须为字节数组');
    var bin = '';
    var chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) {
      bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    if (typeof root.btoa === 'function') return root.btoa(bin);
    return Buffer.from(bytes).toString('base64');
  }

  function b64decode(s) {
    if (typeof s !== 'string') throw kdError('BAD_BASE64', 'Base64 必须为字符串');
    if (s.length === 0) return new Uint8Array(0);
    if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var bin;
    try {
      bin = (typeof root.atob === 'function')
        ? root.atob(s)
        : Buffer.from(s, 'base64').toString('binary');
    } catch (e) {
      throw kdError('BAD_BASE64', '非法 Base64 字符串');
    }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesEqual(a, b) {
    var x = toBytes(a);
    var y = toBytes(b);
    if (x === null || y === null || x.length !== y.length) return false;
    var diff = 0;
    for (var i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
    return diff === 0;
  }

  function checkKey(key) {
    var k = toBytes(key);
    if (k === null || k.length !== KEY_LEN) {
      throw kdError('BAD_KEY', '密钥必须为 32 字节');
    }
    return k;
  }

  // ---------- 密钥派生 ----------

  // PBKDF2-SHA256 派生 MasterKey（返回 32 字节句柄，不进入任何存储）。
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

    // 让出一次事件循环，便于界面先画出「正在解锁」再开始计算。
    await Promise.resolve();
    var bits = noble.pbkdf2(noble.sha256, utf8Encode(pw), s, { c: it, dkLen: KEY_LEN });
    return new Uint8Array(bits);
  }

  // HKDF-SHA256 派生 32 字节 AuthKey。
  async function deriveAuth(mk) {
    var k = checkKey(mk);
    var out = noble.hkdf(noble.sha256, k, new Uint8Array(32), utf8Encode(INFO_AUTH), KEY_LEN);
    return new Uint8Array(out);
  }

  // HKDF-SHA256 派生 32 字节包装密钥。
  async function deriveWrapKey(mk) {
    var k = checkKey(mk);
    var out = noble.hkdf(noble.sha256, k, new Uint8Array(32), utf8Encode(INFO_WRAP), KEY_LEN);
    return new Uint8Array(out);
  }

  // ---------- 库密钥包装 ----------

  async function newVaultKey() {
    return randomBytes(KEY_LEN);
  }

  async function encBytes(key, plain, aadBytes) {
    var k = checkKey(key);
    var iv = randomBytes(IV_LEN);
    var ct = noble.gcm(k, iv, aadBytes).encrypt(toBytes(plain) || new Uint8Array(0));
    return JSON.stringify({
      v: CIPHER_VERSION,
      iv: b64encode(iv),
      ct: b64encode(new Uint8Array(ct))
    });
  }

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

  async function wrapVK(wk, vk) {
    var raw = checkKey(vk);
    return encBytes(wk, raw, utf8Encode(AAD_VK));
  }

  async function unwrapVK(wk, s) {
    var k = checkKey(wk);
    var c = parseCipher(s);
    var raw;
    try {
      raw = noble.gcm(k, c.iv, utf8Encode(AAD_VK)).decrypt(c.ct);
    } catch (e) {
      throw kdError('DECRYPT_FAILED', '库密钥解包失败');
    }
    if (!raw || raw.length !== KEY_LEN) throw kdError('DECRYPT_FAILED', '解包后的库密钥长度非法');
    return new Uint8Array(raw);
  }

  // ---------- 条目加解密 ----------

  function itemAAD(id, rev) {
    return String(id) + ':' + String(rev);
  }

  async function encItem(vk, obj, aad) {
    if (typeof aad !== 'string') throw kdError('BAD_AAD', 'AAD 必须为字符串');
    return encBytes(vk, utf8Encode(JSON.stringify(obj)), utf8Encode(aad));
  }

  async function decItem(vk, s, aad) {
    if (typeof aad !== 'string') throw kdError('DECRYPT_FAILED', 'AAD 必须为字符串');
    var k = checkKey(vk);
    var c = parseCipher(s);
    var plain;
    try {
      plain = noble.gcm(k, c.iv, utf8Encode(aad)).decrypt(c.ct);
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

  async function deriveFromRecovery(rk, salt, iter) {
    return deriveMaster(parseRecoveryKey(rk), salt, iter);
  }

  var api = {
    backend: 'pure',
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

    // 仅供测试：固定 IV 加密，返回含 tag 密文的小写 hex。
    _test: {
      encWithIV: async function (key, plain, iv, aad) {
        var k = checkKey(key);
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
        var ct = noble.gcm(k, ivb, aadBytes).encrypt(p);
        return toHex(new Uint8Array(ct));
      }
    }
  };

  root.KDCrypto = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
