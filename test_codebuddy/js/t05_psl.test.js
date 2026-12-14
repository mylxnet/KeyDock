'use strict';
// S1-T05 psl：接口样例表全部 + 补充 15 条以上，SUFFIXES 内容抽检，isIP 与 BAD_HOST。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_helpers.js');

// 接口第 2 节「必须满足的样例」逐条
const SPEC_TABLE = [
  ['login.taobao.com', 'taobao.com'],
  ['WWW.TaoBao.COM.', 'taobao.com'],
  ['passport.jd.com:443', 'jd.com'],
  ['a.com.cn', 'a.com.cn'],
  ['b.com.cn', 'b.com.cn'],
  ['x.y.gov.cn', 'y.gov.cn'],
  ['mylxnet.github.io', 'mylxnet.github.io'],
  ['nas.example.com:5667', 'example.com'],
  ['192.168.1.1:8080', '192.168.1.1'],
  ['[240e:335::a784]:10086', '240e:335::a784'],
  ['localhost:18090', 'localhost'],
  ['nas', 'nas'],
  ['com.cn', 'com.cn'],
];

// 补充 15 条以上
const EXTRA_TABLE = [
  ['a.b.co.uk', 'b.co.uk'],
  ['x.sh.cn', 'x.sh.cn'],
  ['user.pages.dev', 'user.pages.dev'],
  ['::1', '::1'],
  ['240E:335::A784', '240e:335::a784'],
  ['[::1]', '::1'],
  ['[::1]:443', '::1'],
  ['10.0.0.1', '10.0.0.1'],
  ['shop.example.top', 'example.top'],
  ['www.example.app', 'example.app'],
  ['a.b.example.app', 'example.app'],
  ['example.net.cn', 'example.net.cn'],
  ['example.edu.cn', 'example.edu.cn'],
  ['example.ac.uk', 'example.ac.uk'],
  ['example.co.jp', 'example.co.jp'],
  ['foo.bar.gitee.io', 'bar.gitee.io'],
  ['MyKeyDock.Vercel.App.', 'mykeydock.vercel.app'],
  ['Example.COM:443', 'example.com'],
  ['NAS', 'nas'],
  ['taobao.com.', 'taobao.com'],
  ['nas.example.com', 'example.com'],
  ['WWW.Example.NET.cn:8443', 'example.net.cn'],
  ['test.netlify.app', 'test.netlify.app'],
  ['a.b.c.com.tw', 'c.com.tw'],
  ['a.b.co.kr', 'b.co.kr'],
];

test('S1-T05 接口样例表全部通过', async (t) => {
  const KDPsl = h.loadPsl(t);
  if (!KDPsl) return;

  for (const [input, want] of SPEC_TABLE) {
    assert.strictEqual(KDPsl.baseDomain(input), want, `baseDomain(${JSON.stringify(input)}) 期望 ${want}`);
  }
});

test('S1-T05 补充样例（CO.UK / 省级 CN / pages.dev / IPv6 / IPv4 / 大小写 / 端口）', async (t) => {
  const KDPsl = h.loadPsl(t);
  if (!KDPsl) return;

  for (const [input, want] of EXTRA_TABLE) {
    assert.strictEqual(KDPsl.baseDomain(input), want, `baseDomain(${JSON.stringify(input)}) 期望 ${want}`);
  }
});

test('S1-T05 空串与非字符串 → BAD_HOST', async (t) => {
  const KDPsl = h.loadPsl(t);
  if (!KDPsl) return;

  for (const bad of ['', '   ', null, undefined, 123, {}, []]) {
    const err = await h.expectKDFailure(
      Promise.resolve().then(() => KDPsl.baseDomain(bad)),
      ['BAD_HOST'],
      `baseDomain(${String(bad)})`,
    );
    assert.ok(err.message && err.message.length > 0, '错误应带说明文字');
  }
});

test('S1-T05 isIP：IPv4/IPv6 判定', async (t) => {
  const KDPsl = h.loadPsl(t);
  if (!KDPsl) return;

  const yes = ['192.168.1.1', '10.0.0.1', '0.0.0.0', '255.255.255.255', '::1', '2001:db8::1', '240e:335::a784'];
  const no = ['example.com', 'localhost', 'nas', '1.2.3', '999.1.1.1', 'a.b.c', ''];

  for (const s of yes) assert.strictEqual(KDPsl.isIP(s), true, `isIP(${JSON.stringify(s)}) 应为 true`);
  for (const s of no) assert.strictEqual(KDPsl.isIP(s), false, `isIP(${JSON.stringify(s)}) 应为 false`);
});

test('S1-T05 SUFFIXES：内置后缀表内容抽检', async (t) => {
  const KDPsl = h.loadPsl(t);
  if (!KDPsl) return;

  assert.ok(Array.isArray(KDPsl.SUFFIXES), 'SUFFIXES 应为数组');
  assert.strictEqual(Object.isFrozen(KDPsl.SUFFIXES), true, 'SUFFIXES 应为只读（冻结）');
  const set = new Set(KDPsl.SUFFIXES);
  for (const s of KDPsl.SUFFIXES) {
    assert.strictEqual(typeof s, 'string', 'SUFFIXES 元素应为字符串');
    assert.strictEqual(s, s.toLowerCase(), `SUFFIXES 元素应小写: ${s}`);
  }

  // 通用顶级域
  for (const s of ['com', 'net', 'org', 'info', 'biz', 'xyz', 'top', 'io', 'dev', 'app', 'cn']) {
    assert.ok(set.has(s), `SUFFIXES 缺少 ${s}`);
  }
  // 二级 CN
  for (const s of ['com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn']) {
    assert.ok(set.has(s), `SUFFIXES 缺少 ${s}`);
  }
  // 省级 xx.cn：至少 34 个，且 34 个省级行政区全部在列
  const prov = KDPsl.SUFFIXES.filter((s) => /^[a-z]{2}\.cn$/.test(s));
  assert.ok(prov.length >= 34, `省级 xx.cn 应至少 34 个，实际 ${prov.length}`);
  const provinces = (
    'bj tj he sx nm ln jl hl sh js zj ah fj jx sd ha hb hn gd gx hi ' +
    'cq sc gz yn xz sn gs qh nx xj tw hk mo'
  )
    .split(' ')
    .map((p) => `${p}.cn`);
  assert.strictEqual(provinces.length, 34, '省级行政区清单应为 34 个');
  for (const s of provinces) {
    assert.ok(set.has(s), `SUFFIXES 缺少省级后缀 ${s}`);
  }
  // 其他地区与托管域
  for (const s of ['com.hk', 'com.tw', 'co.jp', 'co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.kr', 'com.sg']) {
    assert.ok(set.has(s), `SUFFIXES 缺少 ${s}`);
  }
  for (const s of ['github.io', 'gitee.io', 'vercel.app', 'netlify.app', 'pages.dev']) {
    assert.ok(set.has(s), `SUFFIXES 缺少托管后缀 ${s}`);
  }
});
