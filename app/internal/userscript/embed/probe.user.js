// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js
// ==UserScript==
// @name         密钥坞探针
// @namespace    keydock
// @version      __KD_VERSION__
// @description  密钥坞阶段 0 连接与会话标识探针（不涉及任何密码输入）
// @author       KeyDock
// @match        *://*/*
// @grant        GM_xmlhttpRequest
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_cookie
// @grant        GM_registerMenuCommand
// @connect      __KD_HOST__
// @downloadURL  __KD_PUBLIC_URL__/keydock.user.js
// @updateURL    __KD_PUBLIC_URL__/keydock.meta.js
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  var BASE = '__KD_PUBLIC_URL__';
  var HOST = '__KD_HOST__';
  var VERSION = '__KD_VERSION__';
  var COOKIE_NAME = 'kd_boot';
  var STORE_KEY = 'kd.boot';

  // 生成随机十六进制串。
  function randomHex(bytes) {
    var n = bytes || 16;
    var arr = new Uint8Array(n);
    if (window.crypto && window.crypto.getRandomValues) {
      window.crypto.getRandomValues(arr);
    } else {
      for (var i = 0; i < n; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    var out = '';
    for (var j = 0; j < arr.length; j++) {
      out += ('0' + arr[j].toString(16)).slice(-2);
    }
    return out;
  }

  // 页面右下角显示 3 秒自动消失的小条，并输出到控制台。
  function showToast(text) {
    try { console.log('[密钥坞探针] ' + text); } catch (e) { /* 忽略 */ }
    try {
      var el = document.createElement('div');
      el.textContent = text;
      el.style.position = 'fixed';
      el.style.right = '16px';
      el.style.bottom = '16px';
      el.style.zIndex = '2147483647';
      el.style.maxWidth = '360px';
      el.style.padding = '10px 14px';
      el.style.borderRadius = '10px';
      el.style.background = '#0f766e';
      el.style.color = '#ffffff';
      el.style.font = '13px/1.5 system-ui, "Microsoft YaHei", sans-serif';
      el.style.boxShadow = '0 6px 20px rgba(0,0,0,.25)';
      el.style.pointerEvents = 'none';
      (document.body || document.documentElement).appendChild(el);
      setTimeout(function () {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 3000);
    } catch (e) { /* 页面限制时忽略，仅保留控制台输出 */ }
  }

  function gmCookieAvailable() {
    return typeof GM_cookie !== 'undefined' && GM_cookie !== null;
  }

  function requestStatus(onText) {
    GM_xmlhttpRequest({
      method: 'GET',
      url: BASE + '/api/v1/status',
      timeout: 5000,
      onload: function (res) {
        var sess = '';
        try {
          var data = JSON.parse(res.responseText);
          sess = data && data.sess ? data.sess : '';
        } catch (e) { /* 非 JSON 时忽略 */ }
        onText('HTTP ' + res.status + (sess ? '，sess=' + sess : '') + '\n' + res.responseText);
      },
      onerror: function () { onText('连接失败：' + BASE); },
      ontimeout: function () { onText('连接超时：' + BASE); }
    });
  }

  // 菜单 1：测试连接。
  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('探针：测试连接', function () {
      requestStatus(function (detail) {
        alert('密钥坞探针 v' + VERSION + '\n' + BASE + '\n\n' + detail);
      });
    });

    // 菜单 2：会话标识测试。
    GM_registerMenuCommand('探针：会话标识测试', function () {
      var value = randomHex(16);
      if (gmCookieAvailable() && typeof GM_cookie.set === 'function') {
        GM_setValue(STORE_KEY, value);
        GM_cookie.set({
          name: COOKIE_NAME,
          value: value,
          domain: HOST,
          path: '/'
        }, function (err) {
          if (err) {
            alert('GM_cookie.set 失败：' + (err.message || err));
            return;
          }
          alert('已写入会话 cookie（无过期时间）' + COOKIE_NAME + '=' + value +
            '\n同时写入 GM_setValue("' + STORE_KEY + '")。\n' +
            '请完全关闭浏览器后重新打开，页面右下角会显示会话标识检查结果。');
        });
      } else {
        // 降级：GM_cookie 不可用时，依靠服务端在 /api/v1/status 下发 kd_sess。
        requestStatus(function (detail) {
          alert('GM_cookie 不可用，已降级为服务端下发会话 cookie kd_sess。\n\n' + detail);
        });
      }
    });
  }

  // 每次页面加载时检查会话标识。
  (function checkSession() {
    if (!gmCookieAvailable() || typeof GM_cookie.list !== 'function') {
      requestStatus(function (detail) {
        var sess = '';
        var m = /sess=([^,\n]+)/.exec(detail);
        if (m) sess = m[1];
        showToast('GM_cookie 不可用（已由服务端下发 kd_sess' + (sess ? '，sess=' + sess : '') + '）');
      });
      return;
    }

    GM_setValue(STORE_KEY + '.lastCheck', String(Date.now()));
    GM_cookie.list({ name: COOKIE_NAME, domain: HOST, path: '/' }, function (cookies, err) {
      if (err) {
        showToast('GM_cookie 不可用（读取失败：' + (err.message || err) + '）');
        return;
      }
      var list = cookies || [];
      var found = null;
      for (var i = 0; i < list.length; i++) {
        if (list[i] && list[i].name === COOKIE_NAME) { found = list[i]; break; }
      }
      if (!found) {
        showToast('cookie 不存在（浏览器已重启）');
        return;
      }
      var stored = GM_getValue(STORE_KEY, '');
      if (stored && found.value === stored) {
        showToast('cookie 存在且一致');
      } else {
        showToast('cookie 存在但不一致（本地记录：' + (stored || '空') + '）');
      }
    });
  })();
})();
