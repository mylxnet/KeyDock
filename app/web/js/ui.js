/**
 * 密钥坞 KeyDock · 浏览器 DOM 工具 js/ui.js
 *
 * 只在管理后台页面使用；不参与 Node 逻辑测试。
 * CSP 为 default-src 'self'，本文件不使用内联脚本或内联事件属性。
 */
(function (root) {
  'use strict';

  var doc = root.document;

  function $(sel, ctx) { return (ctx || doc).querySelector(sel); }
  function $$(sel, ctx) {
    return Array.prototype.slice.call((ctx || doc).querySelectorAll(sel));
  }

  function esc(value) {
    return String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function hostOf(url) {
    try { return new root.URL(url).host; } catch (e) {
      var m = /^https?:\/\/([^\s/?#]+)/i.exec(String(url || ''));
      return m ? m[1].replace(/^.*@/, '') : String(url || '');
    }
  }

  // Unix 毫秒 -> 本地「YYYY-MM-DD HH:MM」。
  function formatTime(ms) {
    if (!ms) return '—';
    var d = new Date(ms);
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function toast(message) {
    var el = doc.getElementById('toast');
    if (!el) return;
    el.textContent = String(message);
    el.classList.add('on');
    clearTimeout(el._kdTimer);
    el._kdTimer = setTimeout(function () { el.classList.remove('on'); }, 1800);
  }

  // 打开弹窗；返回 .dlg 元素，调用方自行绑定按钮事件。
  function modal(html, widthClass) {
    var host = doc.getElementById('modal');
    host.innerHTML = '<div class="mask"><div class="dlg ' + (widthClass || '') + '">' + html + '</div></div>';
    return $('.dlg', host);
  }

  function closeModal() {
    var host = doc.getElementById('modal');
    if (host) host.innerHTML = '';
  }

  function dialogHeader(title) {
    return '<header><h3>' + esc(title) + '</h3><button class="x" type="button" data-x="1">×</button></header>';
  }

  // 通用确认框；确认后先关闭弹窗再执行回调。
  function confirmDialog(title, message, okText, onOk, danger) {
    var dlg = modal(
      dialogHeader(title) +
      '<div class="bd">' + message + '</div>' +
      '<footer><button class="btn" type="button" data-cancel="1">取消</button>' +
      '<button class="btn ' + (danger ? 'dan solid' : 'pri') + '" type="button" data-ok="1">' +
      esc(okText) + '</button></footer>', 'w440');
    function close() { closeModal(); }
    $$('[data-x],[data-cancel]', dlg).forEach(function (b) { b.addEventListener('click', close); });
    $('[data-ok]', dlg).addEventListener('click', function () {
      close();
      if (typeof onOk === 'function') onOk();
    });
    return dlg;
  }

  function strength(pw) {
    var s = 0;
    if (pw.length >= 12) s += 1;
    if (pw.length >= 16) s += 1;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) s += 1;
    if (/\d/.test(pw)) s += 1;
    if (/[^A-Za-z0-9]/.test(pw)) s += 1;
    return Math.min(s, 4);
  }

  function meterFill(el, pw) {
    if (!el) return;
    var s = strength(pw || '');
    var colors = ['var(--k-danger)', 'var(--k-danger)', 'var(--k-warn)', 'var(--k-ok)', 'var(--k-ok)'];
    el.style.width = (pw ? (s + 1) * 20 : 0) + '%';
    el.style.background = colors[s];
  }

  var REASON = {
    edit: '手动修改',
    conflict: '同步冲突被覆盖',
    delete: '删除前',
    restore: '恢复前',
    import: '导入覆盖'
  };
  function reasonLabel(reason) { return REASON[reason] || reason || '历史版本'; }

  root.KDUI = {
    $: $, $$: $$, esc: esc, hostOf: hostOf, formatTime: formatTime,
    toast: toast, modal: modal, closeModal: closeModal,
    dialogHeader: dialogHeader, confirmDialog: confirmDialog,
    strength: strength, meterFill: meterFill, reasonLabel: reasonLabel
  };
})(window);
