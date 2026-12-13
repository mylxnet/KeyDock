/**
 * 密钥坞 KeyDock · 本地密文缓存与离线队列 userscript/cache.js
 *
 * 纯逻辑模块：存储读写全部由调用方注入（油猴脚本传入 GM_getValue / GM_setValue），
 * 因此可以在 Node 里直接单测。落盘内容只有密文与解密无关的元数据：
 *
 *   kd.cache   = {v, at, cursor, lastSyncAt, kdfSalt, kdfIter, wrappedVK,
 *                 items[], groups[], neverSave[]}         ← 同步密文快照
 *   kd.queue   = {v, attempts, nextAt, seq, items[], unlocks[], dropped[]}
 *   kd.offline = {v, fails, until}                        ← 离线主密码尝试计数
 *
 * 主密码、AuthKey、明文账号密码一律不写入。离线解锁靠缓存的 kdfSalt/kdfIter 与
 * wrappedVK（DESIGN 4.5 方案 A），断网时用主密码在本地解出库密钥。
 */
(function (root) {
  'use strict';

  var CACHE_KEY = 'kd.cache';
  var QUEUE_KEY = 'kd.queue';
  var OFFLINE_KEY = 'kd.offline';
  var VERSION = 1;

  // 体积上限按 JSON 字符数计（GM 存储保存的是字符串，字符数近似字节数）。
  var CACHE_LIMIT = 800000;
  var QUEUE_LIMIT = 400000;
  var MAX_QUEUE_ITEMS = 200;
  var MAX_UNLOCKS = 100;
  var MAX_DROPPED = 20;
  // 离线主密码连续失败 5 次锁 15 分钟（与服务端登录限流一致）。
  var MAX_FAILS = 5;
  var FAIL_LOCK_MS = 15 * 60 * 1000;
  // 重试退避：60 秒起翻倍，最长 10 分钟（PROJECT 8）。
  var BACKOFF_MIN = 60000;
  var BACKOFF_MAX = 600000;

  function isArray(v) {
    return Object.prototype.toString.call(v) === '[object Array]';
  }

  function toNum(v) {
    return typeof v === 'number' && isFinite(v) ? v : 0;
  }

  function toStr(v) {
    return typeof v === 'string' ? v : '';
  }

  function isId(v) {
    return typeof v === 'string' && v.length >= 1 && v.length <= 64;
  }

  // 只保留解密与合并需要的字段，避免把无用内容写进存储。
  function pickEntry(e) {
    if (!e || !isId(e.id)) return null;
    var out = {
      id: e.id,
      rev: toNum(e.rev),
      updatedAt: toNum(e.updatedAt),
      deleted: !!e.deleted,
      deletedAt: toNum(e.deletedAt),
      cipher: toStr(e.cipher)
    };
    if (typeof e.sort === 'number') out.sort = e.sort;
    return out;
  }

  function pickList(list) {
    var out = [];
    if (!isArray(list)) return out;
    for (var i = 0; i < list.length; i++) {
      var e = pickEntry(list[i]);
      if (e) out.push(e);
    }
    return out;
  }

  /**
   * 创建缓存/队列实例。
   * @param {Object} opts {get, set, now, cacheLimit, queueLimit}
   *   get(key) → string；set(key, text) → 是否写入成功（返回 false 表示超限/不可写）
   */
  function create(opts) {
    opts = opts || {};
    var get = typeof opts.get === 'function' ? opts.get : function () { return ''; };
    var set = typeof opts.set === 'function' ? opts.set : function () { return false; };
    var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var cacheLimit = toNum(opts.cacheLimit) || CACHE_LIMIT;
    var queueLimit = toNum(opts.queueLimit) || QUEUE_LIMIT;

    // ---------- 存取基础 ----------

    function readRaw(key) {
      try {
        var v = get(key);
        return typeof v === 'string' ? v : '';
      } catch (e) {
        return '';
      }
    }

    // 解析失败、版本不符、结构不对都按「缓存损坏」处理：直接返回 null，联网后全量重拉。
    function readJSON(key) {
      var text = readRaw(key);
      if (!text) return null;
      var o = null;
      try {
        o = JSON.parse(text);
      } catch (e) {
        return null;
      }
      if (!o || o.v !== VERSION) return null;
      return o;
    }

    // 写入前先比对字符数；超限不写，保留旧值，避免写坏缓存。
    function writeLimited(key, obj, limit) {
      var text = '';
      try {
        text = JSON.stringify(obj);
      } catch (e) {
        return false;
      }
      if (text.length > limit) return false;
      try {
        return set(key, text) !== false;
      } catch (e) {
        return false;
      }
    }

    // ---------- 密文缓存 ----------

    function emptyCache() {
      return {
        cursor: 0, lastSyncAt: 0,
        kdfSalt: '', kdfIter: 0, wrappedVK: '',
        items: [], groups: [], neverSave: []
      };
    }

    function normalizeCache(o) {
      if (!o) return null;
      if (!isArray(o.items) || !isArray(o.groups) || !isArray(o.neverSave)) return null;
      return {
        cursor: toNum(o.cursor),
        lastSyncAt: toNum(o.lastSyncAt),
        kdfSalt: toStr(o.kdfSalt),
        kdfIter: toNum(o.kdfIter),
        wrappedVK: toStr(o.wrappedVK),
        items: pickList(o.items),
        groups: pickList(o.groups),
        neverSave: pickList(o.neverSave)
      };
    }

    // 读取缓存快照；干净启动或缓存损坏时返回 null。
    function readCache() {
      return normalizeCache(readJSON(CACHE_KEY));
    }

    function writeCache(rec) {
      var out = {
        v: VERSION, at: now(),
        cursor: rec.cursor, lastSyncAt: rec.lastSyncAt,
        kdfSalt: rec.kdfSalt, kdfIter: rec.kdfIter, wrappedVK: rec.wrappedVK,
        items: rec.items, groups: rec.groups, neverSave: rec.neverSave
      };
      return writeLimited(CACHE_KEY, out, cacheLimit);
    }

    // 保存一次同步得到的密文快照（保留已有的离线解锁材料）。
    function saveSnapshot(snap) {
      if (!snap) return false;
      var prev = readCache() || emptyCache();
      var rec = {
        cursor: toNum(snap.cursor),
        lastSyncAt: toNum(snap.lastSyncAt) || prev.lastSyncAt,
        kdfSalt: prev.kdfSalt, kdfIter: prev.kdfIter, wrappedVK: prev.wrappedVK,
        items: pickList(snap.items),
        groups: pickList(snap.groups),
        neverSave: pickList(snap.neverSave)
      };
      return writeCache(rec);
    }

    // 保存离线解锁材料：prelogin 的 kdfSalt/kdfIter 与 login 下发的 wrappedVK（都是密文/公开参数）。
    function saveUnlockMaterial(m) {
      if (!m) return false;
      var salt = toStr(m.kdfSalt);
      var iter = toNum(m.kdfIter);
      var wrapped = toStr(m.wrappedVK);
      if (!salt || !iter || !wrapped) return false;
      var rec = readCache() || emptyCache();
      rec.kdfSalt = salt;
      rec.kdfIter = iter;
      rec.wrappedVK = wrapped;
      return writeCache(rec);
    }

    function unlockMaterial() {
      var c = readCache();
      if (!c || !c.kdfSalt || !c.kdfIter || !c.wrappedVK) return null;
      return { kdfSalt: c.kdfSalt, kdfIter: c.kdfIter, wrappedVK: c.wrappedVK };
    }

    function clearCache() {
      try { set(CACHE_KEY, ''); } catch (e) { /* 存储不可用时忽略 */ }
    }

    // ---------- 离线队列 ----------

    function emptyQueue() {
      return { attempts: 0, nextAt: 0, seq: 0, items: [], unlocks: [], dropped: [] };
    }

    function readQueue() {
      var o = readJSON(QUEUE_KEY);
      var q = emptyQueue();
      if (!o) return q;
      q.attempts = toNum(o.attempts);
      q.nextAt = toNum(o.nextAt);
      q.seq = toNum(o.seq);
      q.items = pickList(o.items);
      if (isArray(o.unlocks)) {
        for (var i = 0; i < o.unlocks.length; i++) {
          var u = o.unlocks[i];
          if (!u || typeof u.id !== 'string' || !u.id) continue;
          q.unlocks.push({ id: u.id, at: toNum(u.at) });
        }
      }
      if (isArray(o.dropped)) {
        for (var j = 0; j < o.dropped.length; j++) {
          var d = o.dropped[j];
          if (!d || !isId(d.id)) continue;
          q.dropped.push({ id: d.id, code: toStr(d.code), at: toNum(d.at) });
        }
      }
      return q;
    }

    function writeQueue(q) {
      var out = {
        v: VERSION, attempts: q.attempts, nextAt: q.nextAt, seq: q.seq,
        items: q.items, unlocks: q.unlocks, dropped: q.dropped
      };
      return writeLimited(QUEUE_KEY, out, queueLimit);
    }

    // 队列里同一 id 只留最新一次（离线连续改两次不必上传中间版本）。
    function enqueueItem(payload) {
      var e = pickEntry(payload);
      if (!e || !e.cipher) return 'invalid';
      var q = readQueue();
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id === e.id) {
          q.items[i] = e;
          return writeQueue(q) ? 'ok' : 'full';
        }
      }
      if (q.items.length >= MAX_QUEUE_ITEMS) return 'full';
      q.items.push(e);
      return writeQueue(q) ? 'ok' : 'full';
    }

    // 记录一次离线解锁，联网后补传 POST /unlocks/offline。
    function enqueueUnlock(at) {
      var q = readQueue();
      q.seq += 1;
      var stamp = toNum(at) || now();
      q.unlocks.push({ id: 'u' + stamp + '-' + q.seq, at: stamp });
      while (q.unlocks.length > MAX_UNLOCKS) q.unlocks.shift();
      return writeQueue(q);
    }

    function takeItems(limit) {
      var q = readQueue();
      var n = toNum(limit) > 0 ? limit : q.items.length;
      return q.items.slice(0, n);
    }

    function removeItem(id) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id !== id) rest.push(q.items[i]);
      }
      q.items = rest;
      return writeQueue(q);
    }

    // 服务端已给出结论（冲突被覆盖/被拒绝）的条目：出队并留痕，避免无限重试。
    function dropItem(id, code) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.items.length; i++) {
        if (q.items[i].id !== id) rest.push(q.items[i]);
      }
      q.items = rest;
      q.dropped.push({ id: id, code: toStr(code), at: now() });
      while (q.dropped.length > MAX_DROPPED) q.dropped.shift();
      return writeQueue(q);
    }

    function takeUnlocks(limit) {
      var q = readQueue();
      var n = toNum(limit) > 0 ? limit : q.unlocks.length;
      return q.unlocks.slice(0, n);
    }

    function removeUnlock(id) {
      var q = readQueue();
      var rest = [];
      for (var i = 0; i < q.unlocks.length; i++) {
        if (q.unlocks[i].id !== id) rest.push(q.unlocks[i]);
      }
      q.unlocks = rest;
      return writeQueue(q);
    }

    function dropped() {
      return readQueue().dropped;
    }

    function pending() {
      var q = readQueue();
      return { items: q.items.length, unlocks: q.unlocks.length };
    }

    function pendingCount() {
      var p = pending();
      return p.items + p.unlocks;
    }

    // ---------- 退避与重试节奏 ----------

    function backoff(attempts) {
      var n = toNum(attempts);
      if (n <= 0) return 0;
      var delay = BACKOFF_MIN;
      for (var i = 1; i < n && delay < BACKOFF_MAX; i++) delay *= 2;
      return delay > BACKOFF_MAX ? BACKOFF_MAX : delay;
    }

    function attempts() {
      return readQueue().attempts;
    }

    function nextRetryAt() {
      return readQueue().nextAt;
    }

    function noteFailure() {
      var q = readQueue();
      q.attempts += 1;
      q.nextAt = now() + backoff(q.attempts);
      writeQueue(q);
      return q.nextAt;
    }

    function noteSuccess() {
      var q = readQueue();
      q.attempts = 0;
      q.nextAt = 0;
      writeQueue(q);
    }

    // ---------- 离线主密码尝试限制 ----------

    function offlineGuard() {
      var o = readJSON(OFFLINE_KEY);
      if (!o) return { fails: 0, until: 0 };
      return { fails: toNum(o.fails), until: toNum(o.until) };
    }

    function writeGuard(fails, until) {
      try {
        set(OFFLINE_KEY, JSON.stringify({ v: VERSION, fails: fails, until: until }));
      } catch (e) { /* 存储不可用时忽略 */ }
    }

    function offlineLockedUntil() {
      var g = offlineGuard();
      return g.until > now() ? g.until : 0;
    }

    // 记一次离线解锁失败；连续失败达上限后锁 15 分钟。
    function noteOfflineFail() {
      var g = offlineGuard();
      var fails = g.fails + 1;
      var until = g.until;
      if (fails >= MAX_FAILS) {
        fails = 0;
        until = now() + FAIL_LOCK_MS;
      }
      writeGuard(fails, until);
      return { fails: fails, until: until };
    }

    function clearOfflineFail() {
      writeGuard(0, 0);
    }

    return {
      readCache: readCache,
      saveSnapshot: saveSnapshot,
      saveUnlockMaterial: saveUnlockMaterial,
      unlockMaterial: unlockMaterial,
      clearCache: clearCache,
      enqueueItem: enqueueItem,
      enqueueUnlock: enqueueUnlock,
      takeItems: takeItems,
      removeItem: removeItem,
      dropItem: dropItem,
      takeUnlocks: takeUnlocks,
      removeUnlock: removeUnlock,
      dropped: dropped,
      pending: pending,
      pendingCount: pendingCount,
      backoff: backoff,
      attempts: attempts,
      nextRetryAt: nextRetryAt,
      noteFailure: noteFailure,
      noteSuccess: noteSuccess,
      offlineLockedUntil: offlineLockedUntil,
      noteOfflineFail: noteOfflineFail,
      clearOfflineFail: clearOfflineFail
    };
  }

  var cache = {
    create: create,
    CACHE_KEY: CACHE_KEY,
    QUEUE_KEY: QUEUE_KEY,
    OFFLINE_KEY: OFFLINE_KEY,
    MAX_QUEUE_ITEMS: MAX_QUEUE_ITEMS,
    BACKOFF_MAX: BACKOFF_MAX,
    FAIL_MAX: MAX_FAILS
  };
  root.KDCache = cache;
  if (typeof module !== 'undefined' && module.exports) module.exports = cache;
})(typeof globalThis !== 'undefined' ? globalThis : this);
