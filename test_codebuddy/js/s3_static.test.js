'use strict';
// S3-T05 静态检查：index.html 无内联脚本与 on* 事件属性、脚本引用顺序、所有 js node --check、
// 页面引用的每个本地 src/href 在 embed 中可访问（GET 200）。不发请求到任何外部地址。

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const h = require('./_s3_helpers.js');

const INDEX = path.join(h.WEB_DIR, 'index.html');
const EXPECTED_SCRIPTS = [
  'shared/crypto.js',
  'shared/psl.js',
  'shared/api.js',
  // 阶段 4a 接口第 1 节：shared/csv.js 位于 api.js 之后、vault.js 之前。
  'shared/csv.js',
  'js/vault.js',
  'test-assist.js',
  'js/ui.js',
  'js/app.js',
];

const readIndex = () => fs.readFileSync(INDEX, 'utf8');

function scriptTags(html) {
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    const body = m[2] || '';
    const srcMatch = /\bsrc\s*=\s*"([^"]+)"/i.exec(attrs) || /\bsrc\s*=\s*'([^']+)'/i.exec(attrs);
    out.push({ attrs, body, src: srcMatch ? srcMatch[1] : null });
  }
  return out;
}

function normalizeRef(ref) {
  return ref.replace(/^\.\//, '').replace(/^\//, '');
}

function walkJS(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkJS(p, acc);
    else if (e.name.endsWith('.js')) acc.push(p);
  }
  return acc;
}

test('S3-T05 index.html 无内联脚本、无 on* 事件属性', (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const html = readIndex();

  for (const tag of scriptTags(html)) {
    if (!tag.src) {
      assert.strictEqual(tag.body.trim(), '', `<script> 无 src 且含内联内容：${tag.body.slice(0, 80)}`);
    }
  }

  const inlineHandler = /\son[a-z]+\s*=\s*["'][^"']*["']/i;
  const hit = inlineHandler.exec(html);
  assert.strictEqual(hit, null, `index.html 含内联事件属性：${hit ? hit[0] : ''}`);
});

test('S3-T05 脚本引用顺序与接口第 1 节一致', (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const got = scriptTags(readIndex())
    .filter((s) => s.src)
    .map((s) => normalizeRef(s.src));
  assert.deepStrictEqual(got, EXPECTED_SCRIPTS, `脚本引用顺序不符，实际：${got.join(' → ')}`);
});

test('S3-T05 全部 js 通过 node --check', (t) => {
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

test('S3-T05 页面引用的本地资源全部 GET 200', { timeout: 120000 }, async (t) => {
  if (!fs.existsSync(INDEX)) {
    t.skip('app/web/index.html 尚未生成');
    return;
  }
  const html = readIndex();
  const refs = new Set();
  const re = /\b(?:src|href)\s*=\s*"([^"]+)"/gi;
  let m;
  while ((m = re.exec(html))) {
    const ref = m[1];
    if (/^(?:[a-z]+:|\/\/|#|data:)/i.test(ref)) continue; // 跳过外部、锚点、data URI
    refs.add(normalizeRef(ref.split('?')[0].split('#')[0]));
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
