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

test('同一主机的不同端口不算文件内重复', () => {
  const csv = 'url,username,password\n' +
    'http://192.168.31.19:20000/,admin,p1\n' +
    'http://192.168.31.19:5000/,admin,p2\n' +
    'http://192.168.31.19/,admin,p3\n';
  const res = parse(csv);
  assert.deepEqual(res.rows.map((r) => r.st), ['new', 'new', 'new']);
});

test('与现有账号比对区分端口，默认端口归一', () => {
  const existing = [
    { url: 'http://192.168.31.19:20000/', username: 'admin', password: 'p1' },
    { url: 'https://example.com/', username: 'u', password: 'p' }
  ];
  const csv = 'url,username,password\n' +
    'http://192.168.31.19:5000/,admin,p1\n' +
    'http://192.168.31.19:20000/,admin,p1\n' +
    'https://example.com:443/login,u,p\n';
  const res = parse(csv, existing);
  // :5000 与 :20000 是不同站点；https 的 :443 与不写端口视为同一站点。
  assert.deepEqual(res.rows.map((r) => r.st), ['new', 'same', 'same']);
});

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

// ---------- 各密码管理器导出格式 ----------

test('Bitwarden CSV：登录项导入、非登录项跳过、多值 login_uri 取第一个', () => {
  const csv = 'folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n' +
    '工作,1,1,GitHub,一些备注,,0,"https://github.com/login,https://gist.github.com/login",me,pw1,otpauth://totp/x\n' +
    '工作,0,2,我的笔记,笔记内容,,0,,,,\n' +
    '工作,0,3,招行卡,卡备注,,0,,,,\n';
  const res = parse(csv);
  assert.equal(res.rows.length, 3);
  const r = res.rows[0];
  assert.equal(r.title, 'GitHub');
  assert.equal(r.url, 'https://github.com/login');
  assert.equal(r.user, 'me');
  assert.equal(r.pw, 'pw1');
  assert.equal(r.st, 'new');
  assert.equal(r.on, true);
  // 安全笔记与信用卡没有账号密码，标为非登录项而不是「无法导入」。
  assert.equal(res.rows[1].st, 'skip');
  assert.equal(res.rows[2].st, 'skip');
  assert.equal(res.rows[1].on, false);
  assert.deepEqual(res.dropped, { note: 3, totp: 1, folder: 3 });
});

test('KeePassXC CSV：标题取 Title 列，备注 / TOTP / 分组计入忽略统计', () => {
  const csv = 'Group,Title,Username,Password,URL,Notes,TOTP,Icon,Last Modified,Created\n' +
    '工作/内部,GitLab,dev@example.com,pw-git,https://gitlab.example.com/users/sign_in,备注内容,otpauth://totp/g,0,2026-01-01T00:00:00Z,2025-01-01T00:00:00Z\n';
  const res = parse(csv);
  const r = res.rows[0];
  assert.equal(r.title, 'GitLab');
  assert.equal(r.url, 'https://gitlab.example.com/users/sign_in');
  assert.equal(r.user, 'dev@example.com');
  assert.equal(r.pw, 'pw-git');
  assert.equal(r.st, 'new');
  assert.deepEqual(res.dropped, { note: 1, totp: 1, folder: 1 });
});

test('1Password / Apple 密码 CSV：Title 与 Url 大小写不敏感', () => {
  const oneP = parse('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\n' +
    '银行,https://bank.example.com/,me,pw-bank,otpauth://totp/b,0,0,,备注\n');
  assert.equal(oneP.rows[0].title, '银行');
  assert.equal(oneP.rows[0].url, 'https://bank.example.com/');
  assert.equal(oneP.rows[0].st, 'new');
  assert.deepEqual(oneP.dropped, { note: 1, totp: 1, folder: 0 });

  const apple = parse('Title,URL,Username,Password,Notes,OTPAuth\n' +
    '商店,https://shop.example.com/,me@example.com,pw-shop,备注,\n');
  assert.equal(apple.rows[0].title, '商店');
  assert.equal(apple.rows[0].st, 'new');
});

test('LastPass CSV：name 作标题，extra / totp / grouping 计入忽略统计', () => {
  const csv = 'url,username,password,totp,extra,name,grouping,fav\n' +
    'https://mail.example.com/,me@example.com,pw-mail,otpauth://totp/m,备注,邮箱,个人,0\n';
  const res = parse(csv);
  const r = res.rows[0];
  assert.equal(r.title, '邮箱');
  assert.equal(r.url, 'https://mail.example.com/');
  assert.equal(r.st, 'new');
  assert.deepEqual(res.dropped, { note: 1, totp: 1, folder: 1 });
});

test('Dashlane CSV：title 列作标题，note / otpSecret 计入忽略统计', () => {
  const csv = 'username,username2,username3,title,password,note,url,category,otpSecret\n' +
    'me@example.com,,,银行,pw-bank,备注,https://bank.example.com/,bank,\n';
  const res = parse(csv);
  const r = res.rows[0];
  assert.equal(r.title, '银行');
  assert.equal(r.user, 'me@example.com');
  assert.equal(r.url, 'https://bank.example.com/');
  assert.equal(res.dropped.note, 1);
  assert.equal(res.dropped.totp, 0);
});

test('RoboForm CSV：Login 列作用户名，Folder 计入忽略统计', () => {
  const csv = 'Url,Name,Login,Password,Note,Folder\n' +
    'https://shop.example.com/,商店,me@example.com,pw-shop,备注,购物\n';
  const res = parse(csv);
  const r = res.rows[0];
  assert.equal(r.title, '商店');
  assert.equal(r.user, 'me@example.com');
  assert.equal(r.pw, 'pw-shop');
  assert.equal(res.dropped.note, 1);
  assert.equal(res.dropped.folder, 1);
});

test('别名优先级：name 优先于 title，url 优先于 login_uri', () => {
  const csv = 'name,title,url,login_uri,username,login_username,password,login_password\n' +
    '甲,乙,https://a.example.com/,https://b.example.com/,u1,u2,p1,p2\n';
  const r = parse(csv).rows[0];
  assert.equal(r.title, '甲');
  assert.equal(r.url, 'https://a.example.com/');
  assert.equal(r.user, 'u1');
  assert.equal(r.pw, 'p1');
});

test('type 列不是数字时按登录项处理，不误判为跳过', () => {
  const csv = 'type,name,url,username,password\nlogin,站点,https://c.example.com/,u,p\n';
  const r = parse(csv).rows[0];
  assert.equal(r.st, 'new');
  assert.equal(r.title, '站点');
});

test('没有备注 / TOTP / 分组列时忽略统计全为 0', () => {
  const res = parse('name,url,username,password\n站点,https://a.example.com/,u,p\n');
  assert.deepEqual(res.dropped, { note: 0, totp: 0, folder: 0 });
});

test('源文件已损坏：替换字符 U+FFFD 标为 broken 且默认不导入', () => {
  const csv = 'name,url,username,password\n' +
    '站点A,https://a.example.com/,\uFFFD\uFFFD\uFFFD\uFFFD,p1\n' +
    '\uFFFD\uFFFD,https://b.example.com/,u2,p2\n' +
    '站点C,https://c.example.com/,u3,p\uFFFD\n' +
    '站点D,https://d.example.com/,u4,p4\n';
  const res = parse(csv);
  assert.deepEqual(res.rows.map((r) => r.st), ['broken', 'broken', 'broken', 'new']);
  assert.equal(res.rows[0].on, false);
  assert.equal(res.rows[3].on, true);
});

test('源文件已损坏：科学计数法用户名标为 broken，正常长数字不误判', () => {
  const csv = 'name,url,username,password\n' +
    'A,https://a.example.com/,6.23E+12,p1\n' +
    'B,https://b.example.com/,6.23e11,p2\n' +
    'C,https://c.example.com/,6230000000000,p3\n' +
    'D,https://d.example.com/,user_623,p4\n';
  const res = parse(csv);
  assert.deepEqual(res.rows.map((r) => r.st), ['broken', 'broken', 'new', 'new']);
  assert.equal(res.rows[2].on, true);
});

test('broken 行不参与文件内重复判定', () => {
  const csv = 'url,username,password\n' +
    'https://login.taobao.com/,alice,p1\n' +
    'https://www.taobao.com/,6.23E+12,p2\n';
  const res = parse(csv);
  // 靠后的 broken 行不进入去重集合，靠前的正常行应判为 new 而不是 fdup。
  assert.deepEqual(res.rows.map((r) => r.st), ['new', 'broken']);
});
