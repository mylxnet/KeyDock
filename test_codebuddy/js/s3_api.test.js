'use strict';
// S3-T03 KDApi（stage3_interfaces.md 第 2 节）逐条验证，全部用假 fetch，不碰真实网络。
// 覆盖：请求头 / 2xx 解析 / 204 / raw / 错误映射 / NETWORK / 超时 / 静默续签只触发一次。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_s3_helpers.js');

const DEVICE = 'testdevice0123456789ab'; // 22 位

// ---------- 假 fetch 与响应 ----------

function jsonResp(body, status = 200, headers = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers(headers),
    async text() { return text; },
    async json() { return JSON.parse(text); },
    async arrayBuffer() { return new TextEncoder().encode(text).buffer; },
  };
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init: init || {} });
    return handler(String(url), init || {}, calls.length);
  };
  fn.calls = calls;
  return fn;
}

function headerOf(init, name) {
  const hd = init.headers;
  if (!hd) return undefined;
  if (typeof hd.get === 'function') return hd.get(name) || undefined;
  const hit = Object.keys(hd).find((k) => k.toLowerCase() === name.toLowerCase());
  return hit ? hd[hit] : undefined;
}

function makeClient(KDApi, fetchFn, token = null) {
  const state = { token, unauthorized: 0 };
  const client = KDApi.create({
    baseURL: 'https://kd.test:10086',
    deviceId: DEVICE,
    fetch: fetchFn,
    getToken: () => state.token,
    setToken: (v) => { state.token = v; },
    onUnauthorized: () => { state.unauthorized += 1; },
  });
  return { client, state };
}

/** 取最后一次请求的路径（去掉 host），用于断言 /api/v1 前缀而不绑定具体实现。 */
function pathOf(url) {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

// ---------- 用例 ----------

test('S3-T03 请求头：X-KD-Device、Content-Type、Authorization', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp({ inited: true }));
  const { client } = makeClient(KDApi, fetchFn, 'tok-abc');

  const out = await client.call('GET', '/status');
  assert.deepStrictEqual(out, { inited: true }, '2xx 应返回解析后的 JSON');

  const req = fetchFn.calls[0];
  assert.ok(req, '未发出请求');
  assert.strictEqual(headerOf(req.init, 'X-KD-Device'), DEVICE, '缺少或错误的 X-KD-Device');
  assert.match(String(headerOf(req.init, 'Content-Type') || ''), /application\/json/, 'Content-Type 应为 application/json');
  assert.strictEqual(headerOf(req.init, 'Authorization'), 'Bearer tok-abc', 'Authorization 应为 Bearer <token>');
  assert.ok(pathOf(req.url).endsWith('/status'), `路径应含 /status，实际 ${req.url}`);
  assert.ok(pathOf(req.url).includes('/api/v1'), `路径应含 /api/v1 前缀，实际 ${req.url}`);
});

test('S3-T03 auth=false 时不带 Authorization；无令牌时也不带', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp({ ok: 1 }));
  const { client } = makeClient(KDApi, fetchFn, 'tok-abc');
  await client.call('GET', '/status', undefined, { auth: false });
  assert.strictEqual(headerOf(fetchFn.calls[0].init, 'Authorization'), undefined, 'auth=false 不应带 Authorization');

  const fetchFn2 = fakeFetch(() => jsonResp({ ok: 1 }));
  const { client: client2 } = makeClient(KDApi, fetchFn2, null);
  await client2.call('GET', '/status');
  assert.strictEqual(headerOf(fetchFn2.calls[0].init, 'Authorization'), undefined, '无令牌不应带 Authorization');
});

test('S3-T03 204 返回 null', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp('', 204));
  const { client } = makeClient(KDApi, fetchFn, 'tok');
  const out = await client.call('POST', '/logout');
  assert.strictEqual(out, null, '204 应返回 null');
});

test('S3-T03 POST 请求体按 JSON 序列化、method 透传', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp({ ok: true }, 201));
  const { client } = makeClient(KDApi, fetchFn);
  const body = { a: 1, b: '中文', nested: { x: [1, 2] } };
  const out = await client.call('POST', '/init', body);
  assert.deepStrictEqual(out, { ok: true }, '2xx 应返回解析后的 JSON');

  const req = fetchFn.calls[0];
  assert.ok(req, '未发出请求');
  assert.strictEqual((req.init.method || 'GET').toUpperCase(), 'POST', 'method 应透传为 POST');
  assert.strictEqual(typeof req.init.body, 'string', `body 应为 JSON 字符串，实际 ${typeof req.init.body}`);
  assert.deepStrictEqual(JSON.parse(req.init.body), body, 'body 应序列化为传入对象');
  assert.match(String(headerOf(req.init, 'Content-Type') || ''), /application\/json/, 'Content-Type 应为 application/json');
});

test('S3-T03 raw=true 返回 ArrayBuffer', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp('raw-bytes'));
  const { client } = makeClient(KDApi, fetchFn, 'tok');
  const out = await client.call('GET', '/backups/x/download', undefined, { raw: true });
  assert.ok(out instanceof ArrayBuffer, `raw=true 应返回 ArrayBuffer，实际 ${Object.prototype.toString.call(out)}`);
  assert.strictEqual(Buffer.from(out).toString(), 'raw-bytes');
});

test('S3-T03 非 2xx 抛 KDApiError：status/code/message/retryAfter', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp({ error: { code: 'AUTH_FAILED', message: '主密码错误' } }, 401));
  const { client } = makeClient(KDApi, fetchFn, 'tok');
  const err = await h.expectFail(client.call('GET', '/sync'), ['AUTH_FAILED'], '401');
  assert.strictEqual(err.name, 'KDApiError', `err.name 应为 KDApiError，实际 ${err.name}`);
  assert.strictEqual(err.status, 401);
  assert.strictEqual(err.code, 'AUTH_FAILED');
  assert.strictEqual(err.message, '主密码错误');

  const lockedFetch = fakeFetch(() =>
    jsonResp({ error: { code: 'LOCKED', message: '尝试过多', retryAfter: 42 } }, 429));
  const { client: client2 } = makeClient(KDApi, lockedFetch, 'tok');
  const err2 = await h.expectFail(client2.call('POST', '/login', {}), ['LOCKED'], '429');
  assert.strictEqual(err2.status, 429);
  assert.strictEqual(err2.retryAfter, 42, `retryAfter 应为 42 秒，实际 ${err2.retryAfter}`);
});

test('S3-T03 网络失败 → status=0、code=NETWORK', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => { throw new TypeError('fetch failed'); });
  const { client } = makeClient(KDApi, fetchFn, 'tok');
  const err = await h.expectFail(client.call('GET', '/status'), ['NETWORK'], '网络失败');
  assert.strictEqual(err.name, 'KDApiError');
  assert.strictEqual(err.status, 0);
});

test('S3-T03 超时 → status=0、code=NETWORK', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch((url, init) => new Promise((_resolve, reject) => {
    const sig = init && init.signal;
    if (sig) {
      sig.addEventListener('abort', () => {
        const e = new Error('aborted');
        e.name = 'AbortError';
        reject(e);
      });
    }
  }));
  const { client } = makeClient(KDApi, fetchFn, 'tok');
  const err = await h.expectFail(client.call('GET', '/status', undefined, { timeout: 30 }), ['NETWORK'], '超时');
  assert.strictEqual(err.status, 0);
}, { timeout: 10000 });

test('S3-T03 已登录收到 401 时触发 onUnauthorized', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => jsonResp({ error: { code: 'UNAUTHORIZED', message: '登录已失效' } }, 401));
  const { client, state } = makeClient(KDApi, fetchFn, 'tok');
  await h.expectFail(client.call('GET', '/sync'), ['UNAUTHORIZED'], '401');
  assert.strictEqual(state.unauthorized, 1, '已登录状态下 401 应回调 onUnauthorized 一次');
});

test('S3-T03 静默续签：至多一次且新令牌被写入', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  // 第一次业务请求成功；若实现触发续签，则紧接着 POST /token/refresh，返回新令牌。
  const fetchFn = fakeFetch((url, init) => {
    const p = pathOf(url);
    if (p.includes('/token/refresh')) {
      return jsonResp({ token: 'tok-new', expiresAt: Date.now() + 7 * 86400000 });
    }
    return jsonResp({ ok: true });
  });
  const { client, state } = makeClient(KDApi, fetchFn, 'tok-old');

  const r1 = await client.call('GET', '/status');
  assert.deepStrictEqual(r1, { ok: true }, '业务请求结果不应被续签影响');
  // 两次并发成功请求，续签不得重复触发。
  await Promise.all([client.call('GET', '/sync'), client.call('GET', '/groups')]);

  const refreshCalls = fetchFn.calls.filter((c) => pathOf(c.url).includes('/token/refresh'));
  t.diagnostic(`续签调用次数 = ${refreshCalls.length}（接口未规定 KDApi 如何得知令牌剩余有效期）`);
  assert.ok(refreshCalls.length <= 1, `同一时刻续签只应触发一次，实际 ${refreshCalls.length} 次`);
  if (refreshCalls.length === 1) {
    assert.strictEqual(refreshCalls[0].init.method || 'GET', 'POST', '续签应使用 POST');
    assert.strictEqual(state.token, 'tok-new', '续签后应 setToken 为新令牌');
    const after = fetchFn.calls[fetchFn.calls.length - 1];
    assert.strictEqual(headerOf(after.init, 'Authorization'), 'Bearer tok-new', '续签后的请求应使用新令牌');
  }
});
