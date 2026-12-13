'use strict';

/**
 * 本地密文缓存与离线队列（userscript/cache.js）单测。
 *
 * 覆盖：快照往返、离线解锁材料保留、损坏缓存丢弃、体积上限、
 * 队列去重与上限、退避节奏、离线主密码尝试限制。
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const KDCache = require(path.resolve(__dirname, '..', 'userscript', 'cache.js'));

function memStore() {
  const data = {};
  return {
    data,
    get(key) { return data[key] === undefined ? '' : data[key]; },
    set(key, value) { data[key] = value; return true; }
  };
}

function make(store, extra) {
  return KDCache.create(Object.assign({
    get: (k) => store.get(k),
    set: (k, v) => store.set(k, v),
    now: () => 1000
  }, extra || {}));
}

const ITEM = {
  id: 'item-000001',
  rev: 1,
  updatedAt: 100,
  deleted: false,
  deletedAt: 0,
  cipher: 'v1:AAA'
};

test('密文快照写入后可原样读回，且不含明文', () => {
  const store = memStore();
  const cache = make(store);
  assert.equal(cache.saveSnapshot({
    cursor: 42,
    lastSyncAt: 900,
    items: [ITEM],
    groups: [{ id: 'group-0001', sort: 2, updatedAt: 80, deleted: false, cipher: 'v1:BBB' }],
    neverSave: [{ id: 'ns-abcdefgh', updatedAt: 0, deleted: false, cipher: 'v1:CCC' }]
  }), true);

  const snap = cache.readCache();
  assert.equal(snap.cursor, 42);
  assert.equal(snap.lastSyncAt, 900);
  assert.deepEqual(snap.items, [ITEM]);
  assert.equal(snap.groups[0].sort, 2);
  assert.equal(snap.neverSave[0].cipher, 'v1:CCC');
  // 落盘内容里不应出现任何明文字段名。
  const raw = store.get(KDCache.CACHE_KEY);
  assert.equal(raw.indexOf('password'), -1);
});

test('保存快照不会冲掉已存的离线解锁材料', () => {
  const store = memStore();
  const cache = make(store);
  assert.equal(cache.saveUnlockMaterial({
    kdfSalt: 'c2FsdA==', kdfIter: 600000, wrappedVK: 'v1:VK'
  }), true);
  cache.saveSnapshot({ cursor: 1, lastSyncAt: 5, items: [], groups: [], neverSave: [] });

  const material = cache.unlockMaterial();
  assert.deepEqual(material, { kdfSalt: 'c2FsdA==', kdfIter: 600000, wrappedVK: 'v1:VK' });
  assert.deepEqual(cache.readCache().items, []);
});

test('解锁材料不完整时不写入', () => {
  const cache = make(memStore());
  assert.equal(cache.saveUnlockMaterial({ kdfSalt: '', kdfIter: 600000, wrappedVK: 'x' }), false);
  assert.equal(cache.saveUnlockMaterial({ kdfSalt: 's', kdfIter: 0, wrappedVK: 'x' }), false);
  assert.equal(cache.saveUnlockMaterial({ kdfSalt: 's', kdfIter: 1, wrappedVK: '' }), false);
  assert.equal(cache.unlockMaterial(), null);
});

test('缓存损坏或版本不符按丢弃处理', () => {
  const store = memStore();
  const cache = make(store);
  store.set(KDCache.CACHE_KEY, '{不是 JSON');
  assert.equal(cache.readCache(), null);
  store.set(KDCache.CACHE_KEY, JSON.stringify({ v: 99, items: [] }));
  assert.equal(cache.readCache(), null);
  store.set(KDCache.CACHE_KEY, JSON.stringify({ v: 1, items: 'x', groups: [], neverSave: [] }));
  assert.equal(cache.readCache(), null);
});

test('超过体积上限时不写，保留旧缓存', () => {
  const store = memStore();
  const cache = make(store, { cacheLimit: 200 });
  assert.equal(cache.saveSnapshot({
    cursor: 1, lastSyncAt: 1, items: [], groups: [], neverSave: []
  }), true);
  const big = { id: 'item-000002', rev: 1, updatedAt: 1, deleted: false, cipher: 'x'.repeat(500) };
  assert.equal(cache.saveSnapshot({
    cursor: 2, lastSyncAt: 2, items: [big], groups: [], neverSave: []
  }), false);
  assert.equal(cache.readCache().cursor, 1, '超限时不应覆盖旧缓存');
});

test('队列先进先出，同一 id 只保留最新一次', () => {
  const cache = make(memStore());
  assert.equal(cache.enqueueItem(ITEM), 'ok');
  assert.equal(cache.enqueueItem({
    id: 'item-000002', rev: 1, updatedAt: 101, deleted: false, cipher: 'v1:DDD'
  }), 'ok');
  assert.deepEqual(cache.takeItems(10).map((e) => e.id), ['item-000001', 'item-000002']);

  assert.equal(cache.enqueueItem(Object.assign({}, ITEM, { rev: 2, updatedAt: 200, cipher: 'v1:EEE' })), 'ok');
  const list = cache.takeItems(10);
  assert.equal(list.length, 2, '同一 id 不重复入队');
  assert.equal(list[0].cipher, 'v1:EEE', '应被最新一次覆盖');
  assert.deepEqual(cache.pending(), { items: 2, unlocks: 0 });
});

test('队列条数上限与非法载荷', () => {
  const cache = make(memStore());
  assert.equal(cache.enqueueItem({ id: 'no-cipher', cipher: '' }), 'invalid');
  assert.equal(cache.enqueueItem({ cipher: 'v1:X' }), 'invalid');
  for (let i = 0; i < KDCache.MAX_QUEUE_ITEMS; i++) {
    const id = 'item-' + String(i).padStart(6, '0');
    assert.equal(cache.enqueueItem({ id: id, rev: 1, updatedAt: i, cipher: 'v1:' + i }), 'ok');
  }
  assert.equal(cache.enqueueItem({ id: 'item-999999', rev: 1, updatedAt: 9, cipher: 'v1:Z' }), 'full');
  // 已存在的 id 仍可更新，不受上限影响。
  assert.equal(cache.enqueueItem({ id: 'item-000000', rev: 2, updatedAt: 9, cipher: 'v1:upd' }), 'ok');
});

test('出队与丢弃留痕', () => {
  const cache = make(memStore());
  cache.enqueueItem(ITEM);
  cache.enqueueItem({ id: 'item-000002', rev: 1, updatedAt: 1, cipher: 'v1:B' });
  assert.equal(cache.removeItem('item-000001'), true);
  assert.deepEqual(cache.takeItems(10).map((e) => e.id), ['item-000002']);
  assert.equal(cache.dropItem('item-000002', 'CONFLICT'), true);
  assert.equal(cache.pending().items, 0);
  assert.equal(cache.dropped().length, 1);
  assert.equal(cache.dropped()[0].code, 'CONFLICT');
});

test('离线解锁记录入队、去重标记与补传后出队', () => {
  const cache = make(memStore());
  cache.enqueueUnlock(1000);
  cache.enqueueUnlock(2000);
  const list = cache.takeUnlocks(10);
  assert.equal(list.length, 2);
  assert.equal(list[0].at, 1000);
  assert.notEqual(list[0].id, list[1].id);
  assert.deepEqual(cache.pending(), { items: 0, unlocks: 2 });
  cache.removeUnlock(list[0].id);
  assert.equal(cache.pending().unlocks, 1);
});

test('退避按 60 秒翻倍，最长 10 分钟', () => {
  const cache = make(memStore());
  assert.equal(cache.backoff(0), 0);
  assert.equal(cache.backoff(1), 60000);
  assert.equal(cache.backoff(2), 120000);
  assert.equal(cache.backoff(3), 240000);
  assert.equal(cache.backoff(4), 480000);
  assert.equal(cache.backoff(5), 600000);
  assert.equal(cache.backoff(20), KDCache.BACKOFF_MAX);

  cache.noteFailure();
  assert.equal(cache.attempts(), 1);
  assert.equal(cache.nextRetryAt(), 1000 + 60000);
  cache.noteFailure();
  assert.equal(cache.nextRetryAt(), 1000 + 120000);
  cache.noteSuccess();
  assert.equal(cache.attempts(), 0);
  assert.equal(cache.nextRetryAt(), 0);
});

test('队列损坏视为空队列，不影响使用', () => {
  const store = memStore();
  const cache = make(store);
  store.set(KDCache.QUEUE_KEY, 'garbage');
  assert.deepEqual(cache.pending(), { items: 0, unlocks: 0 });
  assert.equal(cache.attempts(), 0);
  assert.equal(cache.enqueueItem(ITEM), 'ok');
  assert.equal(cache.pending().items, 1);
});

test('离线主密码连续失败 5 次锁 15 分钟', () => {
  const store = memStore();
  let t = 1000000;
  const cache = KDCache.create({
    get: (k) => store.get(k),
    set: (k, v) => store.set(k, v),
    now: () => t
  });
  for (let i = 0; i < KDCache.FAIL_MAX - 1; i++) cache.noteOfflineFail();
  assert.equal(cache.offlineLockedUntil(), 0, '未达上限不锁');
  const last = cache.noteOfflineFail();
  assert.equal(last.until, t + 15 * 60 * 1000);
  assert.equal(cache.offlineLockedUntil(), t + 15 * 60 * 1000);
  t += 15 * 60 * 1000 + 1;
  assert.equal(cache.offlineLockedUntil(), 0, '到期后解锁');
  cache.clearOfflineFail();
  assert.equal(cache.offlineLockedUntil(), 0);
});
