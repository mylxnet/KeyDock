/**
 * psl.js 单元测试：接口样例表、补充样例、IP 识别与错误路径。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const KDPsl = require('../app/web/shared/psl.js');

// 接口文档 stage1_interfaces.md 第 2 节样例表。
const TABLE = [
  ['login.taobao.com', 'taobao.com'],
  ['WWW.TaoBao.COM.', 'taobao.com'],
  ['passport.jd.com:443', 'jd.com'],
  ['a.com.cn', 'a.com.cn'],
  ['b.com.cn', 'b.com.cn'],
  ['x.y.gov.cn', 'y.gov.cn'],
  ['mylxnet.github.io', 'mylxnet.github.io'],
  ['nas.example.com:5667', '3222094.xyz'],
  ['192.168.1.1:8080', '192.168.1.1'],
  ['[240e:335::a784]:10086', '240e:335::a784'],
  ['localhost:18090', 'localhost'],
  ['nas', 'nas'],
  ['com.cn', 'com.cn']
];

test('接口样例表逐条通过', () => {
  for (const [input, want] of TABLE) {
    assert.equal(KDPsl.baseDomain(input), want, '输入: ' + input);
  }
});

test('补充样例：多级后缀与托管域名', () => {
  const cases = [
    ['a.b.co.uk', 'b.co.uk'],
    ['x.sh.cn', 'x.sh.cn'],
    ['user.pages.dev', 'user.pages.dev'],
    ['sub.a.com.cn', 'a.com.cn'],
    ['www.example.com.', 'example.com'],
    ['deep.sub.taobao.com:8080', 'taobao.com'],
    ['my.vercel.app', 'my.vercel.app'],
    ['x.y.z.com', 'z.com']
  ];
  for (const [input, want] of cases) {
    assert.equal(KDPsl.baseDomain(input), want, '输入: ' + input);
  }
});

test('补充样例：IP 与 IPv6', () => {
  assert.equal(KDPsl.baseDomain('::1'), '::1');
  assert.equal(KDPsl.baseDomain('[::1]'), '::1');
  assert.equal(KDPsl.baseDomain('[240E:335::A784]:10086'), '240e:335::a784');
  assert.equal(KDPsl.baseDomain('2001:DB8::1'), '2001:db8::1');
  assert.equal(KDPsl.baseDomain('10.0.0.1'), '10.0.0.1');
  assert.equal(KDPsl.baseDomain('LOCALHOST'), 'localhost');
});

test('isIP 识别 IPv4 / IPv6', () => {
  assert.equal(KDPsl.isIP('192.168.1.1'), true);
  assert.equal(KDPsl.isIP('255.255.255.255'), true);
  assert.equal(KDPsl.isIP('256.255.255.255'), false);
  assert.equal(KDPsl.isIP('1.2.3'), false);
  assert.equal(KDPsl.isIP('::1'), true);
  assert.equal(KDPsl.isIP('2001:db8::1'), true);
  assert.equal(KDPsl.isIP('[::1]'), true);
  assert.equal(KDPsl.isIP('[240E:335::A784]'), true);
  assert.equal(KDPsl.isIP('example.com'), false);
  assert.equal(KDPsl.isIP(':::'), false);
  assert.equal(KDPsl.isIP(''), false);
  assert.equal(KDPsl.isIP(null), false);
});

test('空串与非字符串抛 BAD_HOST', () => {
  for (const bad of ['', '   ', null, undefined, 123, {}]) {
    assert.throws(() => KDPsl.baseDomain(bad), (err) => err.name === 'KDError' && err.code === 'BAD_HOST', '输入: ' + String(bad));
  }
});

test('SUFFIXES 为只读数组且包含必需后缀', () => {
  assert.equal(Array.isArray(KDPsl.SUFFIXES), true);
  assert.equal(Object.isFrozen(KDPsl.SUFFIXES), true);
  for (const s of [
    'com', 'net', 'org', 'xyz', 'io', 'dev', 'app', 'cn',
    'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'ac.cn',
    'bj.cn', 'sh.cn', 'gd.cn',
    'com.hk', 'com.tw', 'co.jp', 'co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.kr', 'com.sg',
    'github.io', 'gitee.io', 'vercel.app', 'netlify.app', 'pages.dev'
  ]) {
    assert.equal(KDPsl.SUFFIXES.includes(s), true, '缺少后缀: ' + s);
  }
});
