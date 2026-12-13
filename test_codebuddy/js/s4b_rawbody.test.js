'use strict';
// 阶段 4b · S4b-T02 补充：api.js 的 rawBody 选项（stage4b_interfaces.md 第 0.1 节）。
// 全部用假 fetch，不碰真实网络；只经 KDApi.create/call 的公开行为断言，不读实现。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_s3_helpers.js');

const DEVICE = 'testdevice0123456789ab';

function resp204() {
  return {
    ok: true,
    status: 204,
    headers: new Headers({}),
    async text() { return ''; },
    async json() { throw new Error('204 不应解析 JSON'); },
    async arrayBuffer() { return new ArrayBuffer(0); },
  };
}

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url: String(url), init: init || {} });
    return handler(String(url), init || {});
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

/** 把请求体统一成字节数组，便于比较 Uint8Array / ArrayBuffer 两种实现形态。 */
function bodyBytes(body) {
  if (body instanceof ArrayBuffer) return Array.from(new Uint8Array(body));
  if (ArrayBuffer.isView(body)) return Array.from(new Uint8Array(body.buffer, body.byteOffset, body.byteLength));
  return null;
}

function makeClient(KDApi, fetchFn, token = 'tok-raw') {
  return KDApi.create({
    baseURL: 'https://kd.test:10086',
    deviceId: DEVICE,
    fetch: fetchFn,
    getToken: () => token,
    setToken: () => {},
    onUnauthorized: () => {},
  });
}

test('S4b-T02 rawBody：Uint8Array 原样作为请求体，Content-Type 为 octet-stream', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const bytes = new Uint8Array([0, 1, 2, 3, 250, 251, 252, 255]);
  const fetchFn = fakeFetch(() => resp204());
  const client = makeClient(KDApi, fetchFn);

  await client.call('POST', '/restore/upload', null, { rawBody: bytes });

  const req = fetchFn.calls[0];
  assert.ok(req, '未发出请求');
  assert.deepStrictEqual(bodyBytes(req.init.body), Array.from(bytes), '请求体应与传入字节逐字节一致');
  assert.strictEqual(typeof req.init.body, 'object', 'rawBody 不得被 JSON.stringify 成字符串');
  assert.match(
    String(headerOf(req.init, 'Content-Type') || ''),
    /^application\/octet-stream/,
    `Content-Type 应为 application/octet-stream，实际 ${headerOf(req.init, 'Content-Type')}`
  );
  assert.strictEqual(headerOf(req.init, 'Authorization'), 'Bearer tok-raw', 'rawBody 不应影响 Authorization');
  assert.strictEqual((req.init.method || 'GET').toUpperCase(), 'POST', 'method 应透传');
});

test('S4b-T02 rawBody：ArrayBuffer 原样作为请求体', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const bytes = new Uint8Array([9, 8, 7, 6]);
  const buf = bytes.buffer.slice(0);
  const fetchFn = fakeFetch(() => resp204());
  const client = makeClient(KDApi, fetchFn);

  await client.call('POST', '/restore/upload', undefined, { rawBody: buf });

  const req = fetchFn.calls[0];
  assert.deepStrictEqual(bodyBytes(req.init.body), [9, 8, 7, 6], 'ArrayBuffer 请求体应原样发送');
  assert.match(String(headerOf(req.init, 'Content-Type') || ''), /^application\/octet-stream/);
});

test('S4b-T02 rawBody 与 JSON body 同时给出时以 rawBody 为准', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const bytes = new Uint8Array([42, 43]);
  const fetchFn = fakeFetch(() => resp204());
  const client = makeClient(KDApi, fetchFn);

  await client.call('POST', '/restore/upload', { a: 1 }, { rawBody: bytes });

  const req = fetchFn.calls[0];
  assert.deepStrictEqual(bodyBytes(req.init.body), [42, 43], '同时给出时应以 rawBody 为准');
  assert.match(String(headerOf(req.init, 'Content-Type') || ''), /^application\/octet-stream/);
});

test('S4b-T02 缺省 JSON 路径未受影响（不传 rawBody 仍为 JSON 字符串）', async (t) => {
  const KDApi = h.loadApi(t);
  if (!KDApi) return;

  const fetchFn = fakeFetch(() => resp204());
  const client = makeClient(KDApi, fetchFn);
  const body = { keep: 7, dir: 'a/b' };

  await client.call('PUT', '/settings/backup', body);

  const req = fetchFn.calls[0];
  assert.strictEqual(typeof req.init.body, 'string', '未传 rawBody 时 body 应为字符串');
  assert.deepStrictEqual(JSON.parse(req.init.body), body, '未传 rawBody 时应 JSON 序列化');
  assert.match(String(headerOf(req.init, 'Content-Type') || ''), /application\/json/);
});
