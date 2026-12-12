'use strict';
// 阶段 4a · S4a-T02：静态检查。
// 只依据 doc/tasks/stage4a_interfaces.md 第 1、3、4.4、5 节与 stage4a.md 测试任务编写。
// 不读取 app/web/js/ 与 app/web/shared/api.js 的实现（仅做文本级静态扫描与 node --check）。

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const h = require('./_s3_helpers.js');

const INDEX = path.join(h.WEB_DIR, 'index.html');
const CSS = path.join(h.WEB_DIR, 'app.css');
const APP_JS = path.join(h.WEB_DIR, 'js', 'app.js');

// 接口第 3 节要求新增的类（选择器需逐字存在）
const REQUIRED_SELECTORS = ['.drop', '.drop.over', '.prog', '.prog i', '.log', '.st.fdup', '.st.bad'];

function scriptTags(html) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const srcMatch = /\bsrc\s*=\s*"([^"]+)"/i.exec(attrs) || /\bsrc\s*=\s*'([^']+)'/i.exec(attrs);
    out.push({ attrs, body: m[2] || '', src: srcMatch ? srcMatch[1] : null });
  }
  return out;
}

const normalizeRef = (ref) => ref.replace(/^\.\//, '').replace(/^\//, '').split('?')[0].split('#')[0];

function walkJS(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJS(p, acc);
    else if (e.name.endsWith('.js')) acc.push(p);
  }
  return acc;
}

/** 极简 CSS 规则抽取：返回 [[selector, body], ...]，选择器列表按逗号拆开。 */
function parseCssRules(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const body = m[2].replace(/\s+/g, ' ').trim();
    for (const sel of m[1].split(',')) {
      const s = sel.replace(/\s+/g, ' ').trim();
      if (!s || s.startsWith('@')) continue;
      rules.push([s, body]);
    }
  }
  return rules;
}

test('S4a-T02 index.html 无内联 <script> 内容、无 on*= 事件属性', (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const html = fs.readFileSync(INDEX, 'utf8');

  for (const tag of scriptTags(html)) {
    if (!tag.src) {
      assert.strictEqual(tag.body.trim(), '', `<script> 无 src 却含内联内容：${tag.body.slice(0, 80)}`);
    }
  }

  const hit = /\son[a-z]+\s*=\s*["']/i.exec(html);
  assert.strictEqual(hit, null, `index.html 含内联事件属性：${hit ? hit[0] : ''}`);
});

test('S4a-T02 index.html 在 api.js 之后、vault.js 之前加载 shared/csv.js', (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const srcs = scriptTags(fs.readFileSync(INDEX, 'utf8'))
    .filter((s) => s.src)
    .map((s) => normalizeRef(s.src));

  assert.strictEqual(srcs.filter((s) => s === 'shared/csv.js').length, 1, 'index.html 应且只应引用一次 shared/csv.js');
  const iCsv = srcs.indexOf('shared/csv.js');
  const iApi = srcs.indexOf('shared/api.js');
  const iVault = srcs.indexOf('js/vault.js');
  assert.ok(iApi >= 0, '未找到 shared/api.js 引用');
  assert.ok(iVault >= 0, '未找到 js/vault.js 引用');
  assert.ok(iCsv > iApi, `csv.js 应在 api.js 之后（实际 csv=${iCsv}, api=${iApi}）`);
  assert.ok(iCsv < iVault, `csv.js 应在 vault.js 之前（实际 csv=${iCsv}, vault=${iVault}）`);
});

test('S4a-T02 动态生成的 HTML 字符串不含内联事件属性（app.js）', (t) => {
  if (!fs.existsSync(APP_JS)) {
    t.skip('app/web/js/app.js 尚未生成');
    return;
  }
  const text = fs.readFileSync(APP_JS, 'utf8');
  const re = /\son(?:click|change|input|submit|dragover|dragleave|dragenter|drop|focus|blur|keydown|keyup|load|error)\s*=\s*["'`]/gi;
  const hits = [];
  let m;
  while ((m = re.exec(text))) {
    hits.push(`${m[0]}（偏移 ${m.index}）`);
  }
  assert.deepStrictEqual(hits, [], `app.js 生成的 HTML 中疑似含内联事件属性：${hits.join('；')}`);
});

test('S4a-T02 全部 js 通过 node --check', (t) => {
  if (!fs.existsSync(h.WEB_DIR)) {
    t.skip('app/web 尚未生成');
    return;
  }
  const files = walkJS(h.WEB_DIR);
  assert.ok(files.length > 0, 'app/web 下未找到任何 js 文件');
  const failed = [];
  for (const f of files) {
    try {
      execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' });
    } catch (e) {
      failed.push(`${path.relative(h.WEB_DIR, f)}：${(e.stderr || e.stdout || '').toString().split('\n')[0]}`);
    }
  }
  assert.deepStrictEqual(failed, [], `以下文件未通过 node --check：\n${failed.join('\n')}`);
});

test('S4a-T02 app.css 含接口第 3 节全部新增类', (t) => {
  if (!fs.existsSync(CSS)) {
    t.skip('app/web/app.css 尚未生成');
    return;
  }
  const rules = parseCssRules(fs.readFileSync(CSS, 'utf8'));
  const selectors = new Map();
  for (const [sel, body] of rules) {
    if (!selectors.has(sel)) selectors.set(sel, body);
  }
  const missing = REQUIRED_SELECTORS.filter((s) => !selectors.has(s));
  assert.deepStrictEqual(missing, [], `app.css 缺少以下选择器：${missing.join('、')}`);
  const empty = REQUIRED_SELECTORS.filter((s) => !selectors.get(s));
  assert.deepStrictEqual(empty, [], `以下新增选择器的声明体为空：${empty.join('、')}`);
});

test('S4a-T02 shared/csv.js 为纯逻辑模块（不访问 DOM / localStorage）', (t) => {
  const csvFile = path.join(h.WEB_DIR, 'shared', 'csv.js');
  if (!fs.existsSync(csvFile)) {
    t.skip('app/web/shared/csv.js 尚未生成');
    return;
  }
  const text = fs.readFileSync(csvFile, 'utf8');
  // 去掉注释后再扫描，避免「不访问 document / localStorage」这类说明文字误报。
  const code = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
  // 接口第 1 节：逻辑模块不得访问 document / window.localStorage。
  // 允许出现 window.KDCsv 这类 UMD 挂载，因此仅拒绝 document 标识符与 localStorage 读取。
  const forbidden = [];
  if (/\bdocument\b/.test(code)) forbidden.push('document');
  if (/\blocalStorage\b/.test(code)) forbidden.push('localStorage');
  assert.deepStrictEqual(forbidden, [], `shared/csv.js 不应访问：${forbidden.join('、')}`);
});

test('S4a-T02 app.css 未改动既有类定义（与基线 HEAD 逐条比对）', (t) => {
  if (!fs.existsSync(CSS)) {
    t.skip('app/web/app.css 尚未生成');
    return;
  }
  let baseline;
  try {
    baseline = execFileSync('git', ['show', 'HEAD:app/web/app.css'], {
      cwd: h.PROJECT,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    t.skip(`无法读取基线 HEAD:app/web/app.css（${(e.stderr || '').toString().trim()}）`);
    return;
  }

  const current = parseCssRules(fs.readFileSync(CSS, 'utf8'));
  const currentSet = new Set(current.map(([s, b]) => `${s}\u0000${b}`));
  const changed = [];
  for (const [sel, body] of parseCssRules(baseline)) {
    // 同一选择器可能多次出现（如 :root 在 @media 内），只要存在一条完全一致的即可
    if (!currentSet.has(`${sel}\u0000${body}`)) changed.push(sel);
  }
  assert.deepStrictEqual(changed, [], `以下既有选择器的定义被改动或删除：${changed.join('、')}`);
});

test('S4a-T02 index.html 引用的本地资源在 embed 中全部 GET 200', { timeout: 300000 }, async (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const html = fs.readFileSync(INDEX, 'utf8');
  const refs = new Set();
  const re = /\b(?:src|href)\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[1];
    if (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref)) continue;
    refs.add(normalizeRef(ref));
  }
  assert.ok(refs.size > 0, 'index.html 未引用任何本地资源');

  const srv = await h.startServer(t);
  const missing = [];
  for (const ref of refs) {
    const resp = await fetch(`${srv.base}/${ref}`, { signal: AbortSignal.timeout(5000) });
    if (resp.status !== 200) missing.push(`${ref} → ${resp.status}`);
    await resp.arrayBuffer();
  }
  assert.deepStrictEqual(missing, [], `以下引用未返回 200：\n${missing.join('\n')}`);
});
