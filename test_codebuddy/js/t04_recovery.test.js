'use strict';
// S1-T04 恢复密钥：格式、字符集、分布粗检、解析容错与报错、deriveFromRecovery 跨写法一致。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_helpers.js');

const RK_RE = /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){5}$/; // 32 字符表 = 去 0/O/1/I 的 Base32
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function icount(s) {
  const m = new Map();
  for (const ch of s) m.set(ch, (m.get(ch) || 0) + 1);
  return m;
}

test('S1-T04 newRecoveryKey：1000 次格式与字符集均合法', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const seen = new Set();
  for (let i = 0; i < 1000; i++) {
    const rk = KDCrypto.newRecoveryKey();
    assert.strictEqual(typeof rk, 'string', 'newRecoveryKey 应返回字符串');
    assert.strictEqual(rk.length, 35, `恢复密钥长度应为 35（30 字符 + 5 个 -），实际 ${rk.length}: ${rk}`);
    assert.match(rk, RK_RE, `恢复密钥格式不符: ${rk}`);
    for (const ch of rk.replace(/-/g, '')) {
      assert.ok(ALPHABET.includes(ch), `出现字母表外字符 ${JSON.stringify(ch)}: ${rk}`);
    }
    seen.add(rk);
  }
  // 1000 次全部相同几乎不可能，出现说明随机源有问题
  assert.ok(seen.size > 990, `1000 个恢复密钥重复过多（唯一 ${seen.size}）`);
});

test('S1-T04 newRecoveryKey：10000 个密钥的字符分布在各字母期望值 ±30% 内', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const keys = 10000;
  let all = '';
  for (let i = 0; i < keys; i++) all += KDCrypto.newRecoveryKey().replace(/-/g, '');

  const total = keys * 30;
  assert.strictEqual(all.length, total, '总字符数应为 300000');
  const counts = icount(all);
  const expect = total / 32;

  // 32 个字符都必须出现过
  for (const ch of ALPHABET) {
    const c = counts.get(ch) || 0;
    assert.ok(c > 0, `字符 ${ch} 一次都没出现`);
    assert.ok(
      Math.abs(c - expect) <= expect * 0.3,
      `字符 ${ch} 出现 ${c} 次，期望 ${expect} ± 30%`,
    );
  }
  // 不应出现字母表外字符
  for (const ch of counts.keys()) {
    assert.ok(ALPHABET.includes(ch), `出现字母表外字符 ${JSON.stringify(ch)}`);
  }
});

test('S1-T04 parseRecoveryKey：大小写、空格、换行、多余 - 容错', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const rk = 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567';
  assert.strictEqual(KDCrypto.parseRecoveryKey(rk), rk, '规范写法应原样返回');

  const variants = [
    rk.toLowerCase(),
    rk.replace(/-/g, ''),
    rk.replace(/-/g, ' '),
    `  ${rk}  `,
    `\n${rk}\n`,
    rk.replace(/-/g, '\n'),
    rk.replace(/-/g, '--'),
    rk.replace(/-/g, ' - '),
    ` ${rk.toLowerCase().replace(/-/g, ' ')} \n`,
    `\t${rk.toLowerCase()}\n`,
  ];
  for (const v of variants) {
    assert.strictEqual(KDCrypto.parseRecoveryKey(v), rk, `容错解析失败: ${JSON.stringify(v)}`);
  }
});

test('S1-T04 parseRecoveryKey：含 0/O/1/I、长度不对、空串、非字符串 → BAD_RECOVERY_KEY', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const good = 'ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567';

  // 逐个用易混字符替换某一位（含不带分隔符的情形）
  const confuse = [
    `0${good.slice(1)}`,
    `O${good.slice(1)}`,
    `1${good.slice(1)}`,
    `I${good.slice(1)}`,
    good.replace('-', '0'),
    good.replace('3', 'O').replace('4', '1'),
  ];
  for (const s of confuse) {
    const err = await h.expectKDFailure(
      Promise.resolve().then(() => KDCrypto.parseRecoveryKey(s)),
      ['BAD_RECOVERY_KEY'],
      `易混字符 ${JSON.stringify(s)}`,
    );
    assert.ok(err.message && err.message.length > 0, '错误应带说明文字');
  }

  // 长度不对：29 / 31 / 0
  const chars = good.replace(/-/g, '');
  for (const s of [chars.slice(0, 29), chars + 'A', '', '   ', '-----']) {
    await h.expectKDFailure(
      Promise.resolve().then(() => KDCrypto.parseRecoveryKey(s)),
      ['BAD_RECOVERY_KEY'],
      `长度不对 ${JSON.stringify(s)}`,
    );
  }

  // 非字符串
  for (const v of [null, undefined, 123, {}, [], true]) {
    await h.expectKDFailure(
      Promise.resolve().then(() => KDCrypto.parseRecoveryKey(v)),
      ['BAD_RECOVERY_KEY'],
      `非字符串 ${String(v)}`,
    );
  }
});

test('S1-T04 deriveFromRecovery：同一密钥不同写法得到相同主密钥', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const salt = h.range(0x10, 0x1f);
  const rk = KDCrypto.newRecoveryKey();
  const variants = [
    rk,
    rk.toLowerCase(),
    rk.replace(/-/g, ' '),
    `\n${rk.toLowerCase()}\n`,
    rk.replace(/-/g, ''),
  ];

  const hexes = [];
  for (const v of variants) {
    const mk = await KDCrypto.deriveFromRecovery(v, salt, 100000);
    const auth = await KDCrypto.deriveAuth(mk);
    hexes.push(h.hex(auth));
  }
  for (let i = 1; i < hexes.length; i++) {
    assert.strictEqual(hexes[i], hexes[0], `第 ${i} 种写法派生的 AuthKey 与规范写法不一致`);
  }

  // 与独立计算对照：规范格式字符串按普通主密码流程派生
  const want = h.refAuthHex(rk, salt, 100000);
  assert.strictEqual(hexes[0], want, 'deriveFromRecovery 结果与独立 PBKDF2+HKDF 计算不一致');

  // 与 deriveMaster(parseRecoveryKey(rk)) 直接对照：接口要求二者走同一流程
  const canon = KDCrypto.parseRecoveryKey(rk);
  const mkCanon = await KDCrypto.deriveMaster(canon, salt, 100000);
  const authCanon = await KDCrypto.deriveAuth(mkCanon);
  assert.strictEqual(h.hex(authCanon), hexes[0], 'deriveFromRecovery 与 deriveMaster(parseRecoveryKey(rk)) 结果不一致');
});

test('S1-T04 deriveFromRecovery：非法密钥与非法 salt 分别抛对应 code', async (t) => {
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return;

  const salt = h.range(0x10, 0x1f);
  await h.expectKDFailure(
    KDCrypto.deriveFromRecovery('ABCDE-ABCDE', salt, 100000),
    ['BAD_RECOVERY_KEY'],
    'deriveFromRecovery 长度不足',
  );
  await h.expectKDFailure(
    KDCrypto.deriveFromRecovery('ABCDE-FGHJK-LMNPQ-RSTUV-WXYZ2-34567', h.range(0, 14), 100000),
    ['BAD_SALT'],
    'deriveFromRecovery salt 15 字节',
  );
});
