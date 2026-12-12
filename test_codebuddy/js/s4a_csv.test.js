'use strict';
// 阶段 4a · S4a-T01：KDCsv.parse 黑盒单测。
// 只依据 doc/tasks/stage4a_interfaces.md 第 2 节与 stage4a.md 测试任务编写，
// 不读取 app/web/shared/csv.js、app/web/js/ 与 app/web/shared/api.js 的实现。
// 通过 require 调用被测模块；文件尚未生成时跳过（第 1 次运行与编码 Agent 并行）。

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const h = require('./_s3_helpers.js');

const CSV_FILE = path.join(h.WEB_DIR, 'shared', 'csv.js');
const PSL_FILE = path.join(h.WEB_DIR, 'shared', 'psl.js');

/**
 * 按 index.html 的加载顺序先加载 psl.js（若存在），再加载 csv.js，
 * 校验 UMD 导出（root.KDCsv / module.exports）。
 */
function loadCsv(t) {
  if (!fs.existsSync(CSV_FILE)) {
    t.skip('app/web/shared/csv.js 尚未生成，本用例未运行');
    return null;
  }
  // 逻辑模块允许用 KDPsl.baseDomain，先挂上全局 KDPsl
  if (fs.existsSync(PSL_FILE)) {
    delete require.cache[require.resolve(PSL_FILE)];
    require(PSL_FILE);
  }
  delete require.cache[require.resolve(CSV_FILE)];
  const api = require(CSV_FILE);
  assert.ok(api && typeof api === 'object', 'csv.js 未导出对象');
  assert.strictEqual(typeof api.parse, 'function', 'csv.js 未导出 parse 函数');
  assert.strictEqual(
    globalThis.KDCsv,
    api,
    'csv.js 未把导出对象挂到 globalThis.KDCsv（UMD 形态不符）',
  );
  return api;
}

/** 按 RFC 4180 转义单个单元格。 */
function esc(v) {
  const s = String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function buildCSV(header, rows, eol = '\n') {
  return [header.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join(eol);
}

/** 断言 parse 抛出指定 code 的错误，返回该错误。 */
function expectCsvError(fn, code, where) {
  let err = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, `${where}: 期望抛出 ${code}，实际成功返回`);
  assert.ok(err instanceof Error, `${where}: 抛出的不是 Error（${String(err)}）`);
  assert.strictEqual(err.code, code, `${where}: err.code=${String(err.code)}，期望 ${code}`);
  return err;
}

const HEADER = ['url', 'username', 'password', 'name'];

test('S4a-T01 基本解析：返回 fname、rows 及行记录字段', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;

  const text = buildCSV(HEADER, [
    ['https://a.example.com', 'alice', 'secret', '站点A'],
    ['https://b.example.com', 'bob', 'pw2', ''],
  ], '\r\n');
  const out = KDCsv.parse(text, 'edge 导出.csv', []);

  assert.deepStrictEqual(Object.keys(out).sort(), ['fname', 'rows'], '返回值应只含 fname / rows');
  assert.strictEqual(out.fname, 'edge 导出.csv', 'fname 应原样返回');
  assert.strictEqual(out.rows.length, 2, '数据行数应为 2');

  const r0 = out.rows[0];
  assert.strictEqual(r0.title, '站点A', 'title 应取 name 列');
  assert.strictEqual(r0.url, 'https://a.example.com', 'url 应为 CSV 原值');
  assert.strictEqual(r0.user, 'alice', 'user 应为 username 列');
  assert.strictEqual(r0.pw, 'secret', 'pw 应为 password 列');
  assert.strictEqual(r0.st, 'new', '无现账号时应为 new');
  assert.strictEqual(r0.on, true, 'new 行默认勾选');

  const r1 = out.rows[1];
  assert.strictEqual(r1.title, '', 'name 为空时 title 应为空字符串');
  assert.strictEqual(r1.st, 'new', '第二行应为 new');
});

test('S4a-T01 k 为数据行序号（0 起且连续，与 prototype 一致）', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const rows = [
    ['https://k1.example.com', 'u1', 'p1', ''],
    ['https://k2.example.com', 'u2', 'p2', ''],
    ['https://k3.example.com', 'u3', 'p3', ''],
  ];
  const out = KDCsv.parse(buildCSV(HEADER, rows), 'k.csv', []);
  // 接口原文「k 为行号（0 起，含表头偏移）」存在歧义；
  // prototype parseCSV 在 shift 表头后执行 rows.map((r,k)=>...)，首条数据 k=0，
  // 界面 data-k 仅作行关联，故按 prototype（界面标准）断言 0 起连续。
  assert.deepStrictEqual(out.rows.map((r) => r.k), [0, 1, 2], 'k 应从 0 开始连续递增');
});

test('S4a-T01 表头顺序可变，按列名取值；多余的列忽略', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'note,name,url,username,password,extra\n'
    + 'n1,站点,https://order.example.com,alice,secret,x\n';
  const out = KDCsv.parse(text, 'order.csv', []);
  assert.strictEqual(out.rows.length, 1);
  const r = out.rows[0];
  assert.strictEqual(r.title, '站点');
  assert.strictEqual(r.url, 'https://order.example.com');
  assert.strictEqual(r.user, 'alice');
  assert.strictEqual(r.pw, 'secret');
  assert.strictEqual(r.st, 'new');
});

test('S4a-T01 缺少 name 列可正常解析', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const out = KDCsv.parse('url,username,password\nhttps://n.example.com,u,p\n', 'noname.csv', []);
  assert.strictEqual(out.rows.length, 1);
  assert.ok(!out.rows[0].title, '缺 name 列时 title 应为空');
  assert.strictEqual(out.rows[0].st, 'new');
});

test('S4a-T01 表头大小写与首尾空格不敏感', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const out = KDCsv.parse(' URL , UserName , Password \nhttps://cs.example.com,u,p\n', 'cs.csv', []);
  assert.strictEqual(out.rows.length, 1);
  assert.strictEqual(out.rows[0].url, 'https://cs.example.com');
  assert.strictEqual(out.rows[0].user, 'u');
  assert.strictEqual(out.rows[0].pw, 'p');
});

test('S4a-T01 BOM：去 BOM 后解析正确（调用方已去 BOM）', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const raw = '\uFEFFurl,username,password\nhttps://bom.example.com,u,p\n';
  // 接口第 4.1 节：FileReader 结果先去除 \uFEFF 再调 parse
  const out = KDCsv.parse(raw.replace(/^\uFEFF/, ''), 'bom.csv', []);
  assert.strictEqual(out.rows.length, 1);
  assert.strictEqual(out.rows[0].url, 'https://bom.example.com', 'BOM 不应残留到首列');
  assert.strictEqual(out.rows[0].st, 'new');
});

test('S4a-T01 BOM：parse 收到原始 BOM 时应兼容或按约定拒绝', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const raw = '\uFEFFurl,username,password\nhttps://bom2.example.com,u,p\n';
  // 接口第 2 节：调用方已去 BOM，parse 内不处理 BOM 也允许；
  // 若处理了，则首列不得带 BOM；若未处理，按表头缺失抛 BAD_HEADER 属约定内行为。
  let out = null;
  try {
    out = KDCsv.parse(raw, 'bom2.csv', []);
  } catch (e) {
    assert.strictEqual(e.code, 'BAD_HEADER', `原始 BOM 未被处理时只允许抛 BAD_HEADER，实际 ${String(e.code)}`);
    return;
  }
  assert.strictEqual(out.rows.length, 1);
  assert.strictEqual(out.rows[0].url, 'https://bom2.example.com', '若兼容 BOM，首列不应残留 \\uFEFF');
});

test('S4a-T01 引号内逗号、成对双引号转义、引号内换行', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password,name\n'
    + 'https://q1.example.com,"user,one","p""w","标,题"\n'
    + 'https://q2.example.com,user2,"line1\nline2","多行\n标题"';
  const out = KDCsv.parse(text, 'quote.csv', []);
  assert.strictEqual(out.rows.length, 2, '引号内换行不应拆行');

  assert.strictEqual(out.rows[0].user, 'user,one', '引号内逗号应保留');
  assert.strictEqual(out.rows[0].pw, 'p"w', '"" 应转义为一个 "');
  assert.strictEqual(out.rows[0].title, '标,题', 'title 中的逗号应保留');

  assert.strictEqual(out.rows[1].pw, 'line1\nline2', '引号内换行应保留');
  assert.strictEqual(out.rows[1].title, '多行\n标题', '引号内多行应保留');
});

test('S4a-T01 引号字段内 CRLF 原样保留且不拆行', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password,name\r\n'
    + 'https://crlf.example.com,u,"a\r\nb","t\r\nx"\r\n'
    + 'https://crlf2.example.com,u2,p2,n2\r\n';
  const out = KDCsv.parse(text, 'crlf-quote.csv', []);
  assert.strictEqual(out.rows.length, 2, '引号内 CRLF 不应拆行');
  assert.strictEqual(out.rows[0].pw, 'a\r\nb', '引号内 CRLF 应原样保留');
  assert.strictEqual(out.rows[0].title, 't\r\nx', '引号内 CRLF 标题应原样保留');
  assert.strictEqual(out.rows[1].pw, 'p2', '后续行应正常解析');
});

test('S4a-T01 行分隔支持 \\r\\n、\\n、\\r 与末行无换行', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;

  const crlf = KDCsv.parse('url,username,password\r\nhttps://a.example.com,u1,p1\r\nhttps://b.example.com,u2,p2', 'crlf.csv', []);
  assert.deepStrictEqual(crlf.rows.map((r) => r.pw), ['p1', 'p2'], '\\r\\n 且末行无换行应解析为 2 行');

  const cr = KDCsv.parse('url,username,password\rhttps://a.example.com,u1,p1\rhttps://b.example.com,u2,p2', 'cr.csv', []);
  assert.deepStrictEqual(cr.rows.map((r) => r.pw), ['p1', 'p2'], '仅 \\r 分隔应解析为 2 行');

  const mixed = KDCsv.parse('url,username,password\r\nhttps://a.example.com,u1,p1\nhttps://b.example.com,u2,p2\r', 'mix.csv', []);
  assert.deepStrictEqual(mixed.rows.map((r) => r.pw), ['p1', 'p2'], '混合换行应解析为 2 行');
});

test('S4a-T01 全空行（含只有逗号的行）被丢弃', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password\n'
    + '\n'
    + 'https://a.example.com,u1,p1\n'
    + ',\n'
    + 'https://b.example.com,u2,p2\n'
    + '\n';
  const out = KDCsv.parse(text, 'blank.csv', []);
  assert.deepStrictEqual(out.rows.map((r) => r.url), ['https://a.example.com', 'https://b.example.com'], '空行不应计入数据行');
});

test('S4a-T01 空字段：空用户名不算 bad，空密码算 bad', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password\n'
    + 'https://nouser.example.com,,p\n'
    + 'https://nopw.example.com,u,\n';
  const out = KDCsv.parse(text, 'empty.csv', []);
  assert.strictEqual(out.rows[0].user, '');
  assert.strictEqual(out.rows[0].st, 'new', '用户名为空但网址与密码有效时应为 new');
  assert.strictEqual(out.rows[1].pw, '');
  assert.strictEqual(out.rows[1].st, 'bad', '密码为空应为 bad');
  assert.strictEqual(out.rows[1].on, false, 'bad 行不应默认勾选');
});

test('S4a-T01 缺 url / username / password 表头抛 BAD_HEADER 且 message 含当前表头', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const cases = [
    { header: 'username,password,name', missing: 'url' },
    { header: 'url,password,name', missing: 'username' },
    { header: 'url,username,name', missing: 'password' },
    { header: '网址,账号,备注', missing: '全部' },
  ];
  for (const c of cases) {
    const where = `缺 ${c.missing} 列（表头：${c.header}）`;
    const err = expectCsvError(
      () => KDCsv.parse(`${c.header}\nhttps://x.example.com,u,p\n`, 'bad-header.csv', []),
      'BAD_HEADER',
      where,
    );
    // prototype 用 hd.join(', ') 连接当前表头；接口要求「含当前表头原文（逗号连接）」，
    // 故允许逗号后带空格，但仍须按原顺序包含全部列名。
    const normalized = String(err.message).replace(/,\s+/g, ',');
    assert.ok(
      normalized.includes(c.header),
      `${where}: message 应含当前表头 "${c.header}"（逗号连接，允许逗号后空格），实际 "${err.message}"`,
    );
  }
});

test('S4a-T01 数据行超过 10000 抛 TOO_MANY，恰好 10000 条通过', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;

  const make = (n) => {
    const lines = ['url,username,password'];
    for (let i = 0; i < n; i += 1) lines.push(`https://too.example.com,user${i},pw${i}`);
    return lines.join('\n');
  };

  const ok = KDCsv.parse(make(10000), 'max.csv', []);
  assert.strictEqual(ok.rows.length, 10000, '10000 条为上限内，应全部解析');

  const err = expectCsvError(
    () => KDCsv.parse(make(10001), 'over.csv', []),
    'TOO_MANY',
    '10001 条数据行',
  );
  assert.ok(
    typeof err.message === 'string' && /10,000/.test(err.message),
    `TOO_MANY 的 message 应含「10,000」，实际 "${err.message}"`,
  );
  assert.ok(
    err.message.includes('超过 10,000 条上限，请分批导入'),
    `TOO_MANY 的 message 应为界面文案「超过 10,000 条上限，请分批导入」，实际 "${err.message}"`,
  );
});

test('S4a-T01 只有表头、没有数据行时返回空 rows 且不抛错', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const out = KDCsv.parse('url,username,password\r\n', 'header-only.csv', []);
  assert.deepStrictEqual(out.rows, [], '只有表头时 rows 应为空数组');
  assert.strictEqual(out.fname, 'header-only.csv');
});

test('S4a-T01 分类：new / same / dup / fdup / bad 及默认勾选', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;

  const existing = [
    { url: 'https://mail.example.com/login', username: 'alice', password: 'old' },
    { url: 'http://shop.example.org/home', username: 'bob', password: 'same1' },
    { url: 'https://dup.example.net/old', username: 'carol', password: 'c-old' },
    { url: 'https://dup2.example.net/old', username: 'dave', password: 'd-old' },
  ];
  const rows = [
    // 0 主机名+用户名相同、密码相同 → same（路径不同不影响）
    ['https://mail.example.com/inbox', 'alice', 'old', ''],
    // 1 主机名+用户名相同、密码不同 → dup，act=keep
    ['https://dup.example.net/new', 'carol', 'c-new', ''],
    // 2 与 http 的现有记录 host 相同、密码相同 → same（scheme 不同不影响）
    ['https://shop.example.org/x', 'bob', 'same1', ''],
    // 3 与现有记录密码不同 → dup
    ['https://dup2.example.net/new', 'dave', 'd-new', ''],
    // 4 全新账号 → new
    ['https://new.example.net', 'erin', 'p4', ''],
    // 5、6 文件内重复：保留靠后的 6（含其密码/名称），5 标 fdup
    ['https://x.example.com', 'frank', 'p5', '旧行'],
    ['https://x.example.com', 'frank', 'p6', '保留行'],
    // 7 同主机不同用户名 → 不重复，new
    ['https://x.example.com', 'grace', 'p7', ''],
    // 8 缺密码 → bad
    ['https://bad.example.com', 'heidi', '', ''],
    // 9 网址不以 http(s):// 开头 → bad
    ['www.invalid.example.com', 'ivan', 'p9', ''],
    // 10 非 http(s) 协议 → bad
    ['ftp://bad.example.com', 'judy', 'p10', ''],
    // 11 用户名为空、网址密码有效 → new
    ['https://ok.example.com', '', 'p11', ''],
  ];

  const out = KDCsv.parse(buildCSV(HEADER, rows), 'classify.csv', existing);
  assert.strictEqual(out.rows.length, rows.length);

  const st = out.rows.map((r) => r.st);
  assert.deepStrictEqual(
    st,
    ['same', 'dup', 'same', 'dup', 'new', 'fdup', 'new', 'new', 'bad', 'bad', 'bad', 'new'],
    '行分类结果不符',
  );

  // 默认勾选：new / dup 为 true，same / fdup / bad 为 false
  assert.deepStrictEqual(
    out.rows.map((r) => r.on),
    [false, true, false, true, true, false, true, true, false, false, false, true],
    '默认勾选不符',
  );

  // dup 默认 act='keep'；密码取 CSV 中的新密码
  assert.strictEqual(out.rows[1].act, 'keep', 'dup 行默认 act 应为 keep');
  assert.strictEqual(out.rows[1].pw, 'c-new', 'dup 行应保留 CSV 中的密码值');
  assert.strictEqual(out.rows[3].act, 'keep', 'dup 行默认 act 应为 keep');

  // fdup 只保留文件中靠后一行：靠前保留自身记录但不导入，靠后行参与后续比对（无现账号 → new）
  assert.strictEqual(out.rows[5].st, 'fdup');
  assert.strictEqual(out.rows[6].st, 'new');
  assert.strictEqual(out.rows[5].pw, 'p5', 'fdup 行仍保留原始密码值');
  assert.strictEqual(out.rows[5].title, '旧行', 'fdup 行仍保留原始名称');
  assert.strictEqual(out.rows[6].pw, 'p6', '应保留文件中靠后一行的密码');
  assert.strictEqual(out.rows[6].title, '保留行', '应保留文件中靠后一行的名称');
});

test('S4a-T01 文件内重复键忽略 scheme 与路径（同主机 + 同用户名）', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const csv = 'url,username,password\n'
    + 'https://samehost.example.com/a,u,p1\n'
    + 'http://samehost.example.com/b,u,p2\n';
  const out = KDCsv.parse(csv, 'scheme.csv', []);
  assert.deepStrictEqual(out.rows.map((r) => r.st), ['fdup', 'new'], '同主机同用户不同 scheme/路径应视为文件内重复');
  assert.strictEqual(out.rows[1].pw, 'p2', '应保留靠后一行的密码');
});

test('S4a-T01 文件内重复与现有账号重叠时：靠前行 fdup，靠后行再比现有账号', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const existing = [{ url: 'https://d.example.com', username: 'u', password: 'pw2' }];
  const text = 'url,username,password\n'
    + 'https://d.example.com,u,pw1\n'
    + 'https://d.example.com,u,pw2\n';
  const out = KDCsv.parse(text, 'overlap.csv', existing);
  assert.strictEqual(out.rows.length, 2);
  assert.strictEqual(out.rows[0].st, 'fdup', '文件内靠前的重复行应为 fdup');
  assert.strictEqual(out.rows[1].st, 'same', '保留的靠后行应与现有账号比对为 same');
});

test('S4a-T01 主机名相同、用户名不同不算文件内重复', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password\n'
    + 'https://multi.example.com,u1,p1\n'
    + 'https://multi.example.com,u2,p2\n';
  const out = KDCsv.parse(text, 'multi.csv', []);
  assert.deepStrictEqual(out.rows.map((r) => r.st), ['new', 'new']);
});

test('S4a-T01 域名不同、用户名相同不算重复', (t) => {
  const KDCsv = loadCsv(t);
  if (!KDCsv) return;
  const text = 'url,username,password\n'
    + 'https://one.example.com,u,p1\n'
    + 'https://two.example.org,u,p2\n';
  const out = KDCsv.parse(text, 'domains.csv', []);
  assert.deepStrictEqual(out.rows.map((r) => r.st), ['new', 'new']);
});
