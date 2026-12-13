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
// @noframes
// ==/UserScript==

// __KEYDOCK_BUNDLED_MODULES__

(function () {
  'use strict';

  // 5a 只处理顶层页面；分步登录、iframe、会话共享在 5b/6 实现。
  if (window.top !== window.self) return;

  var API_BASE = '__KD_PUBLIC_URL__';
  var VERSION = '__KD_VERSION__';
  var DEVICE_KEY = 'keydock.device';
  var TEST_PASSWORD = 'test-master-123';
  var PANEL_HOST_ID = 'keydock-panel-host';

  var root = typeof globalThis !== 'undefined' ? globalThis : window;
  var C = root.KDCrypto;
  var API = root.KDApi;
  var VAULT = root.KDVault;
  var PSL = root.KDPsl;
  // 打包异常时静默退出，不影响任何网页。
  if (!C || !API || !VAULT || !PSL) return;

  var apiOrigin = '';
  try { apiOrigin = new URL(API_BASE).origin; } catch (e) { return; }
  // 管理后台自身的页面不注入脚本。
  if (location.origin === apiOrigin) return;

  var apiToken = '';
  var api = null;
  var vault = null;
  var loading = null;
  var syncing = null;
  var lastHref = location.href;
  var panel = null;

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

  function ensureClients() {
    if (vault) return;
    api = API.create({
      baseURL: API_BASE,
      deviceId: deviceId(),
      fetch: gmFetch,
      getToken: function () { return apiToken; },
      setToken: function (v) { apiToken = v || ''; },
      onUnauthorized: function () { lockLocal(); }
    });
    vault = VAULT.create({ api: api, crypto: C });
  }

  function lockLocal() {
    apiToken = '';
    if (vault) vault.lock();
  }

  // ---------- 界面（closed Shadow DOM，隔离页面样式） ----------

  var PANEL_CSS = [
    ':host{all:initial}',
    '.box{position:fixed;z-index:2147483647;top:16px;right:16px;width:min(360px,calc(100vw - 32px));',
    'max-height:80vh;overflow:auto;box-sizing:border-box;padding:14px;border:1px solid #94a3b8;',
    'border-radius:10px;background:#ffffff;color:#0f172a;box-shadow:0 8px 32px rgba(15,23,42,.18);',
    'font:14px/1.55 system-ui,"Microsoft YaHei",sans-serif}',
    '.t{display:block;margin:0 0 8px;font-weight:600;font-size:14px}',
    '.m{display:block;margin:0 0 10px;color:#475569;font-size:13px;word-break:break-all}',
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
    'cursor:pointer;font:13px system-ui,"Microsoft YaHei",sans-serif}'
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

  // HTTP 页面专用：小图标入口，点击后才解锁与填写。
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

      function finish(ok, value) {
        if (done) return;
        done = true;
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

  // 保证已解锁且已拉取数据；并发调用复用同一个 Promise。
  function ensureData(password) {
    if (vault && vault.state === 'unlocked') return Promise.resolve(true);
    if (loading) return loading;
    ensureClients();
    loading = (async function () {
      var pw = password;
      if (!pw) {
        pw = await showUnlockDialog('解锁后才能读取本机解密出的账号；主密码不会离开这台电脑。');
        if (!pw) return false;
      }
      var p = openPanel();
      addText(p.box, 'm', '正在解锁并同步…（首次约 1 秒）');
      try {
        await vault.unlock(pw, deviceName()); // unlock 内部已包含一次 sync
        closePanel();
        return true;
      } catch (e) {
        closePanel();
        lockLocal();
        var code = e && e.code;
        var msg = code === 'AUTH_FAILED' ? '主密码错误'
          : (code === 'NETWORK' ? '无法连接密钥坞（NAS）'
            : (code === 'LOCKED' ? '尝试过于频繁，请稍后再试' : '解锁失败'));
        showMessage(msg + '；未读取或填写任何账号。');
        return false;
      } finally {
        loading = null;
      }
    })();
    return loading;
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
    var list = vault.neverSave();
    return list.some(function (n) { return n.host === siteBase() || n.host === hostname(); });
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
  function fillAccount(account) {
    var fields = findLoginForm();
    if (!fields) { showMessage('没有找到唯一可见的用户名/密码输入框，未填写任何内容。'); return false; }
    var ok = true;
    if (fields.username && account.username) {
      ok = fillValue(fields.username, account.username) && ok;
    }
    ok = fillValue(fields.password, account.password) && ok;
    if (!ok) showMessage('当前浏览器无法安全写入该输入框，已放弃填写。');
    return ok;
  }

  function showAccountList(items) {
    var p = openPanel();
    addText(p.box, 't', '选择要填入的账号');
    if (!isSecure()) {
      addText(p.box, 'm', '当前是 HTTP 页面：密码填入后页面自身可读，请确认站点可信。');
    }
    items.forEach(function (item) {
      var label = (item.title || itemHost(item.url)) + ' · ' + item.username;
      addButton(p.box, label, function () {
        closePanel();
        fillAccount(item);
      });
    });
    addButton(p.box, '取消', closePanel);
  }

  // 自动填写（仅 HTTPS 站点）；HTTP 站点只显示入口图标。
  async function autoFill() {
    if (!isSecure()) { showLauncher(); return; }
    var fields = findLoginForm();
    if (!fields) return;

    var ok = await ensureData();
    if (!ok) return;
    if (neverSaved()) return;

    var items = matchingItems();
    if (!items.length) return;
    if (items.length === 1) {
      fillAccount(items[0]);
      return;
    }
    showAccountList(items);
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
        if (!fillAccount(items[0])) return;
        return;
      }
      showAccountList(items);
    })();
  }

  // ---------- 保存提示 ----------

  var captured = null;

  function captureFromEvent(target) {
    var form = target && (target.form || target.closest ? target.closest('form') : null);
    if (!form) return;
    var fields = findLoginForm();
    if (!fields || fields.form !== form) return;
    var user = fields.username ? fields.username.value : '';
    var pass = fields.password ? fields.password.value : '';
    if (!pass) return;
    captured = { form: form, username: String(user || ''), password: String(pass), at: Date.now() };
  }

  function maybePromptSave() {
    if (!captured) return;
    var snap = captured;
    captured = null;
    if (!snap.password) return;
    if (Date.now() - snap.at > 15000) return;
    if (!vault || vault.state !== 'unlocked') return;
    if (neverSaved()) return;

    var items = vault.items().filter(function (it) { return itemMatches(it); });
    var existing = null;
    for (var i = 0; i < items.length; i++) {
      if (String(items[i].username) === snap.username) { existing = items[i]; break; }
    }
    if (existing && existing.password === snap.password) return; // 完全一致，不打扰

    var p = openPanel();
    addText(p.box, 't', existing ? '更新密钥坞里的密码？' : '保存到密钥坞？');
    addText(p.box, 'm', hostname() + (snap.username ? ' · ' + snap.username : ''));
    if (!isSecure()) {
      addText(p.box, 'm', '当前是 HTTP 页面，密码在传输与页面中都可能被读取。');
    }
    var tmp = snap.password;
    addButton(p.box, existing ? '更新' : '保存', function () {
      (async function () {
        try {
          await vault.saveItem({
            id: existing ? existing.id : undefined,
            url: location.origin + location.pathname,
            title: document.title || hostname(),
            username: snap.username,
            password: tmp
          });
          closePanel();
          showMessage('已加密保存到密钥坞。');
        } catch (e) {
          closePanel();
          showMessage('保存失败：' + (e && e.message ? e.message : '未知错误'));
        }
      })();
    }, true);
    addButton(p.box, '不保存', closePanel);
    addButton(p.box, '此网站永不保存', function () {
      (async function () {
        try { await vault.addNeverSave(siteBase()); } catch (e) { /* 失败也不影响本次选择 */ }
        closePanel();
      })();
    });
  }

  function onDocumentSubmit(e) {
    captureFromEvent(e.target);
    setTimeout(maybePromptSave, 700);
  }

  function onClickCapture(e) {
    var el = e.target;
    if (!el || !el.closest) return;
    var btn = el.closest('button, input[type="submit"], input[type="button"]');
    if (!btn) return;
    captureFromEvent(btn);
    setTimeout(maybePromptSave, 700);
  }

  function onKeydownCapture(e) {
    if (e.key !== 'Enter') return;
    captureFromEvent(e.target);
    setTimeout(maybePromptSave, 700);
  }

  // ---------- 菜单与初始化 ----------

  function registerMenu() {
    if (typeof GM_registerMenuCommand !== 'function') return;
    GM_registerMenuCommand('密钥坞：填入账号', function () { startFillFlow(true); });
    GM_registerMenuCommand('密钥坞：立即锁定', function () {
      lockLocal();
      showMessage('已锁定，本页内存中的密钥已清除。');
    });
    GM_registerMenuCommand('密钥坞：立即同步', function () {
      if (!vault || vault.state !== 'unlocked') { showMessage('请先解锁。'); return; }
      if (syncing) return;
      syncing = vault.sync().then(function () {
        syncing = null;
        showMessage('同步完成。');
      }, function (e) {
        syncing = null;
        showMessage('同步失败：' + (e && e.code === 'NETWORK' ? '无法连接 NAS' : '请稍后再试'));
      });
    });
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

    // 单页应用路由变化后重试识别。
    setInterval(function () {
      if (location.href === lastHref) return;
      lastHref = location.href;
      closePanel();
      setTimeout(autoFill, 600);
    }, 1500);

    if (!isSecure()) showLauncher();
    setTimeout(autoFill, 300);
    setTimeout(autoFill, 1800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
