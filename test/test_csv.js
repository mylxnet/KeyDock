/**
 * shared/csv.js 单元测试：C4a-1。
 * 覆盖 BOM、引号内逗号/换行/成对双引号、\r\n、末行无换行、空行过滤、
 * 表头缺失、条数上限与七种行分类（new/dup/same/fdup/bad 两类）。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const KDCsv = require('../app/web/shared/csv.js');

function parse(text, existing, fname) {
  return KDCsv.parse(text, fname === undefined ? 'test.csv' : fname, existing || []);
}

test('BOM 与基本解析、k 序号、文件名原样返回', () => {
  const res = parse('\uFEFFname,url,username,password,note\n淘宝,https://login.taobao.com/,u1,p1,x\n', [], '示例.csv');
  assert.equal(res.fname, '示例.csv');
  assert.equal(res.rows.length, 1);
  const r = res.rows[0];
  assert.deepEqual(
    { k: r.k, title: r.title, url: r.url, user: r.user, pw: r.pw, st: r.st, act: r.act, on: r.on },
    {
      k: 0,
      title: '淘宝',
      url: 'https://login.taobao.com/',
      user: 'u1',
      pw: 'p1',
      st: 'new',
      act: 'keep',
      on: true
    }
  );
});

test('引号内逗号、换行与成对双引号转义', () => {
  const csv = 'name,url,username,password\n' +
    '"a,b",https://a.example.com/,"u""x","p,1"\n' +
    '"multi\nline",https://b.example.com/,u2,p2';
  const res = parse(csv);
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].title, 'a,b');
  assert.equal(res.rows[0].user, 'u"x');
  assert.equal(res.rows[0].pw, 'p,1');
  assert.equal(res.rows[1].title, 'multi\nline');
  assert.equal(res.rows[1].user, 'u2');
  assert.equal(res.rows[1].k, 1);
});

test('\\r\\n、\\r 分隔与末行无换行', () => {
  const res = parse('url,username,password\r\nhttps://a.example.com/,u1,p1\rhttps://b.example.com/,u2,p2');
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].url, 'https://a.example.com/');
  assert.equal(res.rows[1].url, 'https://b.example.com/');
});

test('全空行被丢弃，字段中的空值保留', () => {
  const res = parse('url,username,password\n\nhttps://a.example.com/,u1,p1\n\n,\n\nhttps://b.example.com/,,p2\n');
  assert.equal(res.rows.length, 2);
  assert.equal(res.rows[0].user, 'u1');
  assert.equal(res.rows[1].user, '');
  assert.equal(res.rows[1].pw, 'p2');
});

test('表头 trim/大小写容错，name 可缺省', () => {
  const res = parse(' URL , Username , Password \nhttps://a.example.com/,u1,p1');
  assert.equal(res.rows.length, 1);
  assert.equal(res.rows[0].title, '');
  assert.equal(res.rows[0].st, 'new');
});

test('表头缺少必需列抛 BAD_HEADER 并含当前表头原文', () => {
  assert.throws(
    () => parse('name,username,password\n淘宝,u1,p1'),
    (e) => {
      assert.equal(e.code, 'BAD_HEADER');
      assert.ok(e.message.indexOf('name, username, password') >= 0, e.message);
      return true;
    }
  );
  assert.throws(() => parse('url,username\nhttps://a.example.com/,u1'), (e) => e.code === 'BAD_HEADER');
  assert.throws(() => parse('url,password\nhttps://a.example.com/,p1'), (e) => e.code === 'BAD_HEADER');
});

test('Firefox 导出的表头（带引号、无 name 列）可直接导入', () => {
  const csv = '"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n' +
    '"https://example.com/login","u1","p1","","https://example.com","{g-1}","1700000000000","1700000000000","1700000000000"\n';
  const res = parse(csv);
  assert.equal(res.rows.length, 1);
  const r = res.rows[0];
  assert.equal(r.url, 'https://example.com/login');
  assert.equal(r.user, 'u1');
  assert.equal(r.pw, 'p1');
  assert.equal(r.st, 'new');
  assert.equal(r.on, true);
  assert.equal(r.title, '');          // 无 name 列，界面用主机名兜底
});

test('空文件抛 BAD_FORMAT', () => {
  assert.throws(() => parse(''), (e) => e.code === 'BAD_FORMAT');
  assert.throws(() => parse('\uFEFF'), (e) => e.code === 'BAD_FORMAT');
});

test('数据行超过 10000 条抛 TOO_MANY，恰好 10000 条通过', () => {
  const head = 'url,username,password\n';
  const line = 'https://a.example.com/,u,p\n';
  const atLimit = head + line.repeat(10000);
  const res = parse(atLimit);
  assert.equal(res.rows.length, 10000);
  assert.throws(
    () => parse(head + line.repeat(10001)),
    (e) => e.code === 'TOO_MANY' && e.message === '超过 10,000 条上限，请分批导入'
  );
});

test('七种分类：new / dup / same / fdup / bad（缺密码、网址无效）', () => {
  const existing = [
    { url: 'https://login.taobao.com/', username: 'u_same', password: 'pw-same' },
    { url: 'https://login.taobao.com/', username: 'u_dup', password: 'old-pw' }
  ];
  const csv = 'name,url,username,password\n' +
    'SameStore,https://login.taobao.com/,u_same,pw-same\n' +
    'DupStore,https://login.taobao.com/,u_dup,new-pw\n' +
    'NewStore,https://example.com/,u_new,pw-new\n' +
    'NoPw,https://example.com/,u_nopw,\n' +
    'BadUrl,ftp://example.com/,u_bad,pw\n' +
    '靠前,https://sub.a.com/,u_file,p1\n' +
    '靠后,https://other.a.com/,u_file,p2\n';
  const res = parse(csv, existing);

  assert.deepEqual(res.rows.map((r) => r.st), ['same', 'dup', 'new', 'bad', 'bad', 'fdup', 'new']);
  assert.deepEqual(res.rows.map((r) => r.on), [false, true, true, false, false, false, true]);

  assert.equal(res.rows[1].act, 'keep');
  assert.equal(res.rows[0].act, 'keep');

  // bad 两类：缺少密码（网址有效）与网址无效（非 http(s) 开头）；
  // 界面按「网址是否为空」显示「缺少密码 / 网址无效」。
  assert.ok(res.rows[3].url);
  assert.equal(/^https?:\/\//.test(res.rows[4].url), false);

  // 文件内重复取靠后一行：靠后行是 new，靠前行是 fdup。
  assert.equal(res.rows[5].k, 5);
  assert.equal(res.rows[5].title, '靠前');
  assert.equal(res.rows[6].k, 6);
  assert.equal(res.rows[6].title, '靠后');
});

test('文件内重复键使用 baseDomain + 用户名（同一主机用户名不同不重复）', () => {
  const csv = 'url,username,password\n' +
    'https://login.taobao.com/,alice,p1\n' +
    'https://www.taobao.com/,alice,p2\n' +
    'https://login.taobao.com/,bob,p3\n';
  const res = parse(csv);
  assert.deepEqual(res.rows.map((r) => r.st), ['fdup', 'new', 'new']);
});

test('与现有账号比对使用主机名 + 用户名（路径不同仍算同一账号）', () => {
  const existing = [{ url: 'https://example.com/login', username: 'u', password: 'p' }];
  const res = parse('url,username,password\nhttps://example.com/other,u,p\n', existing);
  assert.equal(res.rows[0].st, 'same');
});
