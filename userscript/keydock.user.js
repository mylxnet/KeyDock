// ==UserScript==
// @name         __KD_NAME__
// @namespace    __KD_NS__
// @version      __KD_VERSION__
// @description  在网页登录时用密钥坞密码库填写账号密码；数据端到端加密，解锁与解密只在本机进行，不自动提交
// @author       Mr lin
// __KD_META_MATCH__
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_addValueChangeListener
// @connect      __KD_HOST__
// @downloadURL  __KD_PUBLIC_URL__/__KD_FILE__.user.js
// @updateURL    __KD_PUBLIC_URL__/__KD_FILE__.meta.js
// @run-at       document-end
// ==/UserScript==

// __KEYDOCK_BUNDLED_MODULES__

(function () {
  'use strict';

  var API_BASE = '__KD_PUBLIC_URL__';
  var VERSION = '__KD_VERSION__';
  // 内网版（DESIGN 17.3）：匹配所有网站、会话不过期、http 页面也自动填；
  // 与公网版二选一安装（同一浏览器只装一份）。值由服务端按下载请求注入 true / false。
  var LAN_MODE = __KD_LAN_MODE__;
  var DEVICE_KEY = 'keydock.device';
  // 本浏览器会话内共享的解锁状态（VK + 令牌）；浏览器关闭后由 kd_sess 判定作废。
  // 内网版用独立存储键，避免同一浏览器上两份脚本互相覆盖会话。
  var SESSION_KEY = LAN_MODE ? 'kd.lan.session' : 'kd.session';
  // 待保存凭据：提交后 60 秒内跨页面有效（DESIGN 6.2）。
  var PENDING_KEY = 'kd.pending';
  // 分步登录第一步的用户名：5 分钟内有效（DESIGN 6.3）。
  var STEP_KEY = 'kd.step';
  var PENDING_TTL = 600000;
  var STEP_TTL = 5 * 60 * 1000;
  // 请求超时 5 秒判离线（DESIGN 6.5 / PROJECT 8）。
  var REQUEST_TIMEOUT = 5000;

  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  var C = root.KDCrypto;
  var API = root.KDApi;
  var VAULT = root.KDVault;
  var CACHE = root.KDCache;
  var PSL = root.KDPsl;
  // 打包异常时静默退出，不影响任何网页。
  if (!C || !API || !VAULT || !CACHE || !PSL) return;

  var apiOrigin = '';
  try { apiOrigin = new URL(API_BASE).origin; } catch (e) { return; }
  // 管理后台自身的页面不注入脚本。
  if (location.origin === apiOrigin) return;

  var inFrame = false;
  try { inFrame = window.top !== window.self; } catch (e) { inFrame = true; }

  var apiToken = '';
  var api = null;
  var vault = null;
  var loading = null;
  var adopting = null;
  var syncing = null;
  var lastHref = location.href;
  var dialogOpen = false;
  // 最近一次网络请求是否成功；离线后按退避自动重试（DESIGN 6.5）。
  var online = true;
  var retryTimer = null;
  var cacheStore = null;
  var offlineHintShown = false;

  // ---------- 工具 ----------

  function hostname() {
    return String(location.hostname || '').toLowerCase();
  }

  function siteBase() {
    try { return PSL.baseDomain(hostname()); } catch (e) { return hostname(); }
  }

  // 站点键：主机 + 非默认端口（https 的 443、http 的 80 已被 URL 归一为空）。
  // 协议不参与匹配：同一 host:port 上的 http 与 https 视为同一站点；
  // 同一主机的不同端口（如 :20000 与 :5000）则互不相干。
  function keyOf(url) {
    var u;
    try { u = new URL(String(url || '')); } catch (e) { return ''; }
    var h = String(u.hostname || '').toLowerCase();
    if (!h) return '';
    return u.port ? h + ':' + u.port : h;
  }

  function siteKey() {
    return keyOf(location.href);
  }

  function isSecure() {
    // 内网版放宽：它只在家里（内网环境）使用，效率优先，http 站点一律自动填。
    if (LAN_MODE) return true;
    return window.isSecureContext === true;
  }

  // 取顶层页面的主域名；取不到返回空串（按跨主域处理，DESIGN 4.8）。
  function topBase() {
    var ref = '';
    try {
      var origins = location.ancestorOrigins;
      if (origins && origins.length) ref = origins[origins.length - 1];
    } catch (e) { ref = ''; }
    if (!ref) ref = document.referrer || '';
    if (!ref) return '';
    try { return PSL.baseDomain(new URL(ref).hostname.toLowerCase()); } catch (e) { return ''; }
  }

  // 允许自动填写的场景：HTTPS 顶层页；iframe 需与顶层同主域。
  function canAutoFillHere() {
    if (!isSecure()) return false;
    if (!inFrame) return true;
    var base = topBase();
    return !!base && base === siteBase();
  }

  function deviceId() {
    var id = GM_getValue(DEVICE_KEY, '');
    if (/^[A-Za-z0-9_-]{22,64}$/.test(id)) return id;
    id = C.b64encode(C.randomBytes(16)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    GM_setValue(DEVICE_KEY, id);
    return id;
  }

  function deviceName() {
    var ua = navigator.userAgent || '';
    var browser = /Edg\//.test(ua) ? 'Edge'
      : (/Firefox\//.test(ua) ? 'Firefox' : (/Chrome\//.test(ua) ? 'Chrome' : '浏览器'));
    return 'Windows · ' + browser;
  }

  function gmGet(key) {
    try {
      var v = GM_getValue(key, '');
      return typeof v === 'string' ? v : '';
    } catch (e) { return ''; }
  }

  function gmSet(key, value) {
    try {
      GM_setValue(key, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 本地密文缓存与离线队列（userscript/cache.js）。
  function cache() {
    if (cacheStore) return cacheStore;
    cacheStore = CACHE.create({
      get: gmGet,
      set: gmSet,
      now: function () { return Date.now(); }
    });
    return cacheStore;
  }

  // ---------- GM 传输适配（普通 fetch 不能跨源，必须走 GM_xmlhttpRequest） ----------

  function gmFetch(input, init) {
    var requestUrl;
    try {
      requestUrl = new URL(String(input), location.href);
    } catch (e) {
      return Promise.reject(new Error('KeyDock: 非法接口地址'));
    }
    if (requestUrl.origin !== apiOrigin || requestUrl.pathname.indexOf('/api/v1/') !== 0) {
      return Promise.reject(new Error('KeyDock: 已阻止越界请求'));
    }

    return new Promise(function (resolve, reject) {
      var headers = {};
      var source = (init && init.headers) || {};
      Object.keys(source).forEach(function (k) { headers[k] = source[k]; });

      var request = GM_xmlhttpRequest({
        method: (init && init.method) || 'GET',
        url: requestUrl.href,
        headers: headers,
        data: init && init.body,
        timeout: 15000,
        anonymous: true,
        responseType: 'text',
        onload: function (res) {
          var text = typeof res.responseText === 'string' ? res.responseText : '';
          resolve({
            ok: res.status >= 200 && res.status < 300,
            status: res.status,
            statusText: res.statusText || '',
            text: function () { return Promise.resolve(text); },
            arrayBuffer: function () { return Promise.resolve(new TextEncoder().encode(text).buffer); }
          });
        },
        onerror: function () { reject(new Error('KeyDock: 网络错误')); },
        ontimeout: function () { reject(new Error('KeyDock: 请求超时')); },
        onabort: function () { reject(new Error('KeyDock: 请求已中止')); }
      });

      var signal = init && init.signal;
      if (signal && request && typeof request.abort === 'function') {
        if (signal.aborted) request.abort();
        else signal.addEventListener('abort', function () { request.abort(); }, { once: true });
      }
    });
  }

  // 带 cookie 的 /status：服务端据此下发/校验 kd_sess，用于判断「浏览器是否重开」。
  // 返回 'kept'（同一浏览器会话）、'new'（浏览器重开）或 'unknown'（请求失败，判定不了）。
  function gmStatus() {
    return new Promise(function (resolve) {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: API_BASE + '/api/v1/status',
          headers: {},
          timeout: 4000,
          anonymous: false,
          responseType: 'text',
          onload: function (res) {
            var data = null;
            try { data = JSON.parse(res.responseText || ''); } catch (e) { data = null; }
            var sess = data && typeof data.sess === 'string' ? data.sess : '';
            resolve(sess === 'kept' || sess === 'new' ? sess : 'unknown');
          },
          onerror: function () { resolve('unknown'); },
          ontimeout: function () { resolve('unknown'); },
          onabort: function () { resolve('unknown'); }
        });
      } catch (e) { resolve('unknown'); }
    });
  }

  // 内网版的吊销保险丝：服务端点「吊销内网会话」后 epoch +1，
  // 脚本发现本地会话记录的 epoch 不一致就丢弃会话，重新要求输入一次主密码。
  function lanEpoch() {
    return new Promise(function (resolve) {
      try {
        GM_xmlhttpRequest({
          method: 'GET',
          url: API_BASE + '/api/v1/lan/epoch',
          headers: {},
          timeout: 3000,
          anonymous: true,
          responseType: 'text',
          onload: function (res) {
            var data = null;
            try { data = JSON.parse(res.responseText || ''); } catch (e) { data = null; }
            resolve(data && typeof data.epoch === 'number' ? data.epoch : null);
          },
          onerror: function () { resolve(null); },
          ontimeout: function () { resolve(null); },
          onabort: function () { resolve(null); }
        });
      } catch (e) { resolve(null); }
    });
  }

  function ensureClients() {    if (vault) return;
    api = API.create({
      baseURL: API_BASE,
      deviceId: deviceId(),
      fetch: gmFetch,
      timeout: REQUEST_TIMEOUT,
      getToken: function () { return apiToken; },
      setToken: function (v) { apiToken = v || ''; },
      onUnauthorized: function () { dropToken(); }
    });
    vault = VAULT.create({
      api: api,
      crypto: C,
      // 推送因网络失败时把密文交给队列；联网后补传。
      offlineSink: function (payload) {
        var r = cache().enqueueItem(payload);
        if (r === 'ok') markOffline();
        return r;
      },
      // 登录成功后保存离线解锁材料（kdf 参数与 wrappedVK，都是密文/公开参数）。
      onUnlockMaterial: function (m) { cache().saveUnlockMaterial(m); }
    });
  }

  function lockLocal(why) {
    apiToken = '';
    if (vault) vault.lock();
    clearSession();
  }

  // 令牌失效：只丢本页令牌，保留共享会话，避免一个标签页把其他标签页一起踢下线。
  function dropToken() {
    apiToken = '';
  }

  // ---------- 本浏览器会话共享（DESIGN 4.5 方案 A） ----------

  // 共享会话的最长复用时间：超过即要求重新输入主密码（与 kd_sess 有效期一致）。
  var SESSION_MAX_AGE = 7 * 24 * 3600 * 1000;

  function readSession() {
    var raw = gmGet(SESSION_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || o.v !== 1) return null;
    // 令牌可以为空：离线解锁只共享 VK，联网后由任一标签页补登录。
    if (typeof o.token !== 'string' || typeof o.vk !== 'string' || !o.vk) return null;
    return o;
  }

  function clearSession() {
    gmSet(SESSION_KEY, '');
  }

  // 解锁成功后暂存 VK 与令牌；同时请求一次 status 让服务端下发 kd_sess。
  async function saveSession() {
    if (!vault || vault.state !== 'unlocked') return;
    var vk = '';
    try { vk = vault.exportVK(); } catch (e) { vk = ''; }
    if (!vk) return;
    var epoch = LAN_MODE ? await lanEpoch() : null;
    gmSet(SESSION_KEY, JSON.stringify({
      v: 1, token: api.getToken(), vk: vk, at: Date.now(), e: epoch
    }));
    // 内网版不做 kd_sess 校验：http 页面下 Secure cookie 本就存不住。
    if (LAN_MODE) return;
    // 无令牌（离线解锁）时不必请求 status：等联网补登录后再下发 kd_sess。
    if (api.getToken()) await gmStatus();
  }

  // 复用同浏览器会话的解锁状态：先用本地密文快照立即可用，会话校验与同步都放后台。
  var bgSyncing = null;

  async function adoptSession() {
    var sess = readSession();
    if (!sess) return false;
    var hadCache = false;
    try { hadCache = !!cache().readCache(); } catch (e) { hadCache = false; }
    // 离线会话（无令牌）且没有本地快照：无从恢复，按未解锁处理。
    if (!sess.token && !hadCache) return false;
    // 内网版先核对吊销 epoch：服务端点过「吊销内网会话」就丢弃本地会话，
    // 重新要求输入一次主密码。取不到（断网）时按本地会话继续，不误判。
    if (LAN_MODE && sess.token) {
      var ep = await lanEpoch();
      if (ep !== null && sess.e !== ep) { clearSession(); return false; }
    }
    try {
      api.setToken(sess.token);
      vault.resumeVK(sess.vk);
    } catch (e) {
      lockLocal();
      return false;
    }

    // 离线会话（无令牌）：只共享了 VK，直接用本地快照；不请求 status，
    // 否则服务端会判成 new 而把会话清掉。
    if (!sess.token) {
      await hydrateFromCache();
      markOffline();
      return true;
    }

    // 本地先行：有密文快照就立刻解密装进内存，远端再慢也不干等。
    if (hadCache) {
      await hydrateFromCache();
      if (!bgSyncing) bgSyncing = verifyAndSync();
      return true;
    }

    // 没有本地快照（首次或清过缓存）：只能先问服务端再拉一次。
    if (!LAN_MODE) {
      var st = await gmStatus();
      // 浏览器重启判定以「本地会话时间」为准：cookie 被跨站策略拦截时（Edge 默认可能拦
      // 第三方 cookie），服务端会一直返回 new，若照旧清理会让每个标签页都要求重输主密码。
      var age = Date.now() - (sess.at || 0);
      if (st === 'new' && age > SESSION_MAX_AGE) { clearSession(); return false; }
      if (st === 'unknown') { markOffline(); return true; }
    }
    try {
      await vault.sync();
      saveCacheSnapshot();
      markOnline();
      return true;
    } catch (e) {
      if (e && e.code === 'NETWORK') { markOffline(); return true; }
      lockLocal();
      return false;
    }
  }

  // 后台校验会话并同步：失败只影响数据新鲜度，不影响本次填写。
  async function verifyAndSync() {
    try {
      // 内网版跳过 /status：http 页面下 kd_sess 存不住，判成 new 会误清会话。
      if (!LAN_MODE) {
        var st = await gmStatus();
        if (st === 'new') { clearSession(); return; }   // cookie 丢失：下次再走完整解锁
        if (st === 'unknown') { markOffline(); return; }
      }
      await vault.sync();
      saveCacheSnapshot();
      markOnline();
      refreshUi();
      // 同步拿到新数据时，如果密码框还空着就补填一次（不覆盖用户已输入的内容）。
      var f = findLoginForm();
      if (f && !String(f.password.value || '').length) autoFill();
    } catch (e) {
      if (e && e.code === 'NETWORK') { markOffline(); return; }
      // 令牌失效不再清全局会话：其他标签页可能还在正常使用。
      if (e && (e.code === 'UNAUTHORIZED' || e.code === 'AUTH_FAILED')) dropToken();
    } finally {
      bgSyncing = null;
    }
  }

  // 用本地密文快照填充内存（只在离线时用；主密码不参与）。
  async function hydrateFromCache() {
    if (!vault || vault.state !== 'unlocked') return;
    try {
      var snap = cache().readCache();
      if (!snap) return;
      await vault.hydrate(snap);
    } catch (e) { /* 忽略：缓存损坏时保持空，等联网重拉 */ }
  }

  // ---------- 在线状态、离线队列与重试（DESIGN 6.5 / PROJECT 8） ----------

  // 把内存里的密文快照写入本地缓存，供离线解锁与填写使用。
  function saveCacheSnapshot() {
    if (!vault || vault.state !== 'unlocked') return;
    try { cache().saveSnapshot(vault.snapshot()); } catch (e) { /* 忽略：缓存写失败不影响在线使用 */ }
  }

  function markOnline() {
    online = true;
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
  }

  function markOffline() {
    online = false;
    scheduleRetry();
  }

  // 离线后按退避重试：60 秒起翻倍，最长 10 分钟；标签切到前台也会立即重试。
  function scheduleRetry() {
    if (retryTimer) return;
    if (!vault || vault.state !== 'unlocked') return;
    var delay = cache().backoff(cache().attempts());
    retryTimer = setTimeout(function () {
      retryTimer = null;
      if (document.hidden) return;
      syncNow();
    }, delay > 0 ? delay : 60000);
  }

  // 补传队列：先补离线解锁记录，再推账号密文；冲突按服务端 updated_at 处理。
  async function flushQueue() {
    if (!vault || vault.state !== 'unlocked') return;
    var unlocks = cache().takeUnlocks(100);
    if (unlocks.length) {
      try {
        await api.call('POST', '/unlocks/offline', {
          items: unlocks.map(function (u) { return { at: u.at }; })
        });
        unlocks.forEach(function (u) { cache().removeUnlock(u.id); });
      } catch (e) {
        if (e && e.code === 'NETWORK') throw e;
        // 服务端拒绝（如时间越界）就丢弃，避免永远卡在队列里。
        unlocks.forEach(function (u) { cache().removeUnlock(u.id); });
      }
    }
    for (var round = 0; round < 40; round++) {
      var batch = cache().takeItems(50);
      if (!batch.length) return;
      var results = await vault.pushQueued(batch);
      var down = false;
      for (var i = 0; i < results.length; i++) {
        var r = results[i];
        if (r.status === 'ok') cache().removeItem(r.id);
        else if (r.status === 'retry') down = true;
        else cache().dropItem(r.id, r.code || r.status);   // superseded / rejected
      }
      if (down) {
        var err = new Error('KeyDock: 网络中断');
        err.code = 'NETWORK';
        throw err;
      }
    }
  }

  // 一次完整同步：先推队列再拉增量，成功后刷新本地密文缓存。
  function syncNow() {
    if (!vault || vault.state !== 'unlocked') return Promise.resolve(false);
    if (syncing) return syncing;
    syncing = (async function () {
      try {
        // 离线解锁后没有令牌：只探测 NAS 是否恢复。补传需要用户重新输入主密码，
        // 因为令牌与 AuthKey 都不落盘（DESIGN 4.5 方案 A）。
        if (!api.getToken()) {
          try {
            await api.call('GET', '/status', null, { auth: false });
            markOnline();
            cache().noteSuccess();
            var left = cache().pendingCount();
            if (left > 0 && !offlineHintShown) {
              offlineHintShown = true;
              uiToast('已连上 NAS，有离线改动待补传');
            }
          } catch (e) {
            cache().noteFailure();
            markOffline();
          }
          return false;
        }
        await flushQueue();
        await vault.sync();
        saveCacheSnapshot();
        cache().noteSuccess();
        markOnline();
        return true;
      } catch (e) {
        if (e && e.code === 'NETWORK') {
          cache().noteFailure();
          markOffline();
        }
        return false;
      } finally {
        syncing = null;
      }
    })();
    return syncing;
  }

  // ---------- 界面（closed Shadow DOM，隔离页面样式） ----------
  // 顶部细条 + 灵动岛（悬停菜单 / 保存提示 / 未解锁输入 / 结果提示）+ 输入框内小钥匙 + Edge 风格账号下拉。
  // 交互与动效基准：prototype/userscript-ui；closed shadow root，页面脚本读不到其中内容。

  var UI_HOST_ID = 'keydock-ui-host';
  var HIDE_MS = 1200;      // 悬停展开的菜单：鼠标移出后收回
  var NEED_MS = 12000;     // 需要操作（保存提示、未解锁输入）：无操作上限
  var TOAST_MS = 1200;     // 纯结果提示

  var UI_CSS = [
    ':host{all:initial}',
    ':host{--text:#1f2328;--muted:#6b7280;--faint:#9aa1a9;--line:#e4e7eb;--line-strong:#cbd5e1;',
    '--accent:#0f766e;--accent-fg:#ffffff;--hover:rgba(127,127,127,.14);--panel:#ffffff;',
    '--glass:rgba(255,255,255,.82);--glass-line:rgba(255,255,255,.72);',
    '--glass-shadow:0 18px 40px rgba(15,23,42,.20),0 2px 10px rgba(15,23,42,.10);',
    '--shadow-fly:0 10px 30px rgba(15,23,42,.14),0 2px 6px rgba(15,23,42,.08)}',
    '@media (prefers-color-scheme:dark){:host{--text:#e8eaed;--muted:#9aa0a6;--faint:#7b8288;',
    '--line:#262b30;--line-strong:#3a4047;--hover:rgba(255,255,255,.10);--panel:#171a1d;',
    '--glass:rgba(28,31,34,.80);--glass-line:rgba(255,255,255,.10);',
    '--glass-shadow:0 20px 44px rgba(0,0,0,.55),0 2px 10px rgba(0,0,0,.35);',
    '--shadow-fly:0 12px 32px rgba(0,0,0,.55),0 2px 8px rgba(0,0,0,.40)}}',
    'button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;margin:0}',
    'input{font:inherit;margin:0}',
    '.bar{position:fixed;top:0;left:50%;width:80px;height:6px;padding:0;border:0;',
    'border-radius:0 0 8px 8px;',
    'background:linear-gradient(180deg,rgba(15,118,110,.78),rgba(15,118,110,.42));',
    'box-shadow:0 2px 6px rgba(15,23,42,.16);z-index:2147483647;',
    'transform:translateX(-50%) scale(1);',
    'transition:height .18s ease,background .22s ease,opacity .22s ease .14s,',
    'transform .3s cubic-bezier(.22,1,.36,1) .1s}',
    '.bar:hover,.bar:focus-visible{height:8px;outline:none}',
    '.bar.is-locked{background:linear-gradient(180deg,rgba(154,161,169,.62),rgba(154,161,169,.32))}',
    '.bar.bar-dim{opacity:0;transform:translateX(-50%) scale(.4);pointer-events:none;',
    'transition:opacity .12s ease 0s,transform .16s ease 0s}',
    '.bar[hidden]{display:none}',
    // 有未处理的保存提示时，细条右端留一个小圆点，提示可以再次展开。
    '.bar.has-pending::after{content:"";position:absolute;right:6px;top:50%;width:4px;height:4px;',
    'border-radius:50%;background:#fff;transform:translateY(-50%);opacity:.9}',
    // 发现脚本新版本时，细条右端留一个青色圆点（与待保存的白色圆点区分）。
    '.bar.has-update::after{content:"";position:absolute;right:6px;top:50%;width:5px;height:5px;',
    'border-radius:50%;background:#4fd1c5;box-shadow:0 0 6px rgba(79,209,197,.9);transform:translateY(-50%)}',
    '.island.has-update .island-title{font-weight:600}',
    // 独立更新浮条：常驻右下角，不自动消失，只有点「立即更新」或「稍后」才隐藏。
    '.updbar{position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;flex-direction:column;',
    'gap:8px;max-width:280px;padding:10px 12px;border-radius:12px;background:var(--glass);',
    'border:1px solid var(--glass-line);box-shadow:var(--glass-shadow);color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    '-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%)}',
    '.updbar[hidden]{display:none}',
    '.updbar-title{font-size:12px;font-weight:600;line-height:1.35}',
    '.updbar-sub{font-size:11px;color:var(--muted);line-height:1.35}',
    '.updbar-actions{display:flex;gap:6px}',
    '.updbar-btn{height:24px;padding:0 10px;border-radius:8px;background:var(--accent);color:var(--accent-fg);',
    'font-size:11px;font-weight:600}',
    '.updbar-btn:hover{filter:brightness(1.08)}',
    '.updbar-later{height:24px;padding:0 8px;border-radius:8px;font-size:11px;color:var(--muted)}',
    '.updbar-later:hover{background:var(--hover);color:var(--text)}',
    '.island{position:fixed;top:0;left:50%;z-index:2147483646;display:flex;flex-direction:column;',
    'width:264px;max-width:calc(100vw - 24px);padding:3px 5px 3px 7px;border-radius:16px;',
    'background:var(--glass);border:1px solid var(--glass-line);box-shadow:var(--glass-shadow);',
    '-webkit-backdrop-filter:blur(22px) saturate(180%);backdrop-filter:blur(22px) saturate(180%);',
    'color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    'transform:translate(-50%,-6px) scale(.86);transform-origin:top center;',
    'opacity:0;pointer-events:none;',
    'transition:transform .44s cubic-bezier(.22,1,.36,1),opacity .20s ease .06s,',
    'width .34s cubic-bezier(.22,1,.36,1),padding .34s cubic-bezier(.22,1,.36,1)}',
    '.island.show{transform:translate(-50%,0) scale(1);opacity:1;pointer-events:auto}',
    '.island-main{display:flex;align-items:center;gap:7px}',
    '.island.expanded{width:232px}',
    '.island.expanded .island-quick{display:flex}',
    '.island.expanded .island-text{display:none}',
    '.island.save{width:264px}',
    '.island.locked{width:292px}',
    '.island.toast,.island.busy{width:auto;min-width:150px;max-width:264px;padding-left:8px}',
    '.site-badge{width:24px;height:24px;border-radius:7px;flex:none;display:grid;place-items:center;',
    'background:linear-gradient(145deg,#14b8a6,#0f766e);color:#ffffff;font-weight:700;font-size:11px;',
    'box-shadow:inset 0 1px 0 rgba(255,255,255,.35);',
    'transition:width .26s ease,height .26s ease,border-radius .26s ease,font-size .26s ease}',
    '.island.toast .site-badge,.island.busy .site-badge{width:20px;height:20px;border-radius:6px;',
    'font-size:10px}',
    '.island-text{display:flex;flex-direction:column;min-width:0;flex:1}',
    '.island-title{font-size:12px;font-weight:600;line-height:1.25;white-space:normal}',
    '.island-sub{font-size:10px;color:var(--muted);line-height:1.2;overflow:hidden;',
    'text-overflow:ellipsis;white-space:nowrap}',
    '.island-sub:empty{display:none}',
    '.check{display:none;place-items:center;width:16px;height:16px;color:var(--accent);flex:none}',
    '.island.toast .check{display:grid}',
    '.check svg{width:15px;height:15px;stroke:currentColor;stroke-width:2;fill:none;',
    'stroke-linecap:round;stroke-linejoin:round}',
    '.island-actions{display:flex;align-items:center;gap:4px;flex:none}',
    '.island-quick{display:none;align-items:center;gap:2px}',
    '.txt{border:0;background:transparent;color:var(--muted);font-size:11px;padding:2px 4px;',
    'border-radius:6px}',
    '.txt:hover{color:var(--text);background:var(--hover)}',
    '.dot{color:var(--faint);font-size:11px}',
    '.pill{height:22px;padding:0 10px;border-radius:11px;background:var(--accent);',
    'color:var(--accent-fg);font-size:11px;font-weight:600;transition:filter .16s ease}',
    '.pill:hover{filter:brightness(1.08)}',
    '.island.toast .island-actions,.island.toast .island-more,',
    '.island.busy .island-actions,.island.busy .island-more{display:none}',
    '.round{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;',
    'color:var(--muted)}',
    '.round:hover{background:var(--hover);color:var(--text)}',
    '.round svg{width:10px;height:10px;stroke:currentColor;stroke-width:1.6;fill:none;',
    'stroke-linecap:round}',
    '.island-more{display:flex;align-items:center;justify-content:center;gap:4px;font-size:10px;',
    'color:var(--muted);max-height:0;opacity:0;overflow:hidden;',
    'transition:max-height .26s cubic-bezier(.22,1,.36,1),opacity .18s ease,margin-top .26s ease}',
    '.island:hover .island-more,.island:focus-within .island-more{max-height:20px;opacity:1;',
    'margin-top:3px}',
    '.island-more[hidden]{display:none}',
    '.island-more .txt{font-size:10px;padding:1px 3px;border-radius:5px}',
    '.island-lock{display:none;align-items:center;gap:6px;flex:1;min-width:0}',
    '.island.locked .island-lock{display:flex}',
    '.island.locked .island-text{display:none}',
    '.island.locked .island-main{gap:6px}',
    '.island-lock input{flex:1;min-width:0;height:24px;padding:0 8px;font-size:11px;',
    'border:1px solid var(--line-strong);border-radius:8px;background:rgba(127,127,127,.10);',
    'color:var(--text);outline:none}',
    '.island-lock input:focus{border-color:var(--accent);box-shadow:0 0 0 2px rgba(15,118,110,.14)}',
    '.island-lock .pill{height:24px;border-radius:8px;padding:0 9px;flex:none}',
    '.key{position:fixed;z-index:2147483645;width:26px;height:26px;border-radius:50%;display:grid;',
    'place-items:center;color:var(--accent);filter:drop-shadow(0 1px 1px rgba(0,0,0,.18));',
    'transition:background .16s ease,color .16s ease,opacity .16s ease}',
    '.key:hover{background:rgba(127,127,127,.18)}',
    '.key svg{width:16px;height:16px;fill:currentColor;display:block}',
    '.key.is-locked{color:var(--faint);opacity:.75}',
    '.key.is-locked:hover{color:var(--muted);opacity:1}',
    '.key[hidden]{display:none}',
    '.fly{position:fixed;z-index:2147483647;margin:0;inset:auto;min-width:240px;overflow:auto;padding:6px;',
    'background:var(--panel);border:1px solid var(--line);border-radius:12px;',
    'box-shadow:var(--shadow-fly);color:var(--text);',
    'font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;',
    'opacity:0;transform:translateY(-6px) scale(.985);transform-origin:top center;',
    'pointer-events:none;transition:opacity .16s ease,transform .18s cubic-bezier(.22,1,.36,1)}',
    '.fly.open{opacity:1;transform:none;pointer-events:auto}',
    '.fly[hidden]{display:none}',
    '.fly-head{padding:6px 10px 8px;font-size:11px;color:var(--faint)}',
    '.fly-row{display:flex;align-items:center;gap:10px;width:100%;padding:7px 8px;',
    'border-radius:8px;color:var(--text);text-align:left}',
    '.fly-row:hover,.fly-row:focus-visible,.fly-row.active{background:var(--hover);outline:none}',
    '.av{width:28px;height:28px;border-radius:50%;flex:none;display:grid;place-items:center;',
    'background:linear-gradient(145deg,#2dd4bf,#0f766e);color:#ffffff;font-size:12px;font-weight:600}',
    '.row-text{display:flex;flex-direction:column;min-width:0;flex:1}',
    '.row-u{font-size:13px;line-height:1.35;overflow:hidden;text-overflow:ellipsis;',
    'white-space:nowrap}',
    '.row-s{font-size:11px;color:var(--faint);line-height:1.35;overflow:hidden;',
    'text-overflow:ellipsis;white-space:nowrap}',
    '.row-mark{color:var(--faint);opacity:0;transition:opacity .14s ease}',
    '.row-mark svg{width:15px;height:15px;fill:currentColor}',
    '.fly-row:hover .row-mark{opacity:.8}',
    '@media (prefers-reduced-motion:reduce){.island,.fly,.bar,.site-badge{transition:none}}',
    '@media (max-width:440px){.island,.island.locked{width:calc(100vw - 20px)}}'
  ].join('');

  var KEY_SVG = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M12.6 2.6a5 5 0 0 0-4.9 6.1L2.8 13.6a1 1 0 0 0 0 1.4l2.2 2.2a1 1 0 0 0 1.4 0l.9-.9.9.9a1 1 0 0 0 1.4 0l.7-.7a1 1 0 0 0 0-1.4l-.9-.9 1-1a5 5 0 1 0 2.2-10.6Zm1.6 3.6a1.6 1.6 0 1 1-2.3 0 1.6 1.6 0 0 1 2.3 0Z"/></svg>';

  var ui = null;
  var uiState = 'hidden';
  var uiEntry = null;           // 最近一次识别到的登录表单
  var uiHideTimer = null;
  var uiPromptDone = null;      // 未解锁输入的 Promise 完成函数
  var uiLockHover = false;      // 未解锁行：悬停展开（1.2 秒）还是点击打开（12 秒）
  var uiSaveRec = null;         // 待保存的凭据
  var uiSaveExisting = null;    // 同用户名已存在的条目
  var uiSaveHold = false;       // 保存提示已收回但仍保留记录，可从细条召回
  var uiSaveStay = NEED_MS;     // 保存提示停留时长：默认 12 秒，登录成功后 30 秒
  var uiFlyActive = -1;
  var uiFlyRows = [];
  var flyTopOpen = false;       // 下拉是否已进入浏览器 Top Layer
  var flyPopoverBroken = false; // showPopover 不可用或失败时回退到 z-index

  function mk(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text) el.textContent = text;
    return el;
  }

  function badgeChar(name) {
    var s = String(name || '').replace(/^www\./i, '');
    return s ? s.charAt(0).toUpperCase() : '钥';
  }

  function ensureUi() {
    if (ui && ui.host && ui.host.parentNode) return ui;

    var host = document.createElement('div');
    host.id = UI_HOST_ID;
    var sh = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = UI_CSS;
    sh.appendChild(style);

    var bar = mk('button', 'bar');
    bar.type = 'button';
    bar.title = '密钥坞';
    bar.setAttribute('aria-label', '密钥坞');
    bar.setAttribute('aria-expanded', 'false');

    var island = mk('div', 'island');
    island.setAttribute('role', 'status');
    island.setAttribute('aria-live', 'polite');
    var main = mk('div', 'island-main');
    var badge = mk('span', 'site-badge', '钥');
    var check = mk('span', 'check');
    check.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>';
    var text = mk('span', 'island-text');
    var title = mk('span', 'island-title', '');
    var sub = mk('span', 'island-sub', '');
    text.appendChild(title);
    text.appendChild(sub);

    var lockRow = mk('span', 'island-lock');
    var mp = document.createElement('input');
    mp.type = 'password';
    mp.placeholder = '主密码';
    mp.setAttribute('autocomplete', 'off');
    mp.setAttribute('aria-label', '主密码');
    var unlockBtn = mk('button', 'pill', '解锁');
    unlockBtn.type = 'button';
    lockRow.appendChild(mp);
    lockRow.appendChild(unlockBtn);

    var actions = mk('span', 'island-actions');
    var quick = mk('span', 'island-quick');
    var lockBtn = mk('button', 'txt', '锁定');
    lockBtn.type = 'button';
    var syncBtn = mk('button', 'txt', '同步');
    syncBtn.type = 'button';
    quick.appendChild(lockBtn);
    quick.appendChild(mk('span', 'dot', '·'));
    quick.appendChild(syncBtn);
    var saveBtn = mk('button', 'pill', '保存');
    saveBtn.type = 'button';
    var closeBtn = mk('button', 'round');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '关闭');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
    actions.appendChild(quick);
    actions.appendChild(saveBtn);
    actions.appendChild(closeBtn);

    main.appendChild(badge);
    main.appendChild(check);
    main.appendChild(text);
    main.appendChild(lockRow);
    main.appendChild(actions);
    island.appendChild(main);

    var more = mk('div', 'island-more');
    var laterBtn = mk('button', 'txt', '不保存');
    laterBtn.type = 'button';
    var neverBtn = mk('button', 'txt', '此网站永不保存');
    neverBtn.type = 'button';
    more.appendChild(laterBtn);
    more.appendChild(mk('span', 'dot', '·'));
    more.appendChild(neverBtn);
    island.appendChild(more);

    var key = mk('button', 'key');
    key.type = 'button';
    key.title = '用密钥坞填写';
    key.setAttribute('aria-label', '用密钥坞填写');
    key.setAttribute('aria-haspopup', 'listbox');
    key.setAttribute('aria-expanded', 'false');
    key.innerHTML = KEY_SVG;

    var fly = mk('div', 'fly');
    fly.setAttribute('role', 'listbox');
    fly.setAttribute('aria-label', '选择账号');
    fly.hidden = true;

    // 独立更新浮条：不依赖登录框，任何页面发现新版本都能常驻显示。
    var updbar = mk('div', 'updbar');
    updbar.setAttribute('role', 'status');
    updbar.hidden = true;
    var updText = mk('div', 'updbar-title', '');
    var updSub = mk('div', 'updbar-sub', '');
    var updActions = mk('div', 'updbar-actions');
    var updGo = mk('button', 'updbar-btn', '立即更新');
    updGo.type = 'button';
    var updLater = mk('button', 'updbar-later', '稍后');
    updLater.type = 'button';
    updActions.appendChild(updGo);
    updActions.appendChild(updLater);
    updbar.appendChild(updText);
    updbar.appendChild(updSub);
    updbar.appendChild(updActions);

    sh.appendChild(bar);
    sh.appendChild(island);
    sh.appendChild(key);
    sh.appendChild(fly);
    sh.appendChild(updbar);
    (document.body || document.documentElement).appendChild(host);

    ui = {
      host: host, sh: sh, bar: bar, island: island, badge: badge, check: check,
      title: title, sub: sub, lockRow: lockRow, mp: mp, unlockBtn: unlockBtn,
      quick: quick, lockBtn: lockBtn, syncBtn: syncBtn, saveBtn: saveBtn,
      closeBtn: closeBtn, more: more, laterBtn: laterBtn, neverBtn: neverBtn,
      key: key, fly: fly, updbar: updbar, updText: updText, updSub: updSub,
      updGo: updGo, updLater: updLater
    };
    bindUi();
    // UI 创建时按当前状态渲染一次：版本自检可能早于 UI 创建完成，
    // 不补这一次的话细条角标会漏掉，直到用户下次交互才出现。
    refreshUi();
    return ui;
  }

  function bindUi() {
    if (!ui) return;
    ui.bar.addEventListener('mouseenter', expandIsland);
    ui.bar.addEventListener('focus', expandIsland);
    ui.bar.addEventListener('click', expandIsland);
    ui.bar.addEventListener('mouseleave', scheduleHoverHide);
    ui.bar.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expandIsland(); }
    });
    ui.island.addEventListener('mouseenter', holdIsland);
    ui.island.addEventListener('mouseleave', scheduleIslandHide);
    // 展开状态下点岛身直接打开更新页（岛内按钮各自处理点击，不拦截）。
    ui.island.addEventListener('click', function (e) {
      if (!latestVersion || uiState !== 'expanded') return;
      if (e.target && e.target.closest && e.target.closest('button')) return;
      openUpdate();
    });
    ui.key.addEventListener('click', onKeyClick);
    ui.updGo.addEventListener('click', function () { openUpdate(); });
    ui.updLater.addEventListener('click', function () {
      if (latestVersion) {
        try { gmSet(UPDATE_SKIP_KEY, latestVersion); } catch (e) { /* 忽略 */ }
      }
      ui.updbar.hidden = true;
    });
    ui.mp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); submitUnlock(); }
    });
    ui.unlockBtn.addEventListener('click', submitUnlock);
    ui.lockBtn.addEventListener('click', function () {
      lockLocal();
      uiHide();
      refreshUi();
    });
    ui.syncBtn.addEventListener('click', syncFromUi);
    // 点下拉标题/空白区域也收起（账号行自身处理点击），避免面板卡住底下的按钮。
    ui.fly.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('.fly-row')) return;
      closeFly();
    });
    ui.saveBtn.addEventListener('click', doSave);
    ui.closeBtn.addEventListener('click', function () {
      clearPending();                 // 用户主动关闭 = 放弃这次保存，避免每次加载反复弹
      uiSaveRec = null;
      uiSaveExisting = null;
      uiSaveHold = false;
      uiSetState('hidden');
      refreshUi();
    });
    ui.laterBtn.addEventListener('click', doLater);
    ui.neverBtn.addEventListener('click', doNeverSave);
  }

  function uiClearTimers() {
    if (uiHideTimer) { clearTimeout(uiHideTimer); uiHideTimer = null; }
  }

  function uiSetState(next) {
    uiState = next;
    if (!ui) return;
    var open = next !== 'hidden';
    ui.island.classList.toggle('show', open);
    ui.island.classList.toggle('expanded', next === 'expanded');
    ui.island.classList.toggle('locked', next === 'locked');
    ui.island.classList.toggle('save', next === 'save');
    ui.island.classList.toggle('toast', next === 'toast');
    ui.island.classList.toggle('busy', next === 'busy');
    ui.bar.classList.toggle('bar-dim', open);
    ui.bar.setAttribute('aria-expanded', open ? 'true' : 'false');
    ui.saveBtn.hidden = next !== 'save';
    ui.closeBtn.hidden = next !== 'save';
    ui.more.hidden = next !== 'save';
  }

  function uiHide() {
    uiClearTimers();
    if (ui) {
      if (ui.fly && !ui.fly.hidden) closeFly();
      uiSetState('hidden');
    }
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    if (uiPromptDone) finishUnlock(false, null);
  }

  // 结果提示：1.2 秒后自动消失（含「已同步」「已保存」）。
  function uiToast(text) {
    ensureUi();
    uiClearTimers();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    ui.badge.textContent = '钥';
    ui.title.textContent = text;
    ui.sub.textContent = '';
    uiSetState('toast');
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, TOAST_MS);
    refreshUi();
  }

  // 进行中提示：不自动消失，由调用方在结束后切走。
  function uiBusy(text) {
    ensureUi();
    uiClearTimers();
    ui.badge.textContent = '钥';
    ui.title.textContent = text;
    ui.sub.textContent = '';
    uiSetState('busy');
  }

  function scheduleNeedHide() {
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, NEED_MS);
  }

  function holdIsland() {
    if (uiHideTimer) { clearTimeout(uiHideTimer); uiHideTimer = null; }
  }

  // 悬停展开的菜单：鼠标移出 1.2 秒后收回。
  function scheduleHoverHide() {
    if (uiState !== 'expanded' && !(uiState === 'locked' && uiLockHover)) return;
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; uiHide(); }, HIDE_MS);
  }

  function scheduleIslandHide() {
    if (uiState === 'expanded' || (uiState === 'locked' && uiLockHover)) scheduleHoverHide();
    else if (uiState === 'save') scheduleSaveHide();
    else if (uiState === 'locked') scheduleNeedHide();
  }

  function scheduleSaveHide() {
    if (uiHideTimer) clearTimeout(uiHideTimer);
    uiHideTimer = setTimeout(function () { uiHideTimer = null; hideSaveKeep(); }, uiSaveStay);
  }

  // 保存提示到时收回：记录不丢，细条上留待处理圆点，随时可以再展开。
  function hideSaveKeep() {
    uiClearTimers();
    if (ui) uiSetState('hidden');
    uiSaveHold = !!uiSaveRec;
    refreshUi();
  }

  // 从细条或小钥匙召回保存提示。
  function restoreSave() {
    var snap = uiSaveRec;
    if (!snap) return;
    uiSaveHold = false;
    uiSaveRec = null;
    uiSaveExisting = null;
    promptSave(snap, 30000);
  }

  function expandIsland() {
    ensureUi();
    if (uiSaveHold && uiSaveRec) { restoreSave(); return; }   // 有待处理的保存，优先召回
    if (uiState === 'save' || uiState === 'busy') return;    // 保存提示与进行中提示优先
    if (!unlockState()) { unlockFromIsland(false); return; }
    uiClearTimers();
    ui.title.textContent = '';
    ui.sub.textContent = '';
    // 发现新版本时，无论当前站点有没有账号，展开岛都能看到入口并点击更新。
    if (latestVersion) {
      ui.title.textContent = '有新版本 v' + latestVersion;
      ui.sub.textContent = '点这里更新脚本';
    }
    uiSetState('expanded');
  }

  // 岛内输入主密码 → 解锁；输对提示「已解锁」，输错由 ensureData 提示「主密码错误」。
  function unlockFromIsland(keepLong) {
    showUnlockRow(keepLong).then(function (pw) {
      if (!pw) return;
      ensureData(pw).then(function (ok) {
        if (!ok) return;
        autoFill();
      });
    });
  }

  function unlockState() {
    return !!(vault && vault.state === 'unlocked');
  }

  function accountCount() {
    try { return matchingItems().length; } catch (e) { return 0; }
  }

  // 细条与小钥匙：青色＝可用，灰色＝未解锁，无账号且已解锁时都隐藏（有未处理保存时例外）。
  function refreshUi() {
    if (!ui) return;
    var unlocked = unlockState();
    var pending = uiSaveHold && !!uiSaveRec;
    var hide = !uiEntry || (unlocked && accountCount() === 0);
    if (pending) hide = false;               // 待处理的保存要留一个入口
    if (latestVersion && uiEntry) hide = false;   // 有新版本时也留入口，否则单账号站点点不到
    ui.bar.hidden = hide;
    ui.key.hidden = hide;
    ui.bar.classList.toggle('has-pending', pending);
    ui.bar.classList.toggle('has-update', !!latestVersion);
    if (ui.island) ui.island.classList.toggle('has-update', !!latestVersion);
    if (latestVersion) ui.bar.title = '密钥坞 · 有新版本 v' + latestVersion;
    ui.bar.classList.toggle('is-locked', !unlocked);
    ui.key.classList.toggle('is-locked', !unlocked);
    var label = unlocked ? '用密钥坞填写' : '未解锁，点击输入主密码';
    ui.key.title = label;
    ui.key.setAttribute('aria-label', label);
    if (hide && uiState === 'expanded') uiSetState('hidden');
  }

  function setEntry(fields) {
    if (!fields || !fields.password) {
      uiEntry = null;
      refreshUi();
      return;
    }
    ensureUi();
    uiEntry = fields;
    refreshUi();
    repositionKey();
  }

  function repositionKey() {
    if (!ui || !ui.key || !uiEntry) return;
    var el = uiEntry.password;
    if (!el || !el.isConnected) { uiEntry = null; refreshUi(); watchForLoginForm(); return; }
    var rect = el.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 16) { ui.key.style.display = 'none'; return; }
    var size = 26;
    var top = rect.top + (rect.height - size) / 2;
    var left = rect.right - size - 6;
    if (left < rect.left) left = rect.left + 4;
    top = Math.max(2, Math.min(window.innerHeight - size - 2, top));
    left = Math.max(2, Math.min(window.innerWidth - size - 2, left));
    ui.key.style.top = Math.round(top) + 'px';
    ui.key.style.left = Math.round(left) + 'px';
    ui.key.style.display = '';
  }

  // ---------- 未解锁：岛内一行输入主密码 ----------

  function finishUnlock(ok, password) {
    var done = uiPromptDone;
    uiPromptDone = null;
    dialogOpen = false;
    if (done) done(ok ? password : null);
  }

  function submitUnlock() {
    if (!ui) return;
    var password = String(ui.mp.value || '');
    if (!password) {
      try { ui.mp.focus(); } catch (e) { /* 忽略 */ }
      return;
    }
    ui.mp.value = '';
    uiSetState('hidden');
    finishUnlock(true, password);
  }

  function showUnlockRow(keepLong) {
    return new Promise(function (resolve) {
      ensureUi();
      uiClearTimers();
      dialogOpen = true;
      uiPromptDone = resolve;
      uiLockHover = !keepLong;
      ui.mp.value = '';
      ui.badge.textContent = '钥';
      ui.title.textContent = '';
      ui.sub.textContent = '';
      uiSetState('locked');
      if (keepLong) scheduleNeedHide();
      setTimeout(function () {
        try { ui.mp.focus(); } catch (e) { /* 页面可能禁止聚焦 */ }
      }, 30);
    });
  }

  // ---------- 账号下拉（Edge 风格） ----------

  function onKeyClick(e) {
    e.preventDefault();
    e.stopPropagation();
    if (uiSaveHold && uiSaveRec) { restoreSave(); return; }   // 先处理待保存，再走填写
    if (!ui || ui.key.hidden) return;
    var fields = (uiEntry && uiEntry.password && uiEntry.password.isConnected) ? uiEntry : findLoginForm();
    if (!fields) { uiToast('当前页面没有可填写的密码框'); return; }
    setEntry(fields);
    if (!unlockState()) {
      // 未解锁：先在岛内输主密码，解锁成功后接着走填写。
      showUnlockRow(true).then(function (pw) {
        if (!pw) return;
        ensureData(pw).then(function (ok) {
          if (!ok) return;                       // 失败提示由 ensureData 给出
          var fresh = findLoginForm();
          if (!fresh) { uiToast('当前页面没有可填写的密码框'); return; }
          setEntry(fresh);
          var list = [];
          try { list = matchingItems(); } catch (err) { list = []; }
          if (!list.length) { uiToast('此站点在密钥坞里没有匹配的账号'); return; }
          if (list.length === 1) { fillAccount(list[0], fresh); return; }
          openFly(list, fresh);
        });
      });
      return;
    }
    if (!ui.fly.hidden) { closeFly(); return; }
    var items = accountCount() ? matchingItems() : [];
    if (!items.length) { uiToast('此站点在密钥坞里没有匹配的账号'); return; }
    if (items.length === 1) { fillAccount(items[0], fields); return; }
    openFly(items, fields);
  }

  // Top Layer：现代浏览器用 manual popover 把下拉提到所有层叠上下文之上；
  // 不支持或失败时回退到现有 z-index:2147483647。
  function openFlyTop() {
    if (!ui || !ui.fly || flyTopOpen || flyPopoverBroken) return;
    var fly = ui.fly;
    try {
      if (!fly.hasAttribute('popover')) fly.setAttribute('popover', 'manual');
      if (typeof fly.showPopover !== 'function') throw new Error('no popover');
      fly.showPopover();
      flyTopOpen = true;
    } catch (e) {
      flyPopoverBroken = true;
      flyTopOpen = false;
      try { fly.removeAttribute('popover'); } catch (e2) { /* 忽略 */ }
      try { if (typeof fly.hidePopover === 'function') fly.hidePopover(); } catch (e3) { /* 忽略 */ }
    }
  }

  function closeFlyTop() {
    if (!ui || !ui.fly || !flyTopOpen) return;
    flyTopOpen = false;
    try { if (typeof ui.fly.hidePopover === 'function') ui.fly.hidePopover(); } catch (e) { /* 忽略 */ }
  }

  function openFly(items, fields) {
    if (!items || !items.length) return;
    ensureUi();
    var target = fields || uiEntry || findLoginForm();
    if (!target) { uiToast('当前页面没有可填写的密码框'); return; }
    uiEntry = target;
    var fly = ui.fly;
    fly.innerHTML = '';
    fly.appendChild(mk('div', 'fly-head', '选择要填入的账号'));
    uiFlyRows = items.map(function (item) {
      var row = mk('button', 'fly-row');
      row.type = 'button';
      row.setAttribute('role', 'option');
      row.appendChild(mk('span', 'av', badgeChar(item.username)));
      var box = mk('span', 'row-text');
      box.appendChild(mk('span', 'row-u', item.username));
      box.appendChild(mk('span', 'row-s', item.title || keyOf(item.url)));
      row.appendChild(box);
      var mark = mk('span', 'row-mark');
      mark.innerHTML = '<svg viewBox="0 0 20 20"><path d="M16.7 3.3a6 6 0 0 0-8.5 0 6 6 0 0 0-.7 7.6l-4 4a1 1 0 0 0 0 1.4l.6.6a1 1 0 0 0 1.4 0l4-4a6 6 0 0 0 7.2-9.6Zm-2.1 2.1a3 3 0 1 1-4.2 4.2 3 3 0 0 1 4.2-4.2Z"/></svg>';
      row.appendChild(mark);
      row.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeFly();
        fillAccount(item, target);
      });
      row.addEventListener('mouseenter', function () {
        setFlyActive(uiFlyRows.indexOf(row));
      });
      fly.appendChild(row);
      return row;
    });
    fly.hidden = false;
    openFlyTop();
    // 发现新版本时在列表底部加一行入口；点击打开安装地址，由管理器弹安装页。
    if (latestVersion) {
      var up = mk('button', 'fly-row');
      up.type = 'button';
      up.appendChild(mk('span', 'av', '↑'));
      var upText = mk('span', 'row-text');
      upText.appendChild(mk('span', 'row-u', '有新版本 v' + latestVersion));
      upText.appendChild(mk('span', 'row-s', '点击更新脚本'));
      up.appendChild(upText);
      up.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        closeFly();
        openUpdate();
      });
      fly.appendChild(up);
    }
    placeFly(target);
    requestAnimationFrame(function () { if (ui) ui.fly.classList.add('open'); });
    ui.key.setAttribute('aria-expanded', 'true');
    setFlyActive(uiFlyRows.length ? 0 : -1);   // 默认选中第一条，打开后可直接回车填入
  }

  // 下拉定位：默认在密码框下方，但会避让同一表单里的按钮/输入框等可交互元素，
  // 避免像阿里云登录页那样把紧贴密码框的「登录」按钮压住；空间不够时依次尝试
  // 表单下方、密码框上方、表单上方与左右两侧，最后才回退默认位置。
  function placeFly(fields) {
    if (!ui || !fields || !fields.password) return;
    var fly = ui.fly;
    var rect = fields.password.getBoundingClientRect();
    var vw = window.innerWidth;
    var vh = window.innerHeight;
    var margin = 8;
    var gap = 6;
    var width = Math.max(240, Math.round(rect.width + 28));
    if (width > vw - margin * 2) width = Math.max(200, vw - margin * 2);
    fly.style.width = width + 'px';
    fly.style.maxHeight = 'none';
    var natural = fly.offsetHeight || 160;

    var scope = fields.form || scopeOf(fields.password);
    var obstacles = [];
    if (scope && scope !== document.body && scope !== document.documentElement) {
      var list = scope.querySelectorAll('button, input, select, textarea, a[href]');
      for (var i = 0; i < list.length; i++) {
        if (visible(list[i])) obstacles.push(list[i].getBoundingClientRect());
      }
    }
    var sRect = scope && scope.getBoundingClientRect ? scope.getBoundingClientRect() : null;
    var alignLeft = Math.max(margin, Math.min(vw - margin - width, rect.left));
    var cands = [
      { top: rect.bottom + gap, left: alignLeft },
      { top: (sRect ? sRect.bottom : rect.bottom) + gap, left: alignLeft },
      { top: rect.top - gap - natural, left: alignLeft },
      { top: (sRect ? sRect.top : rect.top) - gap - natural, left: alignLeft },
      { top: rect.top, left: rect.right + gap },
      { top: rect.top, left: rect.left - gap - width }
    ];
    var best = null;
    for (var c = 0; c < cands.length; c++) {
      var cd = cands[c];
      var left = Math.max(margin, Math.min(vw - margin - width, cd.left));
      var maxH = vh - margin - cd.top;
      if (cd.top < margin || maxH < 96) continue;
      var h = Math.min(natural, maxH);
      var box = { left: left, top: cd.top, right: left + width, bottom: cd.top + h };
      var overlap = 0;
      for (var k = 0; k < obstacles.length; k++) {
        var o = obstacles[k];
        var ox = Math.min(box.right, o.right) - Math.max(box.left, o.left);
        var oy = Math.min(box.bottom, o.bottom) - Math.max(box.top, o.top);
        if (ox > 0 && oy > 0) overlap += ox * oy;
      }
      if (!best || overlap < best.overlap) {
        best = { left: left, top: cd.top, maxH: maxH, overlap: overlap };
      }
      if (overlap === 0) break;
    }
    if (!best) {
      var top = Math.max(margin, rect.bottom + gap);
      best = { left: alignLeft, top: top, maxH: Math.max(120, vh - margin - top), overlap: 0 };
    }
    fly.style.left = Math.round(best.left) + 'px';
    fly.style.top = Math.round(best.top) + 'px';
    fly.style.maxHeight = Math.max(120, Math.round(best.maxH)) + 'px';
  }

  function closeFly() {
    if (!ui || !ui.fly) return;
    ui.fly.classList.remove('open');
    ui.key.setAttribute('aria-expanded', 'false');
    setFlyActive(-1);
    setTimeout(function () {
      if (ui && ui.fly && !ui.fly.classList.contains('open')) {
        closeFlyTop();
        ui.fly.hidden = true;
      }
    }, 190);
  }

  function setFlyActive(i, focus) {
    uiFlyActive = i;
    for (var k = 0; k < uiFlyRows.length; k++) {
      var row = uiFlyRows[k];
      var on = k === i;
      row.classList.toggle('active', on);
      row.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && focus) { try { row.focus(); } catch (e) { /* 忽略 */ } }
    }
  }

  // ---------- 保存提示（岛内，12 秒无操作收回） ----------

  function doSave() {
    var snap = uiSaveRec;
    var existing = uiSaveExisting;
    if (!snap) { uiSetState('hidden'); return; }
    uiSaveRec = null;
    uiSaveExisting = null;
    uiBusy('正在保存…');
    (async function () {
      try {
        var saved = await vault.saveItem({
          id: existing ? existing.id : undefined,
          url: existing && existing.url ? existing.url : snap.url,
          title: existing && existing.title ? existing.title : (snap.title || hostname()),
          username: snap.username,
          password: snap.password
        });
        clearStep();
        clearPending();
        saveCacheSnapshot();
        refreshUi();
        uiToast(saved && saved.pending ? '已保存到本机' : '已保存');
      } catch (e) {
        uiToast('保存失败');
      }
    })();
  }

  function doLater() {
    clearStep();
    clearPending();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    uiSetState('hidden');
    refreshUi();
  }

  function doNeverSave() {
    var snap = uiSaveRec;
    var base = (snap && snap.base) || siteKey();
    uiSaveRec = null;
    uiSaveExisting = null;
    uiSaveHold = false;
    clearPending();
    (async function () {
      try { await vault.addNeverSave(base); } catch (e) { /* 失败也不影响本次选择 */ }
      clearStep();
      uiToast('已加入永不保存');
    })();
  }

  function promptSave(snap, stayMs) {
    if (!snap || !snap.password) return;
    if (neverSaved(snap.base)) { clearPending(); return; }

    var items = [];
    try { items = matchingItems(snap.base); } catch (e) { items = []; }
    var existing = null;
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].username) === snap.username) { existing = items[i]; break; }
    }
    if (existing && existing.password === snap.password) {    // 完全一致，不打扰
      clearStep();
      clearPending();
      return;
    }

    ensureUi();
    uiClearTimers();
    if (!ui.fly.hidden) closeFly();
    uiSaveRec = snap;
    uiSaveExisting = existing;
    ui.badge.textContent = badgeChar(snap.host || hostname());
    ui.title.textContent = existing ? '更新密码？' : '保存密码？';
    ui.sub.textContent = '';
    ui.saveBtn.textContent = existing ? '更新' : '保存';
    uiSaveHold = false;
    uiSaveStay = stayMs || NEED_MS;
    uiSetState('save');
    scheduleSaveHide();
    refreshUi();
  }

  // ---------- 同步 ----------

  function syncFromUi() {
    if (!unlockState()) { uiToast('请先解锁'); return; }
    if (syncing) { uiBusy('正在同步…'); return; }
    // 离线解锁后没有令牌：先补一次登录（需要主密码），成功后自动补传离线改动。
    if (!api.getToken()) { reloginForSync(); return; }
    uiBusy('正在同步…');
    syncNow().then(function (ok) {
      refreshUi();
      if (ok) { uiToast('已同步'); return; }
      uiToast(online ? '同步未完成' : '离线，稍后自动重试');
    });
  }

  // 岛内「同步」在离线解锁（无令牌）时走这里：输一次主密码换取令牌并补传。
  function reloginForSync() {
    showUnlockRow(true).then(function (pw) {
      if (!pw) return;
      (async function () {
        uiBusy('正在登录…');
        try {
          await vault.unlock(pw, deviceName());
          await saveSession();
          saveCacheSnapshot();
          var ok = await syncNow();
          refreshUi();
          uiToast(ok ? '已补传' : '已登录，补传稍后重试');
        } catch (e) {
          var code = e && e.code;
          uiToast(code === 'AUTH_FAILED' ? '主密码错误'
            : (code === 'NETWORK' ? '连不上 NAS' : '登录失败'));
        }
      })();
    });
  }

  // ---------- 视口变化 ----------

  function onViewportChange() {
    repositionKey();
    if (ui && ui.fly && !ui.fly.hidden && uiEntry) placeFly(uiEntry);
  }

  // 断网时用本机缓存解锁：kdf 参数与 wrappedVK 都在缓存里，主密码只在内存里用。
  // 连续失败 5 次锁 15 分钟，避免离线被无限次猜主密码。
  async function offlineUnlock(pw) {
    var store = cache();
    var until = store.offlineLockedUntil();
    if (until) {
      var lockErr = new Error('离线尝试过多');
      lockErr.code = 'LOCKED';
      lockErr.minutes = Math.max(1, Math.ceil((until - Date.now()) / 60000));
      throw lockErr;
    }
    var material = store.unlockMaterial();
    var snap = store.readCache();
    if (!material || !snap) {
      var noCache = new Error('本机没有离线缓存');
      noCache.code = 'NO_CACHE';
      throw noCache;
    }
    try {
      await vault.unlockOffline(pw, material, snap);
    } catch (e) {
      if (e && e.code === 'AUTH_FAILED') store.noteOfflineFail();
      throw e;
    }
    store.clearOfflineFail();
    // 服务端要求联网时补传离线解锁记录（api_v1.go unlocksOffline）。
    store.enqueueUnlock(Date.now());
    markOffline();
    return true;
  }

  // 保证已解锁且已拉取数据；并发调用复用同一个 Promise。
  function ensureData(password) {
    if (vault && vault.state === 'unlocked') return Promise.resolve(true);
    if (loading) return loading;
    ensureClients();
    loading = (async function () {
      try {
        var pw = password;
        if (!pw) {
          // 先尝试复用本浏览器会话的解锁状态，避免每个标签页都输主密码。
          if (await adoptSession()) {
            refreshUi();
            maybePromptSave();
            return true;
          }
          pw = await showUnlockRow(true);          // 岛内一行输入主密码
          if (!pw) return false;
        }
        uiBusy('正在解锁…');
        var offline = false;
        var hadCache = false;
        try { hadCache = !!cache().readCache(); } catch (e) { hadCache = false; }
        try {
          // 有本地密文快照时不等待同步：解出 VK 就先用缓存，同步放后台。
          await vault.unlock(pw, deviceName(), hadCache ? { skipSync: true } : undefined);
          await saveSession();
          if (hadCache) {
            await hydrateFromCache();
            if (!bgSyncing) bgSyncing = verifyAndSync();
          } else {
            // 拿到新令牌后立即补传离线队列（含离线解锁记录），DESIGN 6.5。
            await syncNow();
          }
        } catch (e) {
          if (!e || e.code !== 'NETWORK') throw e;
          // 网络不可达：改用本地密文缓存离线解锁（DESIGN 4.5 方案 A）。
          await offlineUnlock(pw);
          // 离线解锁也写共享会话（VK + 空令牌），其他标签页可直接用本地缓存填写。
          await saveSession();
          offline = true;
        }
        if (!offline) {
          saveCacheSnapshot();
          markOnline();
        }
        uiSetState('hidden');
        refreshUi();
        uiToast('已解锁');                    // 1.2 秒结果提示；若有保存提示会被它覆盖
        maybePromptSave();
        return true;
      } catch (e) {
        if (!(e && (e.code === 'AUTH_FAILED' || e.code === 'LOCKED' || e.code === 'NO_CACHE'))) {
          lockLocal();
        }
        refreshUi();
        var code = e && e.code;
        var msg = code === 'AUTH_FAILED' ? '主密码错误'
          : (code === 'NETWORK' ? '连不上密钥坞（NAS）'
            : (code === 'LOCKED' ? (e && e.minutes
              ? '尝试过于频繁，请 ' + e.minutes + ' 分钟后再试'
              : '尝试过于频繁，请稍后再试')
              : (code === 'NO_CACHE'
                ? '本机没有缓存，请先连上 NAS 解锁一次'
                : '解锁失败')));
        uiToast(msg);
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
  }

  // 不弹对话框的解锁尝试：仅复用本浏览器会话；失败由调用方显示解锁图标。
  function ensureDataQuiet() {
    if (vault && vault.state === 'unlocked') return Promise.resolve(true);
    if (loading) return loading.then(function (v) { return v === true; });
    if (adopting) return adopting;
    ensureClients();
    adopting = adoptSession().then(function (ok) {
      adopting = null;
      return ok;
    }, function () {
      adopting = null;
      return false;
    });
    return adopting;
  }

  // ---------- 脚本版本自检 ----------

  // 更新源是服务端（@updateURL 指向 KD_PUBLIC_URL 下的 .meta.js），不是 GitHub：
  // 先升级镜像，服务端才会返回新的 @version。每分钟最多检查一次，失败静默。
  var CHECK_KEY = 'kd.updatecheck';
  var CHECK_TTL = 60 * 1000;            // 1 分钟：meta 只有几百字节，新版本发布后尽快能发现
  var UPDATE_SKIP_KEY = 'kd.update.skip';  // 点过「稍后」的版本号，同版本不再弹浮条
  var latestVersion = '';

  function scriptBase() {
    return API_BASE.replace(/\/+$/, '') + '/' + (LAN_MODE ? 'keydock.lan' : 'keydock');
  }

  function versionCmp(a, b) {
    var pa = String(a || '').split('.');
    var pb = String(b || '').split('.');
    for (var i = 0; i < 3; i++) {
      var na = parseInt(pa[i], 10) || 0;
      var nb = parseInt(pb[i], 10) || 0;
      if (na !== nb) return na > nb ? 1 : -1;
    }
    return 0;
  }

  function newerVersion(ver) {
    return !!ver && versionCmp(ver, VERSION) > 0;
  }

  function openUpdate() {
    try { window.open(scriptBase() + '.user.js', '_blank', 'noopener'); } catch (e) { /* 忽略 */ }
  }

  // 用户对该版本点过「稍后」，同版本不再弹更新浮条。
  function updateSkipped(ver) {
    var s = '';
    try { s = gmGet(UPDATE_SKIP_KEY) || ''; } catch (e) { s = ''; }
    return String(s) === String(ver || '');
  }

  // 独立更新浮条：常驻右下角，不自动消失，直到点「立即更新」或「稍后」。
  function showUpdateBar(ver) {
    if (!ver) return;
    ensureUi();
    if (!ui || !ui.updbar) return;
    if (updateSkipped(ver)) { ui.updbar.hidden = true; return; }
    ui.updText.textContent = '密钥坞有新版本 v' + ver;
    ui.updSub.textContent = '点「立即更新」安装新脚本';
    ui.updbar.hidden = false;
    ui.updbar.setAttribute('data-ver', ver);
  }

  function checkUpdate() {
    var rec = null;
    try { rec = JSON.parse(gmGet(CHECK_KEY) || ''); } catch (e) { rec = null; }
    // 脚本刚升级过（记录里的 self 与当前版本不同）就立刻重查，不受节流限制。
    if (rec && rec.at && rec.self === VERSION && Date.now() - rec.at < CHECK_TTL) {
      if (newerVersion(rec.latest)) {
        latestVersion = rec.latest;
        showUpdateBar(rec.latest);
        refreshUi();
      }
      return;
    }
    GM_xmlhttpRequest({
      method: 'GET',
      url: scriptBase() + '.meta.js',
      timeout: REQUEST_TIMEOUT,
      onload: function (res) {
        var m = res && res.responseText ? /@version\s+([0-9][0-9.]*)/.exec(res.responseText) : null;
        var latest = m ? m[1] : '';
        try { gmSet(CHECK_KEY, JSON.stringify({ at: Date.now(), latest: latest, self: VERSION })); } catch (e) { /* 忽略 */ }
        if (!newerVersion(latest)) return;
        latestVersion = latest;
        showUpdateBar(latest);             // 常驻浮条，不自动消失
        refreshUi();                       // 让细条角标与岛内提示立刻生效
      },
      onerror: function () { /* 静默 */ },
      ontimeout: function () { /* 静默 */ }
    });
  }

  // ---------- 站点匹配 ----------

  function itemMatches(item, key) {
    var k = keyOf(item.url);
    if (!k) return false;
    // 只看 host:port，不做主域合并：同一主机的不同端口是不同站点。
    return k === (key || siteKey());
  }

  function matchingItems(key) {
    return vault.items().filter(function (it) {
      return it && it.username && it.password && itemMatches(it, key);
    });
  }

  function neverSaved(key) {
    if (!vault || vault.state !== 'unlocked') return false;
    var b = key || siteKey();
    var list = vault.neverSave();
    // 旧记录只存了主机名，仍按主机兜底。
    return list.some(function (n) { return n.host === b || n.host === hostname(); });
  }

  // ---------- 分步登录（DESIGN 6.3） ----------

  function readStep() {
    var raw = gmGet(STEP_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || o.v !== 1 || !o.base || !o.username) return null;
    if (!o.at || Date.now() - o.at > STEP_TTL || o.at > Date.now() + 5000) {
      gmSet(STEP_KEY, '');
      return null;
    }
    return o;
  }

  function writeStep(username) {
    gmSet(STEP_KEY, JSON.stringify({
      v: 1, base: siteKey(), username: String(username || ''), at: Date.now()
    }));
  }

  function clearStep() {
    gmSet(STEP_KEY, '');
  }

  function stepUsername() {
    var step = readStep();
    if (!step || step.base !== siteKey()) return '';
    return step.username;
  }

  // 只有用户名框（没有可见密码框）的表单，且输入框明显是账号类字段。
  function findUsernameOnlyForm() {
    var pwds = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < pwds.length; i++) {
      if (visible(pwds[i])) return null;
    }
    var list = [];
    var all = document.querySelectorAll('input');
    for (var j = 0; j < all.length; j++) {
      var type = String(all[j].type || 'text').toLowerCase();
      if ((type === 'text' || type === 'email' || type === 'tel') && visible(all[j])) {
        list.push(all[j]);
      }
    }
    if (list.length !== 1) return null;
    var input = list[0];
    var form = input.form || input.closest('form');
    if (!form) return null;
    var ac = String(input.getAttribute('autocomplete') || '').toLowerCase();
    var name = String(input.getAttribute('name') || '').toLowerCase() + ' ' +
      String(input.id || '').toLowerCase();
    if (ac !== 'username' && ac !== 'email' && !/user|login|account|email|phone|mail|mobile/.test(name)) {
      return null;
    }
    return { form: form, username: input };
  }

  function captureStep(target) {
    var form = target && (target.form || (target.closest ? target.closest('form') : null));
    if (!form) return false;
    var fields = findUsernameOnlyForm();
    if (!fields || fields.form !== form) return false;
    var value = String(fields.username.value || '').trim();
    if (!value || value.length > 120) return false;
    writeStep(value);
    return true;
  }

  function applyStepUsername(fields) {
    if (!fields || !fields.username) return false;
    if (String(fields.username.value || '').trim()) return false;
    var name = stepUsername();
    if (!name) return false;
    return fillValue(fields.username, name);
  }

  // ---------- 表单识别与填写 ----------

  function visible(el) {
    if (!el || el.disabled || el.type === 'hidden' || el.readOnly) return false;
    var style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
    var rect = el.getBoundingClientRect();
    if (rect.width > 1 && rect.height > 1) return true;
    // 后台标签页或尚未参与布局时 rect 为 0，退回样式尺寸判断，避免整页识别失效。
    if (rect.width > 1 || rect.height > 1) return false;
    return !!(el.offsetWidth > 1 && el.offsetHeight > 1 && el.getClientRects().length);
  }

  function textInputsIn(scope) {
    var list = [];
    var nodes = scope.querySelectorAll('input');
    for (var i = 0; i < nodes.length; i++) {
      var type = String(nodes[i].type || 'text').toLowerCase();
      if ((type === 'text' || type === 'email' || type === 'tel') && visible(nodes[i])) {
        list.push(nodes[i]);
      }
    }
    return list;
  }

  // 注册、改密、找回密码里的密码框：不作为登录入口。
  function isNonLoginPassword(pw) {
    var ac = String(pw.getAttribute('autocomplete') || '').toLowerCase();
    if (ac === 'new-password') return true;
    var name = String(pw.getAttribute('name') || '').toLowerCase();
    var id = String(pw.id || '').toLowerCase();
    return /confirm|repass|repeat|newpass|new_password|newpwd/.test(name) ||
      /confirm|repass|repeat|newpass|new_password|newpwd/.test(id);
  }

  // 登录密码框打分：分越高越像“当前密码”登录框，用于多密码框页面的挑选。
  // 登录字样只做加分，不作为单独触发条件。
  function passwordScore(form, password) {
    var score = 0;
    var ac = String(password.getAttribute('autocomplete') || '').toLowerCase();
    if (ac === 'current-password') score += 6;
    var name = String(password.getAttribute('name') || '').toLowerCase();
    if (/^(password|passwd|pwd|pass)$/.test(name)) score += 4;
    if (isNonLoginPassword(password)) score -= 6;
    // 同一容器出现第二个可见密码框（确认密码）通常是注册或改密页。
    var pwAll = form.querySelectorAll('input[type="password"]');
    var pwVisible = 0;
    for (var i = 0; i < pwAll.length; i++) { if (visible(pwAll[i])) pwVisible++; }
    if (pwVisible > 1) score -= 5;
    if (form.querySelector('input[type="submit"], button[type="submit"]')) score += 2;
    // 容器内出现“登录/登入/Login”等字样时加分（body 级容器不算，避免页头链接误导）。
    if (form !== document.body) {
      var words = String(form.textContent || '').slice(0, 400).toLowerCase();
      if (/登录|登入|登陆|log ?in|sign ?in/.test(words)) score += 3;
      if (/注册|找回密码|重置密码|忘记密码|sign ?up|register|forgot|reset/.test(words)) score -= 4;
    }
    var inputs = form.querySelectorAll('input').length;
    score -= Math.min(inputs, 12) * 0.1;      // 字段越多越不像登录框
    if (textInputsIn(form).length >= 1) score += 2;
    return score;
  }

  // 密码框所属的作用域：优先 form；无 form 的页面（Layui/若依等 AJAX 登录）
  // 向上找最近的、含文本输入框的容器，最多 6 层，兜底整个 body。
  function scopeOf(pw) {
    var f = pw.form || pw.closest('form');
    if (f) return f;
    var node = pw.parentElement;
    var depth = 0;
    while (node && node !== document.body && depth < 6) {
      if (node.querySelector('input[type="text"], input[type="email"], input[type="tel"]')) return node;
      node = node.parentElement;
      depth++;
    }
    return document.body;
  }

  // 返回 {form, username, password}；识别不出登录表单时返回 null。
  function findLoginForm() {
    var pwds = [];
    var all = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < all.length; i++) {
      if (visible(all[i])) pwds.push(all[i]);
    }
    if (!pwds.length) return null;

    // 多个密码框（注册、找回密码、改密）不直接放弃，按登录特征打分后取最高的一个。
    var best = null;
    for (var j = 0; j < pwds.length; j++) {
      var pw = pwds[j];
      var f = scopeOf(pw);
      if (!f) continue;
      if (isNonLoginPassword(pw)) continue;
      var ac = String(pw.getAttribute('autocomplete') || '').toLowerCase();
      if (ac === 'new-password') continue;
      var score = passwordScore(f, pw);
      if (!best || score > best.score) best = { form: f, password: pw, score: score };
    }
    if (!best) return null;
    var password = best.password;
    var form = best.form;

    var texts = textInputsIn(form).filter(function (el) { return el !== password; });
    // 密码框之后通常没有用户名；只取密码框之前的候选。
    var before = texts.filter(function (el) {
      return !!(password.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_PRECEDING);
    });
    var pool = before.length ? before : texts;

    var scored = pool.map(function (el) {
      var name = String(el.getAttribute('name') || '').toLowerCase();
      var id = String(el.id || '').toLowerCase();
      var ac = String(el.getAttribute('autocomplete') || '').toLowerCase();
      var score = 0;
      if (ac === 'username' || ac === 'email') score += 5;
      if (/user|login|account|email|phone|mail/.test(name) || /user|login|account|email|phone|mail/.test(id)) score += 4;
      if (String(el.type).toLowerCase() === 'email') score += 2;
      return { el: el, score: score };
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    // 没有像用户名的输入框时只填密码，不猜账号，避免填错位置。
    var username = scored.length && scored[0].score > 0 ? scored[0].el : null;
    if (username && username === password) username = null;
    return { form: form, username: username, password: password };
  }

  // 识别不到登录表单时持续观察：密码框常在点击后才渲染（弹窗登录）。
  // MutationObserver 合并变化 + 2 秒轮询兜底；识别到即停，入口消失后再次武装。
  var watchTimer = null;
  var watchObserver = null;
  var watchTick = null;

  function stopWatchForm() {
    if (watchTimer) { clearInterval(watchTimer); watchTimer = null; }
    if (watchTick) { clearTimeout(watchTick); watchTick = null; }
    if (watchObserver) { watchObserver.disconnect(); watchObserver = null; }
  }

  function watchForLoginForm() {
    if (uiEntry || watchObserver) return;
    var probe = function () {
      if (document.hidden) return;            // 后台标签页没有布局尺寸，等回前台再试
      if (!findLoginForm()) return;
      stopWatchForm();
      autoFill();
    };
    watchTimer = setInterval(probe, 2000);
    try {
      watchObserver = new MutationObserver(function () {
        if (watchTick) return;
        watchTick = setTimeout(function () { watchTick = null; probe(); }, 400);
      });
      watchObserver.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { watchObserver = null; }
  }

  function fillValue(input, value) {
    var desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
    if (!desc || typeof desc.set !== 'function') return false;
    desc.set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }

  // 只填不提交；不改页面样式、不弹「已填写」提示。
  function fillAccount(account, ready) {
    var fields = ready || findLoginForm();
    if (!fields) { uiToast('当前页面没有可填写的密码框'); return false; }
    var ok = true;
    if (fields.username && account.username) {
      ok = fillValue(fields.username, account.username) && ok;
    }
    ok = fillValue(fields.password, account.password) && ok;
    if (!ok) uiToast('无法写入该输入框，已放弃填写');
    return ok;
  }

  // 自动填写：HTTPS 顶层页、或与顶层同主域的 iframe（DESIGN 6.3 / 4.8）。
  var autoFillRunning = false;

  async function autoFill() {
    if (autoFillRunning) return;
    autoFillRunning = true;
    try {
      var fields = findLoginForm();
      setEntry(fields);                      // 细条与小钥匙只在识别到登录表单时出现
      if (!fields) { watchForLoginForm(); return; }
      stopWatchForm();
      // HTTP 页面与跨主域 iframe 只留入口，点小钥匙后才解锁与填写（DESIGN 4.10 / 6.3）。
      if (!canAutoFillHere()) return;

      var ok = await ensureDataQuiet();
      if (!ok) { refreshUi(); return; }       // 未解锁：只留灰色入口
      refreshUi();
      if (neverSaved()) return;

      applyStepUsername(fields);
      var items = [];
      try { items = matchingItems(); } catch (e) { items = []; }
      if (!items.length) return;
      if (items.length === 1) {
        fillAccount(items[0], fields);
        return;
      }
      // 多个账号时不自动展开下拉，避免一进页面就盖住登录按钮；由用户点小钥匙选择。
    } finally {
      autoFillRunning = false;
    }
  }

  // ---------- 保存提示（跨页面暂存 10 分钟，DESIGN 6.2） ----------

  // 本次页面已提示过的待保存记录时间戳：同一份记录只弹一次，避免反复打扰。
  var pendingShownAt = 0;

  function readPending() {
    var raw = gmGet(PENDING_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { clearPending(); return null; }
    if (!o || o.v !== 1 || !o.base || !o.password) { clearPending(); return null; }
    if (!o.at || Date.now() - o.at > PENDING_TTL || o.at > Date.now() + 5000) {
      clearPending();
      return null;
    }
    return o;
  }

  function writePending(rec) {
    gmSet(PENDING_KEY, JSON.stringify({
      v: 1, base: rec.base, host: rec.host, title: rec.title, url: rec.url,
      username: rec.username, password: rec.password, at: Date.now()
    }));
  }

  function clearPending() {
    gmSet(PENDING_KEY, '');
  }

  function captureFromEvent(target) {
    var fields = findLoginForm();
    var form = null;
    var user = '';
    var pass = '';
    if (fields && fields.password) {
      form = fields.form;
      var inScope = !form || form === target
        || (form.contains && target && form.contains(target));
      if (!inScope) return;
      user = fields.username ? String(fields.username.value || '') : '';
      pass = String(fields.password.value || '');
    } else {
      // 提交瞬间表单结构可能已变化（密码框被清空/重建）：退回到事件目标所在容器直接取值。
      var scope = target && (target.form || (target.closest ? target.closest('form') : null));
      if (!scope || !scope.querySelector) return;
      var pw = scope.querySelector('input[type="password"]');
      if (!pw) return;
      pass = String(pw.value || '');
      var un = scope.querySelector('input[type="text"], input[type="email"], input[type="tel"]');
      user = un ? String(un.value || '') : '';
    }
    if (!pass) return;
    if (!user) user = stepUsername();   // 分步登录：用户名来自上一页
    writePending({
      base: siteKey(),
      host: hostname(),
      title: document.title || hostname(),
      url: location.origin + location.pathname,
      username: user,
      password: pass
    });
  }

  function maybePromptSave() {
    if (dialogOpen) return;                        // 解锁对话框打开时先让路，稍后由解锁流程触发
    if (!vault || vault.state !== 'unlocked') return; // 锁定时保留待保存记录
    var rec = readPending();
    if (!rec) return;
    if (pendingShownAt === rec.at) return;         // 同一份记录本页只弹一次
    pendingShownAt = rec.at;
    // 关键：这里不再 clearPending()。提示出现后页面可能马上跳转，记录要留给新页面接着弹；
    // 只有用户点了「保存 / 不保存 / 永不保存 / 关闭」才清除（v1.2.1）。
    promptSave(rec, findLoginForm() ? NEED_MS : 30000);
  }

  function onDocumentSubmit(e) {
    captureFromEvent(e.target);
    captureStep(e.target);
    setTimeout(maybePromptSave, 700);
  }

  function onClickCapture(e) {
    var el = e.target;
    if (!el || !el.closest) return;
    if (ui && el === ui.host) return;                       // 点到密钥坞自己的界面
    if (ui && ui.fly && !ui.fly.hidden) { closeFly(); return; }
    var btn = el.closest('button, input[type="submit"], input[type="button"]');
    if (!btn) return;
    captureFromEvent(btn);
    captureStep(btn);
    setTimeout(maybePromptSave, 700);
  }

  function onKeydownCapture(e) {
    if (e.key === 'Escape') {
      if (ui && ui.fly && !ui.fly.hidden) { closeFly(); return; }
      if (uiState !== 'hidden') uiHide();
      return;
    }
    if (ui && ui.fly && !ui.fly.hidden) {                  // 下拉键盘导航
      if (!uiFlyRows.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setFlyActive((uiFlyActive + 1) % uiFlyRows.length, true);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setFlyActive((uiFlyActive - 1 + uiFlyRows.length) % uiFlyRows.length, true);
        return;
      }
      if (e.key === 'Enter' && uiFlyActive >= 0) {
        e.preventDefault();
        uiFlyRows[uiFlyActive].click();
        return;
      }
      if (e.key >= '1' && e.key <= '9') {
        var idx = Number(e.key) - 1;
        if (idx < uiFlyRows.length) {
          e.preventDefault();
          uiFlyRows[idx].click();
        }
        return;
      }
      return;
    }
    // 密码框聚焦时按 ↓：打开多账号选择（单账号直接填入）；下拉已打开时 ↓ 由上面处理。
    if (e.key === 'ArrowDown') {
      var t = e.target;
      if (t && t.tagName === 'INPUT' && String(t.type || '').toLowerCase() === 'password') {
        var onlyFields = findLoginForm();
        if (onlyFields && onlyFields.password === t) {
          if (uiSaveHold && uiSaveRec) return;
          e.preventDefault();
          ensureUi();
          if (ui && !ui.key.hidden) onKeyClick({ preventDefault: function () {}, stopPropagation: function () {} });
          return;
        }
      }
    }
    if (e.key !== 'Enter') return;
    captureFromEvent(e.target);
    captureStep(e.target);
    setTimeout(maybePromptSave, 700);
  }

  // 页面跳转后：新页面检查是否有本站待保存凭据。
  async function appearPending() {
    if (!readPending()) return;
    var ok = await ensureDataQuiet();
    if (!ok) return;
    maybePromptSave();
  }

  // ---------- 跨标签页复用（同一个浏览器只输一次主密码） ----------

  var sessionAt = 0;

  // 别的标签页写入新会话后，本页自动复用并重新识别表单。
  function adoptForeignSession() {
    if (vault && vault.state === 'unlocked') return;
    ensureDataQuiet().then(function (ok) {
      if (!ok) return;
      refreshUi();
      autoFill();
    });
  }

  // 原生变更通知优先，轮询兜底（管理器不支持监听时）。
  function watchSession() {
    var cur = readSession();
    sessionAt = cur ? (cur.at || 0) : 0;
    if (typeof GM_addValueChangeListener === 'function') {
      try {
        GM_addValueChangeListener(SESSION_KEY, function (name, oldValue, newValue, remote) {
          if (!remote) return;
          var s = null;
          try { s = JSON.parse(String(newValue || 'null')); } catch (e) { s = null; }
          if (!s || !s.vk) return;
          if (s.at && s.at === sessionAt) return;
          sessionAt = s.at || 0;
          adoptForeignSession();
        });
      } catch (e) { /* 忽略：交给下面的轮询 */ }
    }
    setInterval(function () {
      if (document.hidden) return;
      if (vault && vault.state === 'unlocked') return;
      var s = readSession();
      if (!s) return;
      if (s.at && s.at === sessionAt) return;
      sessionAt = s.at || 0;
      adoptForeignSession();
    }, 4000);
  }

  // ---------- 初始化 ----------

  function boot() {
    ensureClients();
    document.addEventListener('submit', onDocumentSubmit, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeydownCapture, true);
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange, true);
    // 标签切回前台：先补一次表单识别（后台标签页没有布局尺寸，识别会失败），再按需重试同步。
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) return;
      // 切回前台先静默复用同浏览器的解锁状态：Edge 等浏览器会节流后台标签的定时器，
      // 只靠 watchSession 的轮询会让人误以为「每个标签页都要输主密码」（v1.2.3）。
      if (!(vault && vault.state === 'unlocked')) adoptForeignSession();
      setTimeout(autoFill, 200);
      if (online) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      syncNow();
    });

    // 单页应用路由变化后重试识别。
    setInterval(function () {
      if (uiEntry) repositionKey();
      if (location.href === lastHref) return;
      lastHref = location.href;
      pendingShownAt = 0;                 // 路由变了，允许同一份待保存记录再提示一次
      if (uiState === 'save' || uiSaveHold) {
        // AJAX/单页登录常在这里改 URL：不能连带清掉保存提示，重新呈现即可（v1.2.2）。
        setTimeout(maybePromptSave, 400);
      } else {
        uiHide();
      }
      setTimeout(autoFill, 600);
    }, 1500);

    // 新标签页打开时先静默复用同浏览器的解锁状态，避免一进来显示灰钥匙（v1.2.3）。
    if (!(vault && vault.state === 'unlocked')) {
      setTimeout(function () { adoptForeignSession(); }, 0);
    }
    setTimeout(autoFill, 300);
    setTimeout(autoFill, 1800);
    setTimeout(watchForLoginForm, 2500);     // 懒加载或浮层登录表单的兜底识别
    // 页面一跳转就先把上一页留下的保存提示接上（v1.2.1：document-end 注入 + 立即恢复），
    // 900ms 的那次兜底用于首次会话复用还没完成的场景。
    appearPending();
    setTimeout(appearPending, 900);
    setTimeout(checkUpdate, 4000);           // 版本自检：每分钟最多一次，失败静默；发现新版本弹常驻浮条
    watchSession();                          // 其他标签页解锁后自动复用
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
