/* 演示交互：Edge 风格小钥匙 + 灵动岛（顶部细条 → 悬停下滑展开 → 移出 2 秒收回）。
   细条：青色＝可用，灰色＝未解锁；当前站点无账号且已解锁时不显示细条。 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var fly = $('kdfly');
  var keyBtn = $('keyBtn');
  var password = $('password');
  var username = $('username');

  var island = $('island');
  var bar = $('barBtn');
  var badge = $('islandBadge');
  var islandTitle = $('islandTitle');
  var islandSub = $('islandSub');
  var saveBtn = $('saveBtn');
  var moreRow = $('moreRow');
  var masterPw = $('masterPw');

  var unlocked = true;
  var hasAccount = true;
  var state = 'hidden';
  var lockedByHover = false;
  var flyActive = -1;
  var collapseTimer = null;
  var toastTimer = null;
  var saveTimer = null;

  /* ---------- 细条与钥匙的状态色 ---------- */

  function syncKey() {
    keyBtn.hidden = !hasAccount;
    keyBtn.classList.toggle('is-locked', !unlocked);
    keyBtn.title = unlocked ? '用密钥坞填写' : '未解锁，点击输入主密码';
    keyBtn.setAttribute('aria-label', unlocked ? '用密钥坞填写' : '密钥坞未解锁，点击输入主密码');

    bar.hidden = !(hasAccount || !unlocked);
    bar.classList.toggle('is-locked', !unlocked);
  }

  /* ---------- 岛的状态机 ---------- */

  function render() {
    var open = state !== 'hidden';
    island.classList.toggle('show', open);
    island.classList.toggle('expanded', state === 'expanded');
    island.classList.toggle('locked', state === 'locked');
    island.classList.toggle('save', state === 'save');
    island.classList.toggle('saved', state === 'toast');
    bar.setAttribute('aria-expanded', open ? 'true' : 'false');
    bar.classList.toggle('bar-dim', open);

    saveBtn.hidden = state !== 'save';
    moreRow.hidden = state !== 'save';
    if (state !== 'toast') badge.textContent = (state === 'save') ? '云' : '钥';
    if (state === 'save') {
      islandTitle.textContent = '保存密码？';
      islandSub.textContent = '';
    }
  }

  function clearTimers() {
    window.clearTimeout(collapseTimer);
    window.clearTimeout(toastTimer);
    window.clearTimeout(saveTimer);
  }

  function setState(next) {
    state = next;
    render();
  }

  function toast(title, sub, ms) {
    clearTimers();
    state = 'toast';
    badge.textContent = '云';
    islandTitle.textContent = title;
    islandSub.textContent = sub || '';
    render();
    toastTimer = window.setTimeout(function () { setState('hidden'); }, ms || 1200);
  }

  function expand() {
    clearTimers();
    if (state === 'save' || state === 'toast') return;
    if (!unlocked) { lockedByHover = true; setState('locked'); return; }
    lockedByHover = false;
    setState('expanded');
  }

  /* 需要操作的最长 12 秒；悬停展开的菜单移出 1.2 秒收回 */
  function scheduleHide() {
    window.clearTimeout(collapseTimer);
    window.clearTimeout(saveTimer);
    if (state === 'expanded' || (state === 'locked' && lockedByHover)) {
      collapseTimer = window.setTimeout(function () { setState('hidden'); }, 1200);
    } else if (state === 'save' || state === 'locked') {
      saveTimer = window.setTimeout(function () { setState('hidden'); }, 12000);
    }
  }

  function holdOpen() {
    window.clearTimeout(collapseTimer);
    window.clearTimeout(saveTimer);
  }

  bar.addEventListener('mouseenter', expand);
  bar.addEventListener('focus', expand);
  bar.addEventListener('click', expand);
  bar.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); expand(); }
  });
  bar.addEventListener('mouseleave', scheduleHide);

  island.addEventListener('mouseenter', holdOpen);
  island.addEventListener('mouseleave', scheduleHide);

  /* ---------- 账号下拉 ---------- */

  var rows = Array.prototype.slice.call(fly.querySelectorAll('.kdfly-row'));

  function placeFly() {
    var rect = password.getBoundingClientRect();
    fly.style.left = (rect.left + window.scrollX) + 'px';
    fly.style.top = (rect.bottom + window.scrollY + 8) + 'px';
    fly.style.width = Math.round(rect.width + 28) + 'px';
  }

  function openFly() {
    if (!hasAccount) return;
    fly.hidden = false;
    placeFly();
    requestAnimationFrame(function () { fly.classList.add('open'); });
    keyBtn.setAttribute('aria-expanded', 'true');
    setFlyActive(-1);
  }

  function closeFly() {
    fly.classList.remove('open');
    keyBtn.setAttribute('aria-expanded', 'false');
    setFlyActive(-1);
    window.setTimeout(function () {
      if (!fly.classList.contains('open')) fly.hidden = true;
    }, 190);
  }

  function setFlyActive(i, focus) {
    flyActive = i;
    rows.forEach(function (row, idx) {
      row.classList.toggle('active', idx === i);
      row.setAttribute('aria-selected', idx === i ? 'true' : 'false');
      if (idx === i && focus) row.focus();
    });
  }

  keyBtn.addEventListener('click', function (e) {
    e.preventDefault();
    e.stopPropagation();
    if (!hasAccount) return;
    if (!unlocked) { lockedByHover = false; setState('locked'); masterPw.focus(); scheduleHide(); return; }
    if (fly.classList.contains('open')) closeFly(); else openFly();
  });

  rows.forEach(function (row, idx) {
    row.addEventListener('click', function () {
      username.value = row.getAttribute('data-user') || '';
      password.value = row.getAttribute('data-pass') || '';
      closeFly();
      password.focus();
    });
    row.addEventListener('mouseenter', function () { setFlyActive(idx); });
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (fly.classList.contains('open')) { closeFly(); password.focus(); return; }
      if (state !== 'hidden') setState('hidden');
      return;
    }
    if (!fly.classList.contains('open')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFlyActive((flyActive + 1) % rows.length, true);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFlyActive((flyActive - 1 + rows.length) % rows.length, true);
    } else if (e.key === 'Enter' && flyActive >= 0) {
      e.preventDefault();
      rows[flyActive].click();
    }
  });

  window.addEventListener('scroll', function () {
    if (fly.classList.contains('open')) placeFly();
  }, true);
  window.addEventListener('resize', function () {
    if (fly.classList.contains('open')) placeFly();
  });

  /* ---------- 保存提示 ---------- */

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (!unlocked) { lockedByHover = false; setState('locked'); masterPw.focus(); scheduleHide(); return; }
    clearTimers();
    state = 'save';
    render();
    scheduleHide();
  });

  saveBtn.addEventListener('click', function () { toast('已保存'); });
  $('laterBtn').addEventListener('click', function () { setState('hidden'); });
  $('neverBtn').addEventListener('click', function () { toast('已加入永不保存'); });
  $('closeBtn').addEventListener('click', function () { setState('hidden'); });

  /* ---------- 岛内动作 ---------- */

  $('lockBtn').addEventListener('click', function () {
    unlocked = false;
    syncKey();
    setState('hidden');
  });

  $('syncBtn').addEventListener('click', function () {
    toast('已同步');
  });

  $('unlockBtn').addEventListener('click', function () {
    if (!masterPw.value.trim()) { toast('请输入主密码'); return; }
    masterPw.value = '';
    unlocked = true;
    syncKey();
    setState('expanded');
    if (hasAccount) window.setTimeout(openFly, 260);
  });

  masterPw.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); $('unlockBtn').click(); }
  });

  document.addEventListener('click', function (e) {
    if (fly.classList.contains('open') && !fly.contains(e.target) && !keyBtn.contains(e.target)) closeFly();
  });

  /* ---------- 演示控制 ---------- */

  $('demoFly').addEventListener('click', function () {
    unlocked = true;
    hasAccount = true;
    syncKey();
    setState('expanded');
    if (!username.value.trim()) username.value = 'demo@example.com';
    if (!password.value) password.value = 'demo-pass-123';
    if (password.getBoundingClientRect().height > 0) window.setTimeout(openFly, 60);
  });

  $('demoSave').addEventListener('click', function () {
    unlocked = true;
    syncKey();
    clearTimers();
    state = 'save';
    render();
    scheduleHide();
  });

  $('demoLocked').addEventListener('click', function () {
    unlocked = false;
    hasAccount = true;
    syncKey();
    setState('hidden');
  });

  $('demoNoAccount').addEventListener('click', function () {
    hasAccount = !hasAccount;
    syncKey();
    toast(hasAccount ? '已恢复显示细条' : '该站点没有账号');
  });

  /* ---------- 深浅色 ---------- */

  var themeBtn = $('themeBtn');
  function syncThemeLabel() {
    themeBtn.textContent = document.documentElement.getAttribute('data-theme') === 'dark' ? '浅色' : '深色';
  }
  themeBtn.addEventListener('click', function () {
    if (document.documentElement.getAttribute('data-theme') === 'dark') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', 'dark');
    syncThemeLabel();
    if (fly.classList.contains('open')) placeFly();
  });
  if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }
  syncThemeLabel();
  syncKey();
  setState('hidden');
})();
