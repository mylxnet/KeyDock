'use strict';

// C3-2：KDApi 假 fetch 单测（接口 stage3_interfaces.md 第 2 节）。
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const KDApi = require(path.join(__dirname, '..', 'app', 'web', 'shared', 'api.js'));

// 构造最小 Response 替身。
function fakeResponse(status, body, statusText) {
  const text = body === undefined || body === null
    ? ''
    : (typeof body === 'string' ? body : JSON.stringify(body));
  return {
    status: status,
    ok: status >= 200 && status < 300,
    statusText: statusText || '',
    text: async () => text,
    arrayBuffer: async () => Buffer.from(text, 'utf8')
  };
}

function makeClient(fetchFn, opts) {
  opts = opts || {};
  let token = opts.token || '';
  const client = KDApi.create({
    baseURL: opts.baseURL === undefined ? '' : opts.baseURL,
    deviceId: opts.deviceId || 'device-123',
    fetch: fetchFn,
    getToken: () => token,
    setToken: (t) => { token = t; },
    onUnauthorized: opts.onUnauthorized
  });
  return { client, getToken: () => token };
}

test('自动添加 X-KD-Device、Content-Type 与 Authorization', async () => {
  let seen = null;
  const { client } = makeClient(async (url, init) => {
    seen = { url, init };
    return fakeResponse(200, { ok: true });
  }, { token: 'tok-1', baseURL: 'https://host:10086/' });

  await client.call('GET', '/x');
  assert.equal(seen.url, 'https://host:10086/api/v1/x');
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.headers['X-KD-Device'], 'device-123');
  assert.equal(seen.init.headers['Content-Type'], 'application/json');
  assert.equal(seen.init.headers.Authorization, 'Bearer tok-1');
});

test('auth=false 时不带 Authorization', async () => {
  let seen = null;
  const { client } = makeClient(async (url, init) => {
    seen = init;
    return fakeResponse(200, {});
  }, { token: 'tok-1' });

  await client.call('GET', '/status', undefined, { auth: false });
  assert.equal(seen.headers.Authorization, undefined);
});

test('204 返回 null', async () => {
  const { client } = makeClient(async () => fakeResponse(204), { token: 't' });
  assert.equal(await client.call('POST', '/logout'), null);
});

test('非 2xx 映射为 KDApiError（含 retryAfter）', async () => {
  const { client } = makeClient(async () => fakeResponse(429, {
    error: { code: 'LOCKED', message: '尝试过多', retryAfter: 120 }
  }), { token: 't' });

  await assert.rejects(client.call('POST', '/login', {}), (err) => {
    assert.equal(err.name, 'KDApiError');
    assert.equal(err.status, 429);
    assert.equal(err.code, 'LOCKED');
    assert.equal(err.message, '尝试过多');
    assert.equal(err.retryAfter, 120);
    return true;
  });
});

test('401 且已登录时触发 onUnauthorized', async () => {
  let n = 0;
  const { client } = makeClient(async () => fakeResponse(401, {
    error: { code: 'UNAUTHORIZED', message: '未授权' }
  }), { token: 't', onUnauthorized: () => { n += 1; } });

  await assert.rejects(client.call('GET', '/api/v1/sync'));
  assert.equal(n, 1);
});

test('网络失败 status=0 code=NETWORK', async () => {
  const { client } = makeClient(async () => { throw new TypeError('fetch failed'); });
  await assert.rejects(client.call('GET', '/status'), (err) => {
    assert.equal(err.name, 'KDApiError');
    assert.equal(err.status, 0);
    assert.equal(err.code, 'NETWORK');
    return true;
  });
});

test('超时 status=0 code=NETWORK', async () => {
  const { client } = makeClient((url, init) => new Promise((resolve, reject) => {
    if (init.signal) {
      init.signal.addEventListener('abort', () => {
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
      });
    }
  }));

  await assert.rejects(client.call('GET', '/slow', undefined, { timeout: 20 }), (err) => {
    assert.equal(err.status, 0);
    assert.equal(err.code, 'NETWORK');
    return true;
  });
});

test('raw=true 返回 ArrayBuffer', async () => {
  const { client } = makeClient(async () => fakeResponse(200, 'binary'));
  const buf = await client.call('GET', '/download', undefined, { raw: true });
  assert.ok(buf instanceof Uint8Array);
  assert.equal(Buffer.from(buf).toString('utf8'), 'binary');
});

test('令牌剩余不足 24 小时时静默续签且只触发一次', async () => {
  let token = '';
  let refreshCount = 0;
  const refreshCalls = [];
  const client = KDApi.create({
    baseURL: '',
    deviceId: 'd',
    fetch: async (url) => {
      refreshCalls.push(url);
      if (url.endsWith('/login')) {
        return fakeResponse(200, { token: 't1', expiresAt: Date.now() + 1000 });
      }
      if (url.endsWith('/token/refresh')) {
        refreshCount += 1;
        return fakeResponse(200, { token: 't2', expiresAt: Date.now() + 7 * 86400000 });
      }
      return fakeResponse(200, { ok: true });
    },
    getToken: () => token,
    setToken: (t) => { token = t; }
  });

  await client.call('POST', '/login', {});
  assert.equal(token, 't2');
  assert.equal(refreshCount, 1);

  // 后续请求不再续签。
  await client.call('GET', '/a');
  await client.call('GET', '/b');
  assert.equal(refreshCount, 1);
  assert.equal(refreshCalls.filter((u) => u.endsWith('/token/refresh')).length, 1);
});
