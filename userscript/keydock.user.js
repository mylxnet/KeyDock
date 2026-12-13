// ==UserScript==
// @name         密钥坞 KeyDock
// @namespace    keydock
// @version      __KD_VERSION__
// @description  在网页登录时用密钥坞密码库填写账号密码；数据端到端加密，解锁与解密只在本机进行，不自动提交
// @author       Mr lin
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      __KD_HOST__
// @downloadURL  __KD_PUBLIC_URL__/keydock.user.js
// @updateURL    __KD_PUBLIC_URL__/keydock.meta.js
// @run-at       document-idle
// ==/UserScript==

// __KEYDOCK_BUNDLED_MODULES__

(function () {
  'use strict';

  var API_BASE = '__KD_PUBLIC_URL__';
  var VERSION = '__KD_VERSION__';
  var DEVICE_KEY = 'keydock.device';
  // 本浏览器会话内共享的解锁状态（VK + 令牌）；浏览器关闭后由 kd_sess 判定作废。
  var SESSION_KEY = 'kd.session';
  // 待保存凭据：提交后 60 秒内跨页面有效（DESIGN 6.2）。
  var PENDING_KEY = 'kd.pending';
  // 分步登录第一步的用户名：5 分钟内有效（DESIGN 6.3）。
  var STEP_KEY = 'kd.step';
  var PENDING_TTL = 60000;
  var STEP_TTL = 5 * 60 * 1000;
  // 请求超时 5 秒判离线（DESIGN 6.5 / PROJECT 8）。
  var REQUEST_TIMEOUT = 5000;
  var TEST_PASSWORD = 'test-master-123';
  var PANEL_HOST_ID = 'keydock-panel-host';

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
  var panel = null;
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

  function isSecure() {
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
            resolve(data);
          },
          onerror: function () { resolve(null); },
          ontimeout: function () { resolve(null); },
          onabort: function () { resolve(null); }
        });
      } catch (e) { resolve(null); }
    });
  }

  function ensureClients() {
    if (vault) return;
    api = API.create({
      baseURL: API_BASE,
      deviceId: deviceId(),
      fetch: gmFetch,
      timeout: REQUEST_TIMEOUT,
      getToken: function () { return apiToken; },
      setToken: function (v) { apiToken = v || ''; },
      onUnauthorized: function () { lockLocal(); }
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

  function lockLocal() {
    apiToken = '';
    if (vault) vault.lock();
    clearSession();
  }

  // ---------- 本浏览器会话共享（DESIGN 4.5 方案 A） ----------

  function readSession() {
    var raw = gmGet(SESSION_KEY);
    if (!raw) return null;
    var o = null;
    try { o = JSON.parse(raw); } catch (e) { return null; }
    if (!o || o.v !== 1) return null;
    if (typeof o.token !== 'string' || !o.token || typeof o.vk !== 'string' || !o.vk) return null;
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
    gmSet(SESSION_KEY, JSON.stringify({
      v: 1, token: api.getToken(), vk: vk, at: Date.now()
    }));
    await gmStatus();
  }

  // 复用同浏览器会话的解锁状态；浏览器重开（sess=new）或校验失败时清掉缓存。
  async function adoptSession() {
    var sess = readSession();
    if (!sess) return false;
    var status = await gmStatus();
    if (!status || status.sess !== 'kept') { clearSession(); return false; }
    try {
      api.setToken(sess.token);
      vault.resumeVK(sess.vk);
      await vault.sync();
      saveCacheSnapshot();
      markOnline();
      return true;
    } catch (e) {
      lockLocal();
      return false;
    }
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
              showMessage('已连上 NAS。还有 ' + left
                + ' 条离线改动待上传：点「密钥坞：解锁」输入主密码即可补传。');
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

  var PANEL_CSS = [
    ':host{all:initial}',
    '.box{position:fixed;z-index:2147483647;top:16px;right:16px;width:min(360px,calc(100vw - 32px));',
    'max-height:80vh;overflow:auto;box-sizing:border-box;padding:14px;border:1px solid #94a3b8;',
    'border-radius:10px;background:#ffffff;color:#0f172a;box-shadow:0 8px 32px rgba(15,23,42,.18);',
    'font:14px/1.55 system-ui,"Microsoft YaHei",sans-serif}',
    '.t{display:block;margin:0 0 8px;font-weight:600;font-size:14px}',
    '.m{display:block;margin:0 0 10px;color:#475569;font-size:13px;word-break:break-all;white-space:pre-line}',
    '.e{display:block;margin:0 0 10px;color:#b91c1c;font-size:13px}',
    'button{display:block;width:100%;margin:6px 0 0;padding:9px 10px;border:1px solid #94a3b8;',
    'border-radius:6px;background:#ffffff;color:#0f172a;text-align:left;cursor:pointer;',
    'font:14px system-ui,"Microsoft YaHei",sans-serif}',
    'button:hover{background:#f1f5f9}',
    'button.primary{background:#0f766e;border-color:#0f766e;color:#ffffff}',
    'button.primary:hover{background:#115e59}',
    'input{box-sizing:border-box;width:100%;margin:0 0 10px;padding:9px 10px;border:1px solid #94a3b8;',
    'border-radius:6px;background:#ffffff;color:#0f172a;font:14px system-ui,"Microsoft YaHei",sans-serif}',
    '.launcher{position:fixed;z-index:2147483646;right:16px;bottom:16px;width:auto;margin:0;',
    'padding:9px 14px;border:1px solid #0f766e;border-radius:8px;background:#0f766e;color:#ffffff;',
    'cursor:pointer;font:13px system-ui,"Microsoft YaHei",sans-serif}',
    '.keyicon{position:fixed;z-index:2147483645;width:22px;height:22px;margin:0;padding:0;',
    'border:1px solid #0f766e;border-radius:5px;background:#ffffff;color:#0f766e;',
    'text-align:center;line-height:20px;cursor:pointer;font:12px system-ui,"Microsoft YaHei",sans-serif;',
    'box-shadow:0 1px 4px rgba(15,23,42,.22)}',
    '.keyicon:hover{background:#0f766e;color:#ffffff}'
  ].join('');

  function closePanel() {
    if (panel && panel.host && panel.host.parentNode) panel.host.parentNode.removeChild(panel.host);
    panel = null;
  }

  // 打开面板；sh 为 closed shadow root，页面脚本无法读取其中内容。
  function openPanel() {
    closePanel();
    var host = document.createElement('div');
    host.id = PANEL_HOST_ID;
    var sh = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = PANEL_CSS;
    sh.appendChild(style);
    var box = document.createElement('div');
    box.className = 'box';
    sh.appendChild(box);
    (document.body || document.documentElement).appendChild(host);
    panel = { host: host, sh: sh, box: box };
    return panel;
  }

  function addText(box, cls, text) {
    var node = document.createElement('span');
    node.className = cls;
    node.textContent = text;
    box.appendChild(node);
    return node;
  }

  function addButton(box, text, handler, primary) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = text;
    if (primary) btn.className = 'primary';
    btn.addEventListener('click', function () {
      try { handler(btn); } catch (e) { /* 页面异常不外泄 */ }
    });
    box.appendChild(btn);
    return btn;
  }

  // HTTP 页面与跨主域 iframe：右下角入口，点击后才解锁与填写。
  var launcher = null;
  function showLauncher() {
    if (launcher && launcher.parentNode) return;
    var host = document.createElement('div');
    var sh = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = PANEL_CSS;
    sh.appendChild(style);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'launcher';
    btn.textContent = '密钥坞';
    btn.addEventListener('click', function () {
      startFillFlow(true);
    });
    sh.appendChild(btn);
    (document.body || document.documentElement).appendChild(host);
    launcher = host;
  }

  // 未解锁时在密码框旁显示的小图标（DESIGN 6.3）。
  var fieldIcon = null;

  function hideFieldIcon() {
    if (fieldIcon && fieldIcon.host && fieldIcon.host.parentNode) {
      fieldIcon.host.parentNode.removeChild(fieldIcon.host);
    }
    fieldIcon = null;
  }

  function repositionFieldIcon() {
    if (!fieldIcon) return;
    var el = fieldIcon.target;
    if (!el || !el.isConnected) { hideFieldIcon(); return; }
    var rect = el.getBoundingClientRect();
    if (rect.width < 32 || rect.height < 16) { hideFieldIcon(); return; }
    var size = 22;
    var top = rect.top + (rect.height - size) / 2;
    var left = rect.right - size - 4;
    if (left < rect.left) left = rect.left + 4;
    top = Math.max(2, Math.min(window.innerHeight - size - 2, top));
    left = Math.max(2, Math.min(window.innerWidth - size - 2, left));
    fieldIcon.btn.style.top = Math.round(top) + 'px';
    fieldIcon.btn.style.left = Math.round(left) + 'px';
  }

  function showFieldIcon(fields) {
    var target = fields && fields.password;
    if (!target) return;
    if (!target.isConnected) return;
    if (fieldIcon && fieldIcon.target === target) { repositionFieldIcon(); return; }
    hideFieldIcon();
    var host = document.createElement('div');
    var sh = host.attachShadow({ mode: 'closed' });
    var style = document.createElement('style');
    style.textContent = PANEL_CSS;
    sh.appendChild(style);
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'keyicon';
    btn.textContent = '钥';
    btn.title = '用密钥坞填写';
    btn.addEventListener('click', function () {
      hideFieldIcon();
      startFillFlow(true);
    });
    sh.appendChild(btn);
    (document.body || document.documentElement).appendChild(host);
    fieldIcon = { host: host, btn: btn, target: target };
    repositionFieldIcon();
  }

  // ---------- 解锁 ----------

  var unlockedPromptCancel = null;

  function showUnlockDialog(reason) {
    return new Promise(function (resolve) {
      var p = openPanel();
      addText(p.box, 't', '解锁密钥坞');
      if (reason) addText(p.box, 'm', reason);
      var input = document.createElement('input');
      input.type = 'password';
      input.autocomplete = 'current-password';
      input.placeholder = '主密码';
      p.box.appendChild(input);
      var errBox = addText(p.box, 'e', '');
      var done = false;
      dialogOpen = true;

      function finish(ok, value) {
        if (done) return;
        done = true;
        dialogOpen = false;
        unlockedPromptCancel = null;
        closePanel();
        resolve(ok ? value : null);
      }

      // 供「测试：用测试主密码解锁」中断等待中的对话框。
      unlockedPromptCancel = function () { finish(false, null); };

      function submit() {
        var pw = input.value;
        if (!pw) { errBox.textContent = '请输入主密码'; return; }
        input.value = '';
        finish(true, pw);
      }

      addButton(p.box, '解锁', submit, true);
      addButton(p.box, '取消', function () { finish(false, null); });
      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      setTimeout(function () { try { input.focus(); } catch (e) { /* 忽略 */ } }, 30);
    });
  }

  function showMessage(text) {
    var p = openPanel();
    addText(p.box, 'm', text);
    addButton(p.box, '知道了', closePanel, true);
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
            hideFieldIcon();
            maybePromptSave();
            return true;
          }
          pw = await showUnlockDialog('解锁后才能读取本机解密出的账号；主密码不会离开这台电脑。');
          if (!pw) return false;
        }
        var p = openPanel();
        addText(p.box, 'm', '正在解锁…（连不上 NAS 时改用本机缓存）');
        var offline = false;
        try {
          await vault.unlock(pw, deviceName()); // unlock 内部已包含一次 sync
          await saveSession();
          // 拿到新令牌后立即补传离线队列（含离线解锁记录），DESIGN 6.5。
          await syncNow();
        } catch (e) {
          if (!e || e.code !== 'NETWORK') throw e;
          // 网络不可达：改用本地密文缓存离线解锁（DESIGN 4.5 方案 A）。
          await offlineUnlock(pw);
          offline = true;
        }
        if (offline) {
          closePanel();
        } else {
          saveCacheSnapshot();
          markOnline();
          closePanel();
        }
        hideFieldIcon();
        maybePromptSave();
        return true;
      } catch (e) {
        closePanel();
        if (!(e && (e.code === 'AUTH_FAILED' || e.code === 'LOCKED' || e.code === 'NO_CACHE'))) {
          lockLocal();
        }
        var code = e && e.code;
        var msg = code === 'AUTH_FAILED' ? '主密码错误'
          : (code === 'NETWORK' ? '无法连接密钥坞（NAS）'
            : (code === 'LOCKED' ? (e && e.minutes
              ? '尝试过于频繁，请 ' + e.minutes + ' 分钟后再试'
              : '尝试过于频繁，请稍后再试')
              : (code === 'NO_CACHE'
                ? '本机还没有可用缓存，请先连上 NAS 解锁一次'
                : '解锁失败')));
        showMessage(msg + '；未读取或填写任何账号。');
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

  // ---------- 站点匹配 ----------

  function itemHost(url) {
    try { return new URL(String(url)).hostname.toLowerCase(); } catch (e) { return ''; }
  }

  function itemMatches(item) {
    var h = itemHost(item.url);
    if (!h) return false;
    return PSL.baseDomain(h) === siteBase();
  }

  function matchingItems() {
    return vault.items().filter(function (it) {
      return it && it.username && it.password && itemMatches(it);
    });
  }

  function neverSaved() {
    if (!vault || vault.state !== 'unlocked') return false;
    var list = vault.neverSave();
    return list.some(function (n) { return n.host === siteBase() || n.host === hostname(); });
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
      v: 1, base: siteBase(), username: String(username || ''), at: Date.now()
    }));
  }

  function clearStep() {
    gmSet(STEP_KEY, '');
  }

  function stepUsername() {
    var step = readStep();
    if (!step || step.base !== siteBase()) return '';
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
    return rect.width > 1 && rect.height > 1;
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

  // 返回 {form, username, password}；识别不出唯一登录表单时返回 null。
  function findLoginForm() {
    var pwds = [];
    var all = document.querySelectorAll('input[type="password"]');
    for (var i = 0; i < all.length; i++) {
      if (visible(all[i])) pwds.push(all[i]);
    }
    if (pwds.length !== 1) return null; // 0 个或 2 个以上（注册/改密）都不处理

    var password = pwds[0];
    var form = password.form || password.closest('form');
    if (!form) return null;
    var autocomplete = String(password.getAttribute('autocomplete') || '').toLowerCase();
    if (autocomplete === 'new-password') return null;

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
    var username = scored.length ? scored[0].el : null;
    if (username && username === password) username = null;
    return { form: form, username: username, password: password };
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
    if (!fields) { showMessage('没有找到唯一可见的用户名/密码输入框，未填写任何内容。'); return false; }
    var ok = true;
    if (fields.username && account.username) {
      ok = fillValue(fields.username, account.username) && ok;
    }
    ok = fillValue(fields.password, account.password) && ok;
    if (!ok) showMessage('当前浏览器无法安全写入该输入框，已放弃填写。');
    return ok;
  }

  function showAccountList(items, ready) {
    var p = openPanel();
    addText(p.box, 't', '选择要填入的账号');
    if (!isSecure() || (inFrame && !canAutoFillHere())) {
      addText(p.box, 'm', '当前页面不能自动填写：密码填入后该页面自身可读，请确认站点可信。');
    }
    items.forEach(function (item) {
      var label = (item.title || itemHost(item.url)) + ' · ' + item.username;
      addButton(p.box, label, function () {
        closePanel();
        fillAccount(item, ready);
      });
    });
    addButton(p.box, '取消', closePanel);
  }

  // 自动填写：HTTPS 顶层页、或与顶层同主域的 iframe（DESIGN 6.3 / 4.8）。
  async function autoFill() {
    if (!canAutoFillHere()) { showLauncher(); return; }
    var fields = findLoginForm();
    if (!fields) return;

    var ok = await ensureDataQuiet();
    if (!ok) { showFieldIcon(fields); return; }   // 未解锁：显示图标，不弹对话框
    hideFieldIcon();
    if (neverSaved()) return;

    applyStepUsername(fields);
    var items = matchingItems();
    if (!items.length) return;
    if (items.length === 1) {
      fillAccount(items[0], fields);
      return;
    }
    showAccountList(items, fields);
  }

  function startFillFlow(fromLauncher) {
    if (fromLauncher) closePanel();
    (async function () {
      var ok = await ensureData();
      if (!ok) return;
      var items = matchingItems();
      if (!items.length) {
        showMessage('此站点在密钥坞里没有匹配的账号。');
        return;
      }
      if (items.length === 1) {
        fillAccount(items[0]);
        return;
      }
      showAccountList(items);
    })();
  }

  // ---------- 保存提示（跨页面暂存 60 秒，DESIGN 6.2） ----------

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
    var form = target && (target.form || (target.closest ? target.closest('form') : null));
    if (!form) return;
    var fields = findLoginForm();
    if (!fields || fields.form !== form) return;
    var user = fields.username ? String(fields.username.value || '') : '';
    var pass = String(fields.password.value || '');
    if (!pass) return;
    if (!user) user = stepUsername();   // 分步登录：用户名来自上一页
    writePending({
      base: siteBase(),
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
    if (rec.base !== siteBase()) return;           // 其他站点留下的记录，不在这里消费
    clearPending();
    promptSave(rec);
  }

  function promptSave(snap) {
    if (!snap || !snap.password) return;
    if (neverSaved()) return;

    var items = vault.items().filter(function (it) { return itemMatches(it); });
    var existing = null;
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].username) === snap.username) { existing = items[i]; break; }
    }
    if (existing && existing.password === snap.password) { clearStep(); return; } // 完全一致，不打扰

    var p = openPanel();
    addText(p.box, 't', existing ? '更新密钥坞里的密码？' : '保存到密钥坞？');
    addText(p.box, 'm', (snap.host || hostname()) + (snap.username ? ' · ' + snap.username : ''));
    if (!isSecure()) {
      addText(p.box, 'm', '当前是 HTTP 页面，密码在传输与页面中都可能被读取。');
    }
    addButton(p.box, existing ? '更新' : '保存', function () {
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
          closePanel();
          saveCacheSnapshot();
          // 离线保存：已经写进本机队列，联网后自动补传。
          showMessage(saved && saved.pending
            ? '已加密保存到本机；连上 NAS 后会自动上传。'
            : '已加密保存到密钥坞。');
        } catch (e) {
          closePanel();
          showMessage('保存失败：' + (e && e.message ? e.message : '未知错误'));
        }
      })();
    }, true);
    addButton(p.box, '不保存', function () {
      clearStep();
      closePanel();
    });
    addButton(p.box, '此网站永不保存', function () {
      (async function () {
        try { await vault.addNeverSave(snap.base || siteBase()); } catch (e) { /* 失败也不影响本次选择 */ }
        clearStep();
        closePanel();
      })();
    });
  }

  function onDocumentSubmit(e) {
    captureFromEvent(e.target);
    captureStep(e.target);
    setTimeout(maybePromptSave, 700);
  }

  function onClickCapture(e) {
    var el = e.target;
    if (!el || !el.closest) return;
    var btn = el.closest('button, input[type="submit"], input[type="button"]');
    if (!btn) return;
    captureFromEvent(btn);
    captureStep(btn);
    setTimeout(maybePromptSave, 700);
  }

  function onKeydownCapture(e) {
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

  // ---------- 菜单与初始化 ----------

  function menuUnlock() {
    // 离线解锁后没有令牌：重新输入一次主密码，登录成功后自动补传离线改动。
    if (vault && vault.state === 'unlocked' && !api.getToken()) {
      showUnlockDialog('输入主密码连上 NAS，补传离线改动；主密码只在内存中使用。').then(function (pw) {
        if (!pw) return;
        (async function () {
          var p = openPanel();
          addText(p.box, 'm', '正在登录并补传…');
          try {
            await vault.unlock(pw, deviceName());
            await saveSession();
            saveCacheSnapshot();
            var ok = await syncNow();
            showMessage(ok ? '已补传并同步完成。' : '已登录，但补传未完成，稍后会自动重试。');
          } catch (e) {
            closePanel();
            var code = e && e.code;
            var msg = code === 'AUTH_FAILED' ? '主密码错误'
              : (code === 'NETWORK' ? '无法连接 NAS' : '登录失败');
            showMessage(msg + '；离线改动仍保留在本机。');
          }
        })();
      });
      return;
    }
    if (vault && vault.state === 'unlocked') { showMessage('已解锁。'); return; }
    ensureData().then(function (ok) {
      if (ok) showMessage('已解锁；本浏览器其他标签页可共用。');
    });
  }

  function menuStatus() {
    var lines = [];
    var unlocked = !!(vault && vault.state === 'unlocked');
    lines.push(unlocked ? '状态：已解锁' : '状态：已锁定');
    lines.push('网络：' + (online ? '在线' : '离线（自动重试，最长 10 分钟一次）'));
    if (unlocked) {
      if (!api.getToken()) lines.push('登录：离线解锁（补传需重新输入主密码）');
      try { lines.push('账号：' + vault.items().length + ' 条'); } catch (e) { /* 忽略 */ }
      var q = cache().pending();
      lines.push('待上传：' + (q.items + q.unlocks) + ' 条'
        + (q.unlocks ? '（离线解锁记录 ' + q.unlocks + ' 条）' : ''));
      var at = vault.lastSyncAt;
      lines.push('最近同步：' + (at ? new Date(at).toLocaleString() : '尚未同步'));
      var dropped = cache().dropped().length;
      if (dropped) lines.push('冲突已按服务端版本处理：' + dropped + ' 条');
    }
    lines.push('站点：' + hostname());
    lines.push(readSession() ? '本浏览器会话：已共享' : '本浏览器会话：未共享');
    showMessage(lines.join('\n'));
  }

  function registerMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand('密钥坞：解锁', menuUnlock);
    GM_registerMenuCommand('密钥坞：填入账号', function () { startFillFlow(true); });
    GM_registerMenuCommand('密钥坞：立即锁定', function () {
      lockLocal();
      hideFieldIcon();
      lastHref = location.href;
      if (!canAutoFillHere()) showLauncher();
      showMessage('已锁定；本浏览器会话的解锁状态已清除。');
    });
    GM_registerMenuCommand('密钥坞：立即同步', function () {
      if (!vault || vault.state !== 'unlocked') { showMessage('请先解锁。'); return; }
      if (syncing) { showMessage('正在同步，请稍候。'); return; }
      var p = openPanel();
      addText(p.box, 'm', '正在同步…（先补传离线改动，再拉取增量）');
      syncNow().then(function (ok) {
        if (ok) {
          var q = cache().pending();
          showMessage('同步完成。' + (q.items + q.unlocks ? '\n待上传：' + (q.items + q.unlocks) + ' 条' : ''));
        } else {
          showMessage('同步失败：无法连接 NAS，已转为离线模式，稍后自动重试。');
        }
      });
    });
    GM_registerMenuCommand('密钥坞：状态', menuStatus);
    GM_registerMenuCommand('密钥坞：打开管理后台', function () {
      window.open(API_BASE, '_blank', 'noopener');
    });
    // 仅本机测试页可用：一键使用测试主密码，避免手动输入。
    if (hostname() === '127.0.0.1' || hostname() === 'localhost') {
      GM_registerMenuCommand('测试：用测试主密码解锁', function () {
        if (unlockedPromptCancel) unlockedPromptCancel();
        var wait = loading || Promise.resolve(false);
        wait.then(function () { return ensureData(TEST_PASSWORD); }).then(function (ok) {
          if (!ok) return;
          autoFill();
        });
      });
    }
  }

  function boot() {
    ensureClients();
    registerMenu();
    document.addEventListener('submit', onDocumentSubmit, true);
    document.addEventListener('click', onClickCapture, true);
    document.addEventListener('keydown', onKeydownCapture, true);
    window.addEventListener('scroll', repositionFieldIcon, true);
    window.addEventListener('resize', repositionFieldIcon, true);
    // 标签切回前台时立即重试一次（DESIGN 6.5）。
    document.addEventListener('visibilitychange', function () {
      if (document.hidden || online) return;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      syncNow();
    });

    // 单页应用路由变化后重试识别。
    setInterval(function () {
      if (fieldIcon) repositionFieldIcon();
      if (location.href === lastHref) return;
      lastHref = location.href;
      closePanel();
      setTimeout(autoFill, 600);
    }, 1500);

    if (!canAutoFillHere()) showLauncher();
    setTimeout(autoFill, 300);
    setTimeout(autoFill, 1800);
    setTimeout(appearPending, 900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
