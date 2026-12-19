/**
 * 密钥坞 KeyDock · 管理后台页面与路由 js/app.js
 *
 * 只在浏览器运行；加密与网络逻辑分别在 shared/crypto.js、shared/api.js、js/vault.js。
 * 遵循 CSP default-src 'self'：不使用内联脚本、内联事件属性或内联样式属性。
 */
(function (root) {
  'use strict';

  var UI = root.KDUI;
  var C = root.KDCrypto;
  if (!UI || !C || !root.KDApi || !root.KDVault) return;

  var $ = UI.$;
  var $$ = UI.$$;
  var esc = UI.esc;
  var hostOf = UI.hostOf;
  var formatTime = UI.formatTime;
  var toast = UI.toast;

  var REPO_URL = 'https://github.com/mylxnet/KeyDock';
  function authorLink() {
    return '<a class="author-lnk" href="' + REPO_URL + '" target="_blank" rel="noopener">by Mr lin</a>';
  }

  var TEST = root.KD_TEST || null;
  var token = '';
  var deviceId = '';
  var deviceName = '';
  var api = null;
  var vault = null;
  var statusInfo = { version: '', serverTime: 0 };
  var Csv = root.KDCsv;
  // 导入页状态：fname + KDCsv.parse 返回的 rows；离开页面后保留，取消/完成后清空。
  var imp = { fname: '', rows: [] };
  // 设备页缓存；_unlockCount 为前端额外拉取的解锁记录数。
  var devList = null;
  // 设置页缓存：备份设置、当前选择的备份目录、备份列表、目录选择器状态。
  var bkCfg = null;
  var bkDir = '';
  var bkList = [];
  var dirState = null;
  // 修改主密码时旧密码错误会返回 401，临时屏蔽全局登出，让表单显示错误。
  var suppressUnauthorized = false;

  var state = {
    page: 'items',
    group: 'all',
    q: '',
    pg: 0,          // 账号列表当前页，0 起
    pageSize: 20,   // 账号列表每页条数
    busy: false,
    syncing: false,
    unlockMessage: '',
    lastSyncAt: 0,
    network: false
  };
  // 设备页的多选状态：按设备 id 记录，重新拉取列表后清理已不存在的项。
  var devSel = {};

  function randomId() {
    var bytes = new Uint8Array(16);
    root.crypto.getRandomValues(bytes);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return root.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function ensureDeviceId() {
    try {
      var saved = root.localStorage.getItem('kd.deviceId');
      if (saved && /^[A-Za-z0-9_-]{22,64}$/.test(saved)) return saved;
      var id = randomId();
      root.localStorage.setItem('kd.deviceId', id);
      return id;
    } catch (e) {
      return randomId();
    }
  }

  function detectDeviceName() {
    var ua = root.navigator.userAgent || '';
    var os = '未知系统';
    if (/Windows/.test(ua)) os = 'Windows';
    else if (/Android/.test(ua)) os = 'Android';
    else if (/iPhone|iPad|iPod/.test(ua)) os = 'iOS';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    var browser = '浏览器';
    if (/Edg\//.test(ua)) browser = 'Edge';
    else if (/Firefox\//.test(ua)) browser = 'Firefox';
    else if (/Chrome\//.test(ua)) browser = 'Chrome';
    else if (/Safari\//.test(ua)) browser = 'Safari';
    return os + ' · ' + browser + '（管理后台）';
  }

  // ---------- 错误与状态 ----------

  function lockedMinutes(err) {
    var secs = err && typeof err.retryAfter === 'number' ? err.retryAfter : 60;
    return Math.max(1, Math.ceil(secs / 60));
  }

  function errorMessage(err) {
    if (!err) return '操作失败';
    if (err.code === 'NETWORK') return '无法连接服务端';
    if (err.code === 'AUTH_FAILED') return '主密码错误';
    if (err.code === 'LOCKED') return '尝试过多，请 ' + lockedMinutes(err) + ' 分钟后再试';
    if (err.code === 'RATE_LIMITED') return '登录尝试过于频繁，请稍后再试';
    if (err.code === 'REKEY_IN_PROGRESS') return '正在修改主密码，请稍后再试';
    if (err.code === 'BAD_URL') return '网址要以 http:// 或 https:// 开头';
    if (err.code === 'BAD_GROUP_NAME') return err.message || '分组名称须为 1–20 个字符';
    if (err.code === 'DUP_GROUP_NAME') return '已有同名分组';
    if (err.code === 'BAD_DEVICE') return '设备标识无效，请刷新页面';
    if (err.code === 'NOT_INITED') return '密码库尚未初始化';
    return err.message || '操作失败';
  }

  function setBusy(busy) {
    state.busy = busy;
    $('#lockBtn').disabled = busy;
    $$('#nav button').forEach(function (b) { b.disabled = busy; });
  }

  function setSyncStatus(bad, text) {
    state.network = !!bad;
    var dot = $('#syncdot');
    if (dot) dot.classList.toggle('bad', !!bad);
    var el = $('#synctx');
    if (el) el.textContent = text;
  }

  function updateSyncText() {
    if (vault.state !== 'unlocked') return;
    if (state.network) { setSyncStatus(true, '无法连接服务端'); return; }
    if (!state.lastSyncAt) { setSyncStatus(false, '已连接 · 刚刚同步'); return; }
    var minutes = Math.floor((Date.now() - state.lastSyncAt) / 60000);
    setSyncStatus(false, minutes < 1 ? '已连接 · 刚刚同步' : '已连接 · ' + minutes + ' 分钟前同步');
  }

  function onUnauthorized() {
    if (suppressUnauthorized) return;
    if (vault.state !== 'unlocked') return;
    vault.lock();
    state.unlockMessage = '登录已失效，请重新解锁';
    state.lastSyncAt = 0;
    toast('登录已失效，请重新解锁');
    render();
  }

  async function syncNow() {
    if (state.busy || state.syncing || vault.state !== 'unlocked') return;
    state.syncing = true;
    try {
      await vault.sync();
      state.lastSyncAt = Date.now();
      updateSyncText();
      if (state.page === 'items' && vault.state === 'unlocked') refreshItems();
      else if (state.page === 'devices' && vault.state === 'unlocked') loadDevices();
      else if (state.page === 'settings' && vault.state === 'unlocked') renderSettingsPage($('#main'));
    } catch (e) {
      if (e && e.code === 'NETWORK') setSyncStatus(true, '无法连接服务端');
      else if (e && e.code !== 'UNAUTHORIZED') toast(errorMessage(e));
    } finally {
      state.syncing = false;
    }
  }

  async function handleWriteError(err) {
    if (err && err.name === 'KDConflict') {
      toast('该账号已在其他设备修改，已刷新为最新版本');
      await syncNow();
      render();
      return;
    }
    toast(errorMessage(err));
  }

  // ---------- 外壳 ----------

  function bindShell() {
    $('#footHost').textContent = root.location.host;
    $('#lockBtn').addEventListener('click', function () {
      if (state.busy) return;
      vault.lock();
      state.unlockMessage = '';
      state.lastSyncAt = 0;
      render();
    });
    $$('#nav button').forEach(function (b) {
      b.addEventListener('click', function () {
        if (state.busy) return;
        state.page = b.getAttribute('data-p');
        render();
      });
    });
  }

  function render() {
    var main = $('#main');
    var unlocked = vault.state === 'unlocked';
    $('#nav').classList.toggle('hide', !unlocked);
    $('#syncst').classList.toggle('hide', !unlocked);
    $('#lockBtn').classList.toggle('hide', !unlocked);
    $$('#nav button').forEach(function (b) {
      b.classList.toggle('on', b.getAttribute('data-p') === state.page);
      b.disabled = state.busy;
    });
    $('#lockBtn').disabled = state.busy;

    if (!unlocked) {
      main.innerHTML = '';
      // 锁定时丢弃导入预览中的明文密码。
      imp = { fname: '', rows: [] };
      if (vault.state === 'uninit') renderInit(main);
      else renderUnlock(main);
      return;
    }
    if (state.page === 'items') renderItemsPage(main);
    else if (state.page === 'devices') renderDevicesPage(main);
    else if (state.page === 'settings') renderSettingsPage(main);
    else if (state.page === 'import') renderImportPage(main);
    else renderPlaceholderPage(main, '设备');
    updateSyncText();
  }

  function updateVersion() {
    $('#footVer').innerHTML = 'v' + esc(statusInfo.version || '…') + ' ' + authorLink();
  }

  // ---------- 测试辅助 ----------

  function applyTestAssist(view) {
    if (!TEST) return;
    function fill(id, value) {
      var el = document.getElementById(id);
      if (el && !el.value) {
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
    if (view === 'init') {
      fill('p1', TEST.password);
      fill('p2', TEST.password);
    } else if (view === 'unlock') {
      fill('mp', TEST.password);
      var btn = document.getElementById('fillwrong');
      if (btn) {
        btn.addEventListener('click', function () {
          var el = document.getElementById('mp');
          if (!el) return;
          el.value = TEST.wrong;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.focus();
        });
      }
    } else if (view === 'forgot') {
      var rk = '';
      try { rk = root.sessionStorage.getItem('kd.test.rk') || ''; } catch (e) { rk = ''; }
      fill('rkin', rk);
      fill('p1', TEST.newPassword);
      fill('p2', TEST.newPassword);
    }
  }

  // ---------- 初始化 ----------

  function renderInit(main) {
    main.innerHTML = '<div class="center"><div class="gate">' +
      '<h2>设置主密码</h2><p class="mut">主密码只在浏览器里使用，服务端无法找回。</p>' +
      '<div class="fld"><label>主密码（至少 12 位）</label>' +
      '<input type="password" id="p1" autocomplete="new-password">' +
      '<div class="meter"><i id="mt"></i></div><div class="err" id="e1"></div></div>' +
      '<div class="fld"><label>再次输入</label>' +
      '<input type="password" id="p2" autocomplete="new-password"><div class="err" id="e2"></div></div>' +
      '<button class="btn pri wide" id="ok" type="button" disabled>下一步</button>' +
      '</div></div>';

    var p1 = $('#p1');
    var p2 = $('#p2');
    var ok = $('#ok');
    var e1 = $('#e1');
    var e2 = $('#e2');
    function check() {
      var a = p1.value;
      var b = p2.value;
      UI.meterFill($('#mt'), a);
      e1.textContent = a && a.length < 12 ? '还差 ' + (12 - a.length) + ' 位' : '';
      e2.textContent = b && a !== b ? '两次输入不一致' : '';
      ok.disabled = !(a.length >= 12 && a === b);
    }
    p1.addEventListener('input', check);
    p2.addEventListener('input', check);
    ok.addEventListener('click', async function () {
      if (state.busy) return;
      setBusy(true);
      ok.disabled = true;
      ok.textContent = '正在创建…';
      try {
        var res = await vault.init(p1.value, deviceName);
        if (TEST) {
          try { root.sessionStorage.setItem('kd.test.rk', res.recoveryKey); } catch (e) { /* 忽略 */ }
        }
        setBusy(false);
        showRecoveryKey(main, res.recoveryKey, '保存恢复密钥', function () {
          state.page = 'items';
          render();
          toast('密码库已创建');
        });
      } catch (e) {
        setBusy(false);
        ok.disabled = false;
        ok.textContent = '下一步';
        e1.textContent = errorMessage(e);
      }
    });
    applyTestAssist('init');
    p1.focus();
  }

  function showRecoveryKey(main, recoveryKey, title, done) {
    main.innerHTML = '<div class="center"><div class="gate">' +
      '<h2>' + esc(title) + '</h2><p class="mut">忘记主密码时，用它重设。只显示这一次。</p>' +
      '<div class="rk" id="rktext">' + esc(recoveryKey) + '</div>' +
      '<div class="row"><button class="btn" id="rkCopy" type="button">复制</button>' +
      '<button class="btn" id="rkPrint" type="button">打印</button></div>' +
      '<label class="chk"><input type="checkbox" id="saved"> 我已把恢复密钥抄写或打印，并离线保存</label>' +
      '<button class="btn pri wide" id="rkDone" type="button" disabled>完成</button>' +
      '</div></div>';

    $('#rkCopy').addEventListener('click', function () {
      if (root.navigator.clipboard && root.navigator.clipboard.writeText) {
        root.navigator.clipboard.writeText(recoveryKey).then(function () {
          toast('已复制恢复密钥');
        }).catch(function () { toast('复制失败，请手动抄写'); });
      } else {
        toast('当前浏览器不支持自动复制');
      }
    });
    $('#rkPrint').addEventListener('click', function () { root.print(); });
    var saved = $('#saved');
    var doneBtn = $('#rkDone');
    saved.addEventListener('change', function () { doneBtn.disabled = !saved.checked; });
    doneBtn.addEventListener('click', function () { done(); });
  }

  // ---------- 解锁 / 忘记主密码 ----------

  function renderUnlock(main) {
    main.innerHTML = '<div class="center"><div class="gate">' +
      '<h2>解锁密码库</h2><p class="mut">关闭浏览器后需要重新输入。</p>' +
      '<div class="fld"><label>主密码</label><input type="password" id="mp">' +
      '<div class="err" id="e"></div>' +
      (TEST ? '<div class="row"><button class="btn sm test-btn" type="button" id="fillwrong">填入错误密码</button></div>' : '') +
      '</div>' +
      '<button class="btn pri wide" id="ok" type="button">解锁</button>' +
      '<div class="row enter-row"><button class="lnk" id="forgot" type="button">忘记主密码</button></div>' +
      '</div></div>';

    var mp = $('#mp');
    var err = $('#e');
    var ok = $('#ok');
    if (state.unlockMessage) err.textContent = state.unlockMessage;

    async function submit() {
      if (state.busy) return;
      if (!mp.value) { err.textContent = '请输入主密码'; return; }
      state.unlockMessage = '';
      setBusy(true);
      ok.disabled = true;
      ok.textContent = '解锁中…';
      err.textContent = '';
      try {
        await vault.unlock(mp.value, deviceName);
        setBusy(false);
        state.lastSyncAt = Date.now();
        render();
      } catch (e) {
        setBusy(false);
        ok.disabled = false;
        ok.textContent = '解锁';
        if (e && e.code === 'LOCKED') {
          err.textContent = '尝试过多，请 ' + lockedMinutes(e) + ' 分钟后再试';
          var secs = Math.max(1, e.retryAfter || 60);
          mp.disabled = true;
          ok.disabled = true;
          setTimeout(function () {
            if (vault.state === 'unlocked') return;
            mp.disabled = false;
            ok.disabled = false;
            err.textContent = '';
          }, secs * 1000);
        } else {
          err.textContent = errorMessage(e);
        }
      }
    }
    ok.addEventListener('click', submit);
    mp.addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
    $('#forgot').addEventListener('click', function () {
      if (state.busy) return;
      renderForgot(main);
    });
    applyTestAssist('unlock');
    mp.focus();
  }

  function renderForgot(main) {
    main.innerHTML = '<div class="center"><div class="gate">' +
      '<h2>用恢复密钥重设主密码</h2><p class="mut">重设后会生成新的恢复密钥，旧的立即作废。</p>' +
      '<div class="fld"><label>恢复密钥</label>' +
      '<input type="text" class="mono" id="rkin" placeholder="XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX">' +
      '<div class="err" id="e0"></div></div>' +
      '<div class="fld"><label>新主密码（至少 12 位）</label>' +
      '<input type="password" id="p1"><div class="meter"><i id="mt"></i></div><div class="err" id="e1"></div></div>' +
      '<div class="fld"><label>再次输入</label><input type="password" id="p2"><div class="err" id="e2"></div></div>' +
      '<div class="row"><button class="btn" id="back" type="button">返回</button><span class="sp"></span>' +
      '<button class="btn pri" id="ok" type="button" disabled>重设</button></div>' +
      '</div></div>';

    var rkin = $('#rkin');
    var p1 = $('#p1');
    var p2 = $('#p2');
    var e0 = $('#e0');
    var e1 = $('#e1');
    var e2 = $('#e2');
    var ok = $('#ok');

    function validKey(v) {
      try { C.parseRecoveryKey(v); return true; } catch (e) { return false; }
    }
    function check() {
      var r = rkin.value.trim().toUpperCase();
      var a = p1.value;
      var b = p2.value;
      UI.meterFill($('#mt'), a);
      var rok = validKey(r);
      e0.textContent = r && !rok ? '格式应为 6 组、每组 5 位，用 - 分隔' : '';
      e1.textContent = a && a.length < 12 ? '还差 ' + (12 - a.length) + ' 位' : '';
      e2.textContent = b && a !== b ? '两次输入不一致' : '';
      ok.disabled = !(rok && a.length >= 12 && a === b);
    }
    rkin.addEventListener('input', check);
    p1.addEventListener('input', check);
    p2.addEventListener('input', check);

    $('#back').addEventListener('click', function () { render(); });
    ok.addEventListener('click', async function () {
      if (state.busy) return;
      setBusy(true);
      ok.disabled = true;
      ok.textContent = '正在重设…';
      e0.textContent = '';
      try {
        var res = await vault.recover(rkin.value.trim(), p1.value, deviceName);
        if (TEST) {
          try { root.sessionStorage.setItem('kd.test.rk', res.recoveryKey); } catch (e) { /* 忽略 */ }
        }
        setBusy(false);
        showRecoveryKey(main, res.recoveryKey, '新的恢复密钥', function () {
          state.page = 'items';
          render();
          toast('主密码已重设，其他电脑需重新解锁');
        });
      } catch (e) {
        setBusy(false);
        ok.disabled = false;
        ok.textContent = '重设';
        if (e && e.code === 'AUTH_FAILED') e0.textContent = '恢复密钥错误';
        else e0.textContent = errorMessage(e);
      }
    });
    applyTestAssist('forgot');
    rkin.focus();
  }

  // ---------- 账号页 ----------

  function groupNameMap() {
    var map = {};
    vault.groups().forEach(function (g) { map[g.id] = g.name; });
    return map;
  }

  function renderItemsPage(main) {
    var counts = vault.counts();
    var groups = vault.groups();
    var side = '<button class="grp ' + (state.group === 'all' ? 'on' : '') + '" type="button" data-group="all">' +
      '<span>全部</span><span>' + counts.all + '</span></button>';
    groups.forEach(function (g) {
      side += '<button class="grp ' + (state.group === g.id ? 'on' : '') + '" type="button" data-group="' + esc(g.id) + '">' +
        '<span>' + esc(g.name) + '</span>' +
        '<span class="ops"><span class="lnk" data-rename="' + esc(g.id) + '">改</span></span>' +
        '<span>' + (counts[g.id] || 0) + '</span></button>';
    });
    side += '<button class="grp ' + (state.group === 'none' ? 'on' : '') + '" type="button" data-group="none">' +
      '<span>未分组</span><span>' + counts.none + '</span></button>';
    side += '<button class="grp" type="button" data-newgroup="1"><span class="mut">+ 新建分组</span></button>';

    main.innerHTML = '<div class="iwrap"><aside class="side"><h4>分组</h4>' + side + '</aside>' +
      '<section class="content">' +
      '<div class="toolbar"><input type="text" id="q" placeholder="搜索网站、网址或用户名" value="' + esc(state.q) + '">' +
      '<span class="count" id="cnt"></span><span class="sp"></span>' +
      '<button class="btn pri" id="addItem" type="button">新增账号</button></div>' +
      '<div class="tblwrap"><table><colgroup>' +
      '<col class="col-site"><col class="col-user"><col class="col-group"><col class="col-time"><col class="col-ops">' +
      '</colgroup><thead><tr><th>网站</th><th>用户名</th><th>分组</th><th>修改时间</th><th></th></tr></thead>' +
      '<tbody id="tb"></tbody></table></div>' +
      '<div class="pager" id="pager"></div></section></div>';

    $$('[data-group]', main).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.group = btn.getAttribute('data-group');
        state.pg = 0;
        renderItemsPage(main);
      });
    });
    $$('[data-rename]', main).forEach(function (el) {
      el.addEventListener('click', function (ev) {
        ev.stopPropagation();
        openGroupDialog(el.getAttribute('data-rename'));
      });
    });
    $('[data-newgroup]', main).addEventListener('click', function () { openGroupDialog(null); });
    $('#addItem').addEventListener('click', function () { openEditDialog(null); });
    var q = $('#q');
    q.addEventListener('input', function () {
      state.q = q.value;
      state.pg = 0;
      refreshItems();
    });
    refreshItems();
  }

  function refreshItems() {
    if (vault.state !== 'unlocked' || state.page !== 'items') return;
    var tb = $('#tb');
    if (!tb) return;
    var counts = vault.counts();
    $$('.grp[data-group]').forEach(function (btn) {
      var id = btn.getAttribute('data-group');
      var spans = btn.querySelectorAll('span');
      if (spans.length) spans[spans.length - 1].textContent = String(counts[id] || 0);
    });
    var rows = vault.filter({ q: state.q, group: state.group });
    var names = groupNameMap();
    var cnt = $('#cnt');
    if (cnt) cnt.textContent = rows.length + ' 个';
    var pageSize = state.pageSize;
    var pages = Math.max(1, Math.ceil(rows.length / pageSize));
    if (state.pg > pages - 1) state.pg = pages - 1;
    if (state.pg < 0) state.pg = 0;
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="5" class="empty">' +
        (state.q ? '没有匹配的账号' : '这个分组还没有账号') + '</td></tr>';
      renderPager(0, 1);
      return;
    }
    var pageRows = rows.slice(state.pg * pageSize, state.pg * pageSize + pageSize);
    tb.innerHTML = pageRows.map(function (it) {
      var letter = it.title ? it.title.charAt(0).toUpperCase() : '?';
      var group = it.groupId && names[it.groupId]
        ? '<span class="tag">' + esc(names[it.groupId]) + '</span>'
        : '<span class="mut">—</span>';
      return '<tr>' +
        '<td><div class="site"><span class="fav">' + esc(letter) + '</span><div>' +
        '<b title="' + esc(it.title) + '">' + esc(it.title) + '</b>' +
        '<small title="' + esc(it.url) + '">' + esc(hostOf(it.url)) + '</small></div></div></td>' +
        '<td title="' + esc(it.username) + '">' + esc(it.username) + '</td>' +
        '<td>' + group + '</td>' +
        '<td class="mut mono">' + esc(formatTime(it.updatedAt)) + '</td>' +
        '<td class="ops"><button class="btn sm" type="button" data-edit="' + esc(it.id) + '">编辑</button>' +
        '<button class="btn sm dan" type="button" data-del="' + esc(it.id) + '">删除</button></td>' +
        '</tr>';
    }).join('');
    $$('[data-edit]', tb).forEach(function (b) {
      b.addEventListener('click', function () { openEditDialog(b.getAttribute('data-edit')); });
    });
    $$('[data-del]', tb).forEach(function (b) {
      b.addEventListener('click', function () { confirmDeleteItem(b.getAttribute('data-del')); });
    });
    renderPager(rows.length, pages);
  }

  // 分页器：上一页 / 第 x / y 页 / 下一页，右侧切换每页条数。
  function renderPager(total, pages) {
    var el = $('#pager');
    if (!el) return;
    if (!total) { el.innerHTML = ''; return; }
    var sizes = [20, 50, 100].map(function (n) {
      return '<option value="' + n + '"' + (state.pageSize === n ? ' selected' : '') + '>' + n + '</option>';
    }).join('');
    el.innerHTML =
      '<button class="btn sm" type="button" data-pg="prev"' + (state.pg === 0 ? ' disabled' : '') + '>上一页</button>' +
      '<span class="note">第 ' + (state.pg + 1) + ' / ' + pages + ' 页</span>' +
      '<button class="btn sm" type="button" data-pg="next"' + (state.pg >= pages - 1 ? ' disabled' : '') + '>下一页</button>' +
      '<span class="sp"></span>' +
      '<label class="note">每页 <select id="pgsize">' + sizes + '</select> 条</label>';
    $$('[data-pg]', el).forEach(function (b) {
      b.addEventListener('click', function () {
        state.pg += b.getAttribute('data-pg') === 'next' ? 1 : -1;
        refreshItems();
      });
    });
    var sel = $('#pgsize');
    if (sel) {
      sel.addEventListener('change', function () {
        state.pageSize = Number(sel.value) || 20;
        state.pg = 0;
        refreshItems();
      });
    }
  }

  function openGroupDialog(id) {
    var groups = vault.groups();
    var g = null;
    for (var i = 0; i < groups.length; i++) if (groups[i].id === id) g = groups[i];
    var dlg = UI.modal(
      UI.dialogHeader(g ? '修改分组' : '新建分组') +
      '<div class="bd"><div class="fld"><label>名称</label>' +
      '<input type="text" id="gn" maxlength="20" value="' + esc(g ? g.name : '') + '">' +
      '<div class="err" id="ge"></div></div>' +
      (g ? '<div class="note">删除分组后，组内账号变为「未分组」。</div>' : '') +
      '</div><footer>' +
      (g ? '<button class="btn dan left" id="gdel" type="button">删除分组</button>' : '') +
      '<button class="btn" type="button" data-cancel="1">取消</button>' +
      '<button class="btn pri" id="gok" type="button">保存</button></footer>', 'w400');

    $$('[data-x],[data-cancel]', dlg).forEach(function (b) {
      b.addEventListener('click', UI.closeModal);
    });
    $('#gn').focus();
    $('#gok').addEventListener('click', async function () {
      if (state.busy) return;
      var name = $('#gn').value.trim();
      var ge = $('#ge');
      if (!name) { ge.textContent = '请输入名称'; return; }
      if (name.length > 20) { ge.textContent = '名称最多 20 个字符'; return; }
      setBusy(true);
      try {
        await vault.saveGroup({ id: g ? g.id : undefined, name: name });
        UI.closeModal();
        setBusy(false);
        render();
        toast('分组已保存');
      } catch (e) {
        setBusy(false);
        ge.textContent = errorMessage(e);
      }
    });
    if (g) {
      $('#gdel').addEventListener('click', function () {
        UI.confirmDialog('删除分组',
          '删除分组「' + esc(g.name) + '」？组内账号会变为「未分组」。',
          '删除', async function () {
            setBusy(true);
            try {
              await vault.deleteGroup(g.id);
              if (state.group === g.id) state.group = 'all';
              setBusy(false);
              render();
              toast('已删除分组');
            } catch (e) {
              setBusy(false);
              await handleWriteError(e);
            }
          }, true);
      });
    }
  }

  function confirmDeleteItem(id) {
    var items = vault.items();
    var item = null;
    for (var i = 0; i < items.length; i++) if (items[i].id === id) item = items[i];
    if (!item) { toast('账号不存在'); return; }
    UI.confirmDialog('删除账号',
      '删除「' + esc(item.title) + '」的 ' + esc(item.username) + '？可以在 设置 → 已删除 里找回。',
      '删除', async function () {
        setBusy(true);
        try {
          await vault.deleteItem(id);
          setBusy(false);
          toast('已删除');
          await syncNow();
          render();
        } catch (e) {
          setBusy(false);
          await handleWriteError(e);
        }
      }, true);
  }

  // ---------- 编辑弹窗与历史版本 ----------

  function openEditDialog(id) {
    var item = null;
    if (id) {
      var list = vault.items();
      for (var i = 0; i < list.length; i++) if (list[i].id === id) item = list[i];
      if (!item) { toast('账号不存在'); return; }
    }
    var groups = vault.groups();
    var defaultGroup = item ? item.groupId : (state.group !== 'all' && state.group !== 'none' ? state.group : '');
    var options = '<option value="">未分组</option>' + groups.map(function (g) {
      return '<option value="' + esc(g.id) + '"' + (defaultGroup === g.id ? ' selected' : '') + '>' +
        esc(g.name) + '</option>';
    }).join('');

    var dlg = UI.modal(
      UI.dialogHeader(item ? '编辑账号' : '新增账号') +
      '<div class="bd">' +
      (item ? '<div class="tabs"><button type="button" class="on" data-tab="a">基本信息</button>' +
        '<button type="button" data-tab="h">历史版本（<span id="hcount">…</span>）</button></div>' : '') +
      '<div id="ta"><div class="grid2">' +
      '<label>标题</label><input type="text" id="ft" value="' + esc(item ? item.title : '') + '">' +
      '<label>网址</label><div><input type="text" id="fu" class="wide" placeholder="https://" value="' +
      esc(item ? item.url : '') + '"><div class="err" id="fue"></div></div>' +
      '<label>用户名</label><input type="text" id="fn" value="' + esc(item ? item.username : '') + '">' +
      '<label>密码</label><div class="pw"><input type="password" id="fp" class="mono" value="' +
      esc(item ? item.password : '') + '"><button class="btn sm" id="fpToggle" type="button">显示</button></div>' +
      '<label>分组</label><select id="fg">' + options + '</select>' +
      '</div></div>' +
      '<div id="th" class="hide"></div>' +
      '</div><footer><button class="btn" type="button" data-cancel="1">取消</button>' +
      '<button class="btn pri" id="fok" type="button">保存</button></footer>');

    var history = null;
    var historyActive = false;

    $$('[data-x],[data-cancel]', dlg).forEach(function (b) {
      b.addEventListener('click', UI.closeModal);
    });
    $('#fpToggle').addEventListener('click', function () {
      var el = $('#fp');
      var showing = el.type === 'text';
      el.type = showing ? 'password' : 'text';
      this.textContent = showing ? '显示' : '隐藏';
    });

    function renderHistory() {
      var th = $('#th');
      if (!th) return;
      if (!history) { th.innerHTML = '<div class="empty">读取历史版本…</div>'; return; }
      if (!history.length) { th.innerHTML = '<div class="empty">还没有历史版本</div>'; return; }
      th.innerHTML = '<div class="list">' + history.map(function (h, idx) {
        var pwText = h.password === null || h.password === undefined ? '（无法解密）' : '••••••••';
        return '<div class="it"><span class="mono mut nowrap">' + esc(formatTime(h.replacedAt)) + '</span>' +
          '<span class="grow mono" data-pw="' + idx + '">' + esc(pwText) + '</span>' +
          '<span class="kind">' + esc(UI.reasonLabel(h.reason)) + '</span>' +
          '<button class="btn sm" type="button" data-view="' + idx + '">查看</button>' +
          '<button class="btn sm" type="button" data-restore="' + idx + '">恢复此版本</button></div>';
      }).join('') + '</div><div class="note">每个账号保留最近 10 个版本。</div>';
      $$('[data-view]', th).forEach(function (b) {
        b.addEventListener('click', function () {
          var idx = Number(b.getAttribute('data-view'));
          var h = history[idx];
          var el = $('[data-pw="' + idx + '"]', th);
          if (!el) return;
          if (h.password === null || h.password === undefined) return;
          if (el.textContent === '••••••••') {
            el.textContent = h.password;
            b.textContent = '隐藏';
          } else {
            el.textContent = '••••••••';
            b.textContent = '查看';
          }
        });
      });
      $$('[data-restore]', th).forEach(function (b) {
        b.addEventListener('click', function () {
          var h = history[Number(b.getAttribute('data-restore'))];
          UI.confirmDialog('恢复历史版本',
            '把密码恢复为 ' + esc(formatTime(h.replacedAt)) + ' 的版本？当前版本会进入历史。',
            '恢复', async function () {
              setBusy(true);
              try {
                await vault.restoreHistory(id, h.historyId);
                UI.closeModal();
                setBusy(false);
                toast('已恢复');
                await syncNow();
                render();
              } catch (e) {
                setBusy(false);
                await handleWriteError(e);
              }
            });
        });
      });
    }

    if (item) {
      $$('.tabs button', dlg).forEach(function (b) {
        b.addEventListener('click', function () {
          $$('.tabs button', dlg).forEach(function (x) { x.classList.toggle('on', x === b); });
          var tab = b.getAttribute('data-tab');
          historyActive = tab === 'h';
          $('#ta').classList.toggle('hide', historyActive);
          $('#th').classList.toggle('hide', !historyActive);
          $('#fok').classList.toggle('hide', historyActive);
          if (historyActive) renderHistory();
        });
      });
      vault.history(id).then(function (list) {
        history = list;
        var hc = $('#hcount');
        if (hc) hc.textContent = String(list.length);
        if (historyActive) renderHistory();
      }).catch(function (e) {
        history = [];
        var hc = $('#hcount');
        if (hc) hc.textContent = '0';
        if (historyActive) renderHistory();
      });
    }

    $('#fok').addEventListener('click', async function () {
      if (state.busy) return;
      var url = $('#fu').value.trim();
      var fue = $('#fue');
      if (!/^https?:\/\/[^\s/]+/i.test(url)) {
        fue.textContent = '网址要以 http:// 或 https:// 开头';
        return;
      }
      var payload = {
        id: item ? item.id : undefined,
        title: $('#ft').value.trim(),
        url: url,
        username: $('#fn').value.trim(),
        password: $('#fp').value,
        groupId: $('#fg').value
      };
      setBusy(true);
      var btn = $('#fok');
      btn.disabled = true;
      try {
        await vault.saveItem(payload);
        UI.closeModal();
        setBusy(false);
        toast('已保存并同步');
        await syncNow();
        render();
      } catch (e) {
        setBusy(false);
        btn.disabled = false;
        if (e && e.name === 'KDConflict') {
          UI.closeModal();
          await handleWriteError(e);
        } else {
          fue.textContent = errorMessage(e);
        }
      }
    });
  }

  // ---------- 导入页（浏览器导出的密码 CSV） ----------

  var IMP_ACT = { keep: '保留现有', over: '用 CSV 覆盖', both: '两个都保留' };
  var IMP_STL = {
    new: '新增', dup: '密码不同', same: '完全相同', fdup: '文件内重复',
    skip: '非登录项', broken: '已损坏'
  };

  function importCounted(r) {
    return r.on && (r.st === 'new' || (r.st === 'dup' && r.act !== 'keep'));
  }

  // 用 CSSOM 设置布局细节，避免 CSP 禁止的内联 style 属性。
  function setStyle(el, props) {
    if (!el) return;
    Object.keys(props).forEach(function (k) { el.style[k] = props[k]; });
  }

  function renderImportPage(main) {
    main.innerHTML = '<div class="page"><h2>导入密码</h2>' +
      '<div class="sec" id="impA"><div class="drop" id="drop">' +
      '把浏览器或密码管理器导出的 CSV 拖到这里，或 <button class="lnk" id="pickFile" type="button">选择文件</button>' +
      '<input type="file" id="fi" accept=".csv" class="hide">' +
      '<div class="note" id="dropNote">Chrome / Edge：设置 → 密码 → 导出密码；' +
      'Firefox：设置 → 隐私与安全 → 已保存的登录信息 → 导出；' +
      'Bitwarden、LastPass、KeePassXC、1Password、Dashlane 等：在各自的导出菜单里选 CSV。' +
      '文件只在浏览器里读取和加密。</div>' +
      '</div><div id="fierr"></div></div>' +
      '<div id="impB"></div></div>';

    setStyle($('#dropNote'), { marginTop: '6px' });
    setStyle($('#fierr'), { marginTop: '10px' });

    var dr = $('#drop');
    dr.addEventListener('dragover', function (e) {
      e.preventDefault();
      if (state.busy) return;
      dr.classList.add('over');
    });
    dr.addEventListener('dragleave', function () { dr.classList.remove('over'); });
    dr.addEventListener('drop', function (e) {
      e.preventDefault();
      dr.classList.remove('over');
      if (state.busy) return;
      readImportFile(e.dataTransfer && e.dataTransfer.files ? e.dataTransfer.files[0] : null);
    });

    $('#pickFile').addEventListener('click', function () {
      if (state.busy) return;
      $('#fi').click();
    });
    $('#fi').addEventListener('change', function (e) {
      if (state.busy) return;
      readImportFile(e.target.files && e.target.files[0]);
      e.target.value = '';
    });

    if (imp.rows && imp.rows.length) renderImportPreview();
    if (state.busy) {
      disableImportInputs('#impA');
      disableImportInputs('#impB');
    }
  }

  function disableImportInputs(scope) {
    $$(scope + ' input, ' + scope + ' button, ' + scope + ' select').forEach(function (el) {
      el.disabled = true;
    });
  }

  function showImportError(message) {
    imp = { fname: '', rows: [] };
    var box = $('#fierr');
    if (box) box.innerHTML = message ? '<div class="errbox">' + esc(message) + '</div>' : '';
    var preview = $('#impB');
    if (preview) preview.innerHTML = '';
  }

  // 选择文件后立即校验：后缀、大小、编码、表头、条数；错误不等到点击导入。
  function readImportFile(file) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name || '')) { showImportError('请选择 .csv 文件'); return; }
    if (file.size > 20 * 1024 * 1024) { showImportError('文件超过 20 MB'); return; }
    var reader = new root.FileReader();
    reader.onload = function () {
      var dec = decodeImport(reader.result || new ArrayBuffer(0));
      parseImportText(String(dec.text || '').replace(/^\uFEFF/, ''), file.name, dec.enc);
    };
    reader.onerror = function () { showImportError('读取文件失败'); };
    reader.readAsArrayBuffer(file);
  }

  // 各管理器导出的 CSV 都是 UTF-8；但经 Excel 另存后中文 Windows 下会是 GBK。
  // 先严格按 UTF-8 解码，失败再按 GB18030 解码；返回实际使用的编码供预览页显示。
  function decodeImport(buf) {
    var bytes = new Uint8Array(buf);
    try {
      return { text: new root.TextDecoder('utf-8', { fatal: true }).decode(bytes), enc: 'UTF-8' };
    } catch (e) {
      try {
        return { text: new root.TextDecoder('gb18030').decode(bytes), enc: 'GB18030' };
      } catch (e2) { /* 继续兜底 */ }
    }
    return { text: new root.TextDecoder('utf-8').decode(bytes), enc: 'UTF-8（含无法识别字节）' };
  }

  function parseImportText(text, fname, enc) {
    if (!Csv || typeof Csv.parse !== 'function') {
      showImportError('导入模块未加载，请刷新页面');
      return;
    }
    var parsed;
    try {
      parsed = Csv.parse(text, fname, vault.items());
    } catch (e) {
      showImportError(e && e.message ? e.message : '无法解析 CSV 文件');
      return;
    }
    imp = { fname: parsed.fname, rows: parsed.rows, dropped: parsed.dropped, enc: enc || '' };
    var box = $('#fierr');
    if (box) box.innerHTML = '';
    renderImportPreview();
  }

  function renderImportPreview() {
    var R = imp.rows;
    var count = function (st) {
      return R.filter(function (r) { return r.st === st; }).length;
    };
    var dupCount = count('dup');

    var dupAll = '';
    if (dupCount) {
      dupAll = '<label class="mut" id="dupAllLabel">密码不同的条目全部设为</label>' +
        '<select id="dupall"><option value="">选择…</option>' +
        Object.keys(IMP_ACT).map(function (k) {
          return '<option value="' + k + '">' + IMP_ACT[k] + '</option>';
        }).join('') + '</select>';
    }

    // 备注、TOTP、分组没有对应字段，明确告知忽略了多少条，不静默丢数据。
    var drop = imp.dropped || {};
    var dropParts = [];
    if (drop.note) dropParts.push('备注 ' + drop.note + ' 条');
    if (drop.totp) dropParts.push('TOTP ' + drop.totp + ' 条');
    if (drop.folder) dropParts.push('分组 ' + drop.folder + ' 条');
    var dropHtml = dropParts.length
      ? '<div class="note" id="impDrop">已忽略：' + dropParts.join('、') +
        '（本系统只保存名称、网址、用户名、密码）</div>'
      : '';

    // 源文件里已损坏的数据（乱码替换字符、被表格软件存成科学计数法的数字）单独提示。
    var brokenCount = count('broken');
    var brokenHtml = brokenCount
      ? '<div class="note" id="impBroken">有 ' + brokenCount +
        ' 行在源文件里已经损坏（乱码或科学计数法），原值无法恢复，已默认不导入；' +
        '请回 KeePass 等源工具核对这些账号。</div>'
      : '';

    var rowsHtml = R.map(function (r) {
      var statusText = r.st === 'bad' ? (r.url ? '缺少密码' : '网址无效') : IMP_STL[r.st];
      var statusTitle = r.st === 'fdup'
        ? ' title="同一账号在文件里出现多次，只导入靠后的一行"' : '';
      if (r.st === 'skip') statusTitle = ' title="笔记、信用卡、身份等条目，本系统只保存账号密码"';
      if (r.st === 'broken') statusTitle = ' title="源文件里是乱码或科学计数法，原始值已丢失，无法导入"';
      var nameCell = r.title ? esc(r.title) : '<span class="mut">—</span>';
      var userCell = r.user ? esc(r.user) : '<span class="mut">—</span>';
      var ops = r.st === 'dup'
        ? '<select data-a="' + r.k + '">' + Object.keys(IMP_ACT).map(function (k) {
          return '<option value="' + k + '"' + (r.act === k ? ' selected' : '') + '>' +
            IMP_ACT[k] + '</option>';
        }).join('') + '</select>'
        : '<span class="mut">—</span>';
      return '<tr>' +
        '<td><input type="checkbox" data-k="' + r.k + '"' + (r.on ? ' checked' : '') +
        (r.st === 'new' || r.st === 'dup' ? '' : ' disabled') + '></td>' +
        '<td>' + nameCell + '</td>' +
        '<td title="' + esc(r.url) + '">' + esc(r.url) + '</td>' +
        '<td>' + userCell + '</td>' +
        '<td><span class="st ' + r.st + '"' + statusTitle + '>' + statusText + '</span></td>' +
        '<td>' + ops + '</td></tr>';
    }).join('');

    var preview = $('#impB');
    preview.innerHTML = '<div class="sec"><h3>预览：' + esc(imp.fname) +
      (imp.enc ? ' <span class="mut">· 编码 ' + esc(imp.enc) + '</span>' : '') + '</h3>' +
      '<div class="row" id="impStats">' +
      '<span><span class="st new">新增</span> ' + count('new') + '</span>' +
      '<span><span class="st dup">密码不同</span> ' + dupCount + '</span>' +
      '<span><span class="st same">完全相同</span> ' + count('same') + '</span>' +
      '<span><span class="st fdup">文件内重复</span> ' + count('fdup') + '</span>' +
      '<span><span class="st bad">无法导入</span> ' + count('bad') + '</span>' +
      (count('skip') ? '<span><span class="st skip">非登录项</span> ' + count('skip') + '</span>' : '') +
      (brokenCount ? '<span><span class="st broken">已损坏</span> ' + brokenCount + '</span>' : '') +
      '<span class="sp"></span>' + dupAll + '</div>' +
      '<div class="tblwrap" id="impTblwrap"><table><colgroup><col><col><col><col><col><col></colgroup>' +
      '<thead><tr><th><input type="checkbox" id="ca"></th><th>名称</th><th>网址</th>' +
      '<th>用户名</th><th>状态</th><th>处理</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div>' +
      '<div class="note" id="impNote">「用 CSV 覆盖」时旧密码进入历史版本；「两个都保留」会另存为一个新账号。</div>' +
      brokenHtml +
      dropHtml +
      '<div class="row end" id="impActions"><span class="mut" id="selc"></span>' +
      '<button class="btn" id="cancelImp" type="button">取消</button>' +
      '<button class="btn pri" id="go" type="button">加密并导入</button></div>' +
      '<div id="run" class="hide"><div class="prog"><i id="pg"></i></div><div class="log" id="lg"></div></div>' +
      '</div>';

    setStyle($('#impStats'), { marginBottom: '12px', flexWrap: 'wrap', gap: '14px' });
    setStyle($('#impTblwrap'), { maxHeight: '320px' });
    setStyle($('#impNote'), { marginTop: '8px' });
    setStyle($('#impActions'), { marginTop: '14px' });
    setStyle($('#selc'), { marginRight: 'auto' });
    setStyle($('#run'), { marginTop: '14px' });
    setStyle($('#dupAllLabel'), { fontSize: '13px' });

    var widths = ['44px', '18%', '28%', '20%', '104px', '140px'];
    $$('#impTblwrap col').forEach(function (col, i) {
      setStyle(col, { width: widths[i] });
    });
    $$('#impTblwrap tbody select').forEach(function (sel) {
      setStyle(sel, { width: '100%', padding: '3px 6px' });
    });

    function updateImportCount() {
      var n = R.filter(importCounted).length;
      var label = $('#selc');
      if (label) label.textContent = '将导入 ' + n + ' 条';
      var go = $('#go');
      if (go) go.disabled = !n || state.busy;
    }

    $$('#impTblwrap tbody input[type=checkbox]').forEach(function (box) {
      box.addEventListener('change', function () {
        R[Number(box.getAttribute('data-k'))].on = box.checked;
        updateImportCount();
      });
    });
    $$('#impTblwrap tbody select').forEach(function (sel) {
      sel.addEventListener('change', function () {
        R[Number(sel.getAttribute('data-a'))].act = sel.value;
        updateImportCount();
      });
    });
    if ($('#dupall')) {
      $('#dupall').addEventListener('change', function (e) {
        var v = e.target.value;
        if (!v) return;
        R.forEach(function (r) { if (r.st === 'dup') r.act = v; });
        $$('#impTblwrap tbody select').forEach(function (sel) { sel.value = v; });
        e.target.value = '';
        updateImportCount();
      });
    }
    $('#ca').addEventListener('change', function (e) {
      var on = e.target.checked;
      $$('#impTblwrap tbody input[type=checkbox]').forEach(function (box) {
        if (box.disabled) return;
        box.checked = on;
        R[Number(box.getAttribute('data-k'))].on = on;
      });
      updateImportCount();
    });
    $('#cancelImp').addEventListener('click', function () {
      if (state.busy) return;
      imp = { fname: '', rows: [] };
      renderImportPage(main);
    });
    $('#go').addEventListener('click', function () { runImport(); });

    updateImportCount();
  }

  // 找与 CSV 行主机名 + 用户名相同的现有账号（与 KDCsv 的分类规则一致）。
  function findImportExisting(row) {
    var list = vault.items();
    var host = hostOf(row.url);
    for (var i = 0; i < list.length; i++) {
      if (hostOf(list[i].url) === host && list[i].username === row.user) return list[i];
    }
    return null;
  }

  function importErrorText(e) {
    if (!e) return '失败';
    if (e.name === 'KDConflict') return '冲突（该账号已在其他设备修改）';
    return e.message || e.code || '失败';
  }

  async function runImport() {
    if (state.busy) return;
    var sel = imp.rows.filter(importCounted);
    if (!sel.length) return;
    var fname = imp.fname;

    setBusy(true);
    disableImportInputs('#impA');
    disableImportInputs('#impB');
    var go = $('#go');
    if (go) go.disabled = true;
    var runBox = $('#run');
    if (runBox) runBox.classList.remove('hide');

    var pg = $('#pg');
    var lg = $('#lg');
    function log(text) {
      if (!lg) return;
      lg.textContent += '[' + new Date().toLocaleTimeString() + '] ' + text + '\n';
      lg.scrollTop = lg.scrollHeight;
    }

    log('开始导入 ' + sel.length + ' 条，在浏览器内用 AES-256-GCM 加密');
    var success = 0;
    var fail = 0;
    for (var i = 0; i < sel.length; i++) {
      var r = sel[i];
      var label = r.st === 'new' ? '新增' : (r.act === 'over' ? '覆盖' : '另存');
      try {
        if (r.st === 'dup' && r.act === 'over') {
          var ex = findImportExisting(r);
          if (!ex) throw new Error('找不到现有账号');
          await vault.saveItem({
            id: ex.id, title: ex.title, url: ex.url, username: ex.username,
            groupId: ex.groupId, password: r.pw
          });
        } else {
          var title = r.title || hostOf(r.url);
          if (r.st === 'dup') title += '（导入）';
          await vault.saveItem({
            title: title, url: r.url, username: r.user, password: r.pw, groupId: ''
          });
        }
        success++;
        log(label + '  ' + hostOf(r.url) + '  ' + r.user + '  ✓');
      } catch (e) {
        // 单条失败不中断，继续下一条。
        fail++;
        log(label + '  ' + hostOf(r.url) + '  ' + r.user + '  ✗ ' + importErrorText(e));
      }
      if (pg) pg.style.width = ((i + 1) / sel.length * 90) + '%';
      // 让浏览器有机会重绘进度条与日志。
      await new Promise(function (resolve) { setTimeout(resolve, 0); });
    }

    log('上传密文到服务端…');
    if (pg) pg.style.width = '100%';
    log('完成：成功 ' + success + ' 条，失败 ' + fail + ' 条');

    setBusy(false);
    // 清空导入状态：完成后离开本页再回来时不再重复导入同一份文件。
    imp = { fname: '', rows: [] };

    if (runBox) {
      var ok = document.createElement('div');
      ok.className = 'okbox';
      ok.style.marginTop = '10px';
      ok.innerHTML = '导入完成。CSV 里的密码是明文，请删除本地的 ' + esc(fname) + '。 ' +
        '<button class="lnk" id="goItems" type="button">查看账号</button>';
      runBox.appendChild(ok);
      var link = $('#goItems');
      if (link) {
        link.addEventListener('click', function () {
          state.page = 'items';
          render();
        });
      }
    }
    // 预览区保持禁用，上传区恢复可用以便导入下一个文件。
    $$('#impA input, #impA button').forEach(function (el) { el.disabled = false; });
  }

  // ---------- 设备页 ----------

  var UNLOCK_RESULT = { ok: '成功', fail: '失败', offline: '离线解锁（已补传）' };

  function renderDevicesPage(main) {
    main.innerHTML = '<div class="page"><h2>设备</h2><div class="sec">' +
      '<div class="list" id="devlist"></div>' +
      '<div class="row" id="devfoot">' +
      '<label class="chk"><input type="checkbox" id="devall"> 全选</label>' +
      '<button class="btn sm dan" id="devdel" type="button" disabled>删除所选</button>' +
      '<span class="note" id="devnote">删除设备会同时让它退出登录</span>' +
      '<span class="sp"></span>' +
      '<button class="btn dan" id="revokeAll" type="button">退出所有设备</button></div>' +
      '</div></div>';

    setStyle($('#devlist'), { marginBottom: '12px', maxHeight: 'none' });
    setStyle($('#devfoot'), { flexWrap: 'wrap' });
    $('#revokeAll').addEventListener('click', revokeAllDevices);
    $('#devall').addEventListener('change', function () { toggleAllDevices(this.checked); });
    $('#devdel').addEventListener('click', deleteSelectedDevices);

    if (devList) renderDeviceList();
    else $('#devlist').innerHTML = '<div class="empty">读取设备…</div>';
    loadDevices();
  }

  async function loadDevices() {
    if (vault.state !== 'unlocked') return;
    try {
      var list = await api.call('GET', '/devices');
      list = list || [];
      // 服务端设备列表不含解锁记录数，这里逐台并行获取（最多 100 条/台）。
      var counts = await Promise.all(list.map(function (d) {
        return api.call('GET', '/devices/' + encodeURIComponent(d.id) + '/unlocks')
          .then(function (logs) { return (logs || []).length; })
          .catch(function () { return 0; });
      }));
      for (var i = 0; i < list.length; i++) list[i]._unlockCount = counts[i];
      // 列表刷新后丢掉已删除设备的选择，避免「删除所选」带上不存在的 id。
      var alive = {};
      list.forEach(function (d) { alive[d.id] = true; });
      Object.keys(devSel).forEach(function (id) { if (!alive[id]) delete devSel[id]; });
      devList = list;
      if (state.page === 'devices') renderDeviceList();
    } catch (e) {
      if (e && e.code === 'UNAUTHORIZED') return;
      var el = $('#devlist');
      if (el && state.page === 'devices') {
        el.innerHTML = '<div class="empty">' + esc(errorMessage(e)) + '</div>';
      }
    }
  }

  function renderDeviceList() {
    var el = $('#devlist');
    if (!el) return;
    var list = devList || [];
    if (!list.length) {
      el.innerHTML = '<div class="empty">没有设备</div>';
      return;
    }
    el.innerHTML = list.map(function (d, idx) {
      var bad = (d.failCount || 0) > 0;
      return '<div class="it' + (bad ? ' bad' : '') + '">' +
        '<input type="checkbox" class="devchk" data-devchk="' + idx + '"' +
        (devSel[d.id] ? ' checked' : '') + ' aria-label="选择设备">' +
        '<span class="grow"><b class="devname">' + esc(d.name || '未命名设备') + '</b>' +
        (bad ? ' <span class="r-fail devfail">' + d.failCount + ' 次解锁失败</span>' : '') +
        '<br><span class="note mono">首次 ' + esc(formatTime(d.firstAt)) + ' · 最近 ' +
        esc(formatTime(d.lastAt)) + ' · ' + esc(d.lastIp || '—') + '</span></span>' +
        '<span class="kind ' + (d.loggedIn ? 'manual' : '') + '">' +
        (d.loggedIn ? '保持登录' : '已退出') + '</span>' +
        '<button class="btn sm" type="button" data-devlogs="' + idx + '">解锁记录（' +
        (d._unlockCount || 0) + '）</button>' +
        '<button class="btn sm" type="button" data-devrename="' + idx + '">改名</button>' +
        '<button class="btn sm dan" type="button" data-devdel="' + idx + '">删除</button></div>';
    }).join('');

    $$('.devname', el).forEach(function (b) { setStyle(b, { fontWeight: '500' }); });
    $$('.devfail', el).forEach(function (s) { setStyle(s, { fontSize: '12px' }); });
    $$('[data-devlogs]', el).forEach(function (b) {
      b.addEventListener('click', function () { openUnlockLogs(Number(b.getAttribute('data-devlogs'))); });
    });
    $$('[data-devrename]', el).forEach(function (b) {
      b.addEventListener('click', function () { openDeviceRename(Number(b.getAttribute('data-devrename'))); });
    });
    $$('[data-devdel]', el).forEach(function (b) {
      b.addEventListener('click', function () { deleteDevice(Number(b.getAttribute('data-devdel'))); });
    });
    $$('[data-devchk]', el).forEach(function (c) {
      c.addEventListener('change', function () {
        var d = list[Number(c.getAttribute('data-devchk'))];
        if (!d) return;
        if (c.checked) devSel[d.id] = true; else delete devSel[d.id];
        syncDevFoot();
      });
    });
    syncDevFoot();
  }

  // 当前列表里被勾选的设备 id（忽略已从列表消失的项）。
  function devSelectedIds() {
    var list = devList || [];
    return Object.keys(devSel).filter(function (id) {
      if (!devSel[id]) return false;
      return list.some(function (d) { return d.id === id; });
    });
  }

  function syncDevFoot() {
    var all = $('#devall');
    var del = $('#devdel');
    if (!all || !del) return;
    var n = devSelectedIds().length;
    var total = (devList || []).length;
    del.disabled = n === 0;
    del.textContent = n ? '删除所选（' + n + '）' : '删除所选';
    all.checked = total > 0 && n === total;
    all.indeterminate = n > 0 && n < total;
    all.disabled = total === 0;
  }

  function toggleAllDevices(checked) {
    devSel = {};
    if (checked) (devList || []).forEach(function (d) { devSel[d.id] = true; });
    renderDeviceList();
  }

  // 批量删除：逐台调用单台删除接口；碰到当前设备立即走登出路径（令牌已失效）。
  function deleteSelectedDevices() {
    var ids = devSelectedIds();
    if (!ids.length) return;
    var hasSelf = ids.indexOf(deviceId) >= 0;
    UI.confirmDialog('删除设备',
      '删除所选 ' + ids.length + ' 台设备及其解锁记录？' +
      (hasSelf ? '其中包含当前设备，删除后需要重新输入主密码。' : '这些设备会立即退出登录。'),
      '删除', async function () {
        setBusy(true);
        var done = 0;
        for (var i = 0; i < ids.length; i++) {
          try {
            await api.call('DELETE', '/devices/' + encodeURIComponent(ids[i]));
            done++;
            delete devSel[ids[i]];
            if (ids[i] === deviceId) {
              setBusy(false);
              onUnauthorized();
              return;
            }
          } catch (e) {
            setBusy(false);
            toast(errorMessage(e));
            await loadDevices();
            return;
          }
        }
        setBusy(false);
        toast('已删除 ' + done + ' 台设备');
        await loadDevices();
      }, true);
  }

  function openDeviceRename(idx) {
    var d = devList && devList[idx];
    if (!d) return;
    var dlg = UI.modal(
      UI.dialogHeader('设备改名') +
      '<div class="bd"><div class="fld"><label>名称</label>' +
      '<input type="text" id="dn" maxlength="30" value="' + esc(d.name || '') + '">' +
      '<div class="err" id="dne"></div></div></div>' +
      '<footer><button class="btn" type="button" data-cancel="1">取消</button>' +
      '<button class="btn pri" id="dnok" type="button">保存</button></footer>', 'w400');

    $$('[data-x],[data-cancel]', dlg).forEach(function (b) { b.addEventListener('click', UI.closeModal); });
    $('#dn').focus();
    $('#dnok').addEventListener('click', async function () {
      var name = $('#dn').value.trim();
      if (!name) { $('#dne').textContent = '请输入名称'; return; }
      setBusy(true);
      try {
        await api.call('PATCH', '/devices/' + encodeURIComponent(d.id), { name: name });
        UI.closeModal();
        setBusy(false);
        toast('设备名称已保存');
        await loadDevices();
      } catch (e) {
        setBusy(false);
        var dne = $('#dne');
        if (dne) dne.textContent = errorMessage(e);
      }
    });
  }

  function deleteDevice(idx) {
    var d = devList && devList[idx];
    if (!d) return;
    var count = d._unlockCount || 0;
    UI.confirmDialog('删除设备',
      '删除「' + esc(d.name || '未命名设备') + '」及其 ' + count +
      ' 条解锁记录？这台设备会立即退出登录，下次使用要重新输入主密码，并作为新设备出现。',
      '删除', async function () {
        setBusy(true);
        try {
          await api.call('DELETE', '/devices/' + encodeURIComponent(d.id));
          setBusy(false);
          toast('已删除，该设备已退出登录');
          if (d.id === deviceId) {
            // 删除当前设备后令牌失效，走既有登出路径回到解锁页。
            onUnauthorized();
            return;
          }
          await loadDevices();
        } catch (e) {
          setBusy(false);
          toast(errorMessage(e));
        }
      }, true);
  }

  function openUnlockLogs(idx) {
    var d = devList && devList[idx];
    if (!d) return;
    var dlg = UI.modal(
      UI.dialogHeader('解锁记录 · ' + (d.name || '未命名设备')) +
      '<div class="bd"><div class="list" id="lgl"></div>' +
      '<div class="note" id="lgnote">每输入一次主密码记一条，每台设备保留最近 100 条。</div></div>' +
      '<footer><button class="btn" type="button" data-cancel="1">关闭</button></footer>');

    setStyle($('#lgl'), { maxHeight: '360px' });
    setStyle($('#lgnote'), { marginTop: '8px' });
    $$('[data-x],[data-cancel]', dlg).forEach(function (b) { b.addEventListener('click', UI.closeModal); });

    function refreshLogs() {
      var box = $('#lgl');
      if (!box) return;
      box.innerHTML = '<div class="empty">读取解锁记录…</div>';
      api.call('GET', '/devices/' + encodeURIComponent(d.id) + '/unlocks').then(function (logs) {
        logs = logs || [];
        var list = $('#lgl');
        if (!list) return;
        if (!logs.length) {
          list.innerHTML = '<div class="empty">没有记录</div>';
          return;
        }
        list.innerHTML = logs.map(function (l) {
          var cls = l.result === 'fail' ? 'r-fail' : (l.result === 'offline' ? 'mut' : '');
          return '<div class="it"><span class="mono mut nowrap ll-time">' + esc(formatTime(l.at)) + '</span>' +
            '<span class="grow mono">' + esc(l.ip || '—') + '</span>' +
            '<span class="' + cls + ' ll-res">' + esc(UNLOCK_RESULT[l.result] || l.result) + '</span>' +
            '<button class="btn sm dan" type="button" data-uldel="' + l.id + '">删除</button></div>';
        }).join('');
        $$('.ll-time', list).forEach(function (s) { setStyle(s, { fontSize: '12px', width: '130px' }); });
        $$('.ll-res', list).forEach(function (s) { setStyle(s, { fontSize: '12px' }); });
        $$('[data-uldel]', list).forEach(function (b) {
          b.addEventListener('click', async function () {
            b.disabled = true;
            try {
              await api.call('DELETE', '/unlocks/' + encodeURIComponent(b.getAttribute('data-uldel')));
              toast('已删除记录');
              refreshLogs();
              await loadDevices();
            } catch (e) {
              b.disabled = false;
              toast(errorMessage(e));
            }
          });
        });
      }).catch(function (e) {
        var list = $('#lgl');
        if (list) list.innerHTML = '<div class="empty">' + esc(errorMessage(e)) + '</div>';
      });
    }

    refreshLogs();
  }

  function revokeAllDevices() {
    UI.confirmDialog('退出所有设备',
      '所有电脑都要重新输入主密码才能使用。',
      '全部退出', async function () {
        setBusy(true);
        try {
          await api.call('POST', '/sessions/revoke-all');
          setBusy(false);
          vault.lock();
          state.unlockMessage = '';
          state.lastSyncAt = 0;
          render();
          toast('已退出所有设备');
        } catch (e) {
          setBusy(false);
          toast(errorMessage(e));
        }
      }, true);
  }

  // ---------- 设置页与占位页 ----------

  var BACKUP_KIND = { auto: '自动', manual: '手动', pre_restore: '恢复前', pre_change: '改主密码前' };

  function renderSettingsPage(main) {
    var weekdayOpts = ['一', '二', '三', '四', '五', '六', '日'].map(function (d, i) {
      return '<option value="' + (i + 1) + '">星期' + d + '</option>';
    }).join('');
    var monthdayOpts = '';
    for (var d = 1; d <= 28; d++) monthdayOpts += '<option value="' + d + '">' + d + ' 日</option>';

    main.innerHTML = '<div class="page"><h2>设置</h2>' +
      '<div class="sec"><h3>备份</h3><div class="grid2">' +
      '<label>自动备份</label><div class="row">' +
      '<select id="bf"><option value="off">关闭</option><option value="day">每天</option>' +
      '<option value="week">每周</option><option value="month">每月</option></select>' +
      '<select id="bwd" class="hide">' + weekdayOpts + '</select>' +
      '<select id="bmd" class="hide">' + monthdayOpts + '</select>' +
      '<input type="time" id="bt">' +
      '</div>' +
      '<label>保留份数</label><div class="row"><input type="number" id="bk" min="1" max="365">' +
      '<span class="note">只清理自动备份；手动备份不会自动删除</span>' +
      '<span class="err" id="bke"></span></div>' +
      '<label>备份目录</label><div class="row"><span class="mono" id="bdir">/kd/</span>' +
      '<button class="btn sm" id="bdirBtn" type="button">更改</button></div>' +
      '<label></label><div class="row"><button class="btn pri" id="bsave" type="button">保存设置</button>' +
      '<span class="note" id="bnext"></span><span class="r-fail" id="blerr"></span></div>' +
      '</div>' +
      '<div class="row" id="bkHead"><b id="bkTitle">备份列表</b><span class="sp"></span>' +
      '<button class="btn sm" id="bnow" type="button">立即备份</button>' +
      '<button class="btn sm" id="bfromfile" type="button">从文件恢复</button>' +
      '<input type="file" id="rf" accept=".db" class="hide"></div>' +
      '<div class="list" id="blist"></div></div>' +
      '<div class="sec"><h3>永不保存的网站</h3><div class="list" id="nlist"></div></div>' +
      '<div class="sec"><h3>已删除</h3><div class="list" id="dlist"></div>' +
      '<div class="note">删除满 90 天后彻底清除。</div></div>' +
      '<div class="sec"><h3>修改主密码</h3><div class="grid2" id="cpwGrid">' +
      '<label>当前主密码</label><input type="password" id="c0">' +
      '<label>新主密码</label><div><input type="password" id="c1" class="wide">' +
      '<div class="meter" id="cmeter"><i id="cmt"></i></div></div>' +
      '<label>再次输入</label><input type="password" id="c2">' +
      '<label></label><div><div class="err" id="ce"></div>' +
      '<button class="btn pri" id="cok" type="button" disabled>修改并重新加密</button></div>' +
      '</div><div id="crun" class="hide"><div class="prog"><i id="cpg"></i></div>' +
      '<div class="log" id="clg"></div></div></div>' +
      '<div class="sec"><h3>油猴脚本</h3><div class="grid2">' +
      '<label>公网版</label><div class="row about-install">' +
      '<a class="btn pri" href="/keydock.user.js" target="_blank" rel="noopener">安装公网版</a>' +
      '<span class="mono note">' + esc(root.location.origin + '/keydock.user.js') + '</span>' +
      '<div class="note">公司/外网使用；令牌 7 天，剩余不足 24 小时自动续签。与内网版二选一安装。</div>' +
      '</div>' +
      '<label>内网版</label><div class="row about-install">' +
      '<a class="btn" id="lanDl" href="#">安装内网版</a>' +
      '<span class="mono note" id="lanDlUrl"></span>' +
      '<div class="note" id="lanDlNote"></div>' +
      '</div>' +
      '<label>内网会话</label><div class="row">' +
      '<button class="btn sm" id="lanRevoke" type="button">吊销内网会话</button>' +
      '<span class="note" id="lanRevokeNote">吊销后所有内网版脚本下次打开都要重新输一次主密码。</span>' +
      '<span class="r-fail" id="lanRevokeErr"></span>' +
      '</div>' +
      '</div></div>' +
      '<div class="sec"><h3>关于</h3><div class="grid2">' +
      '<label>版本</label><span>v' + esc(statusInfo.version || '…') + ' ' + authorLink() + '</span>' +
      '<label>数据目录</label><span class="mono">/kd/data/keydock.db</span>' +
      '</div></div></div>';

    setStyle($('#bke'), { color: 'var(--k-danger)', fontSize: '12px' });
    setStyle($('#blerr'), { fontSize: '12px' });
    setStyle($('#bk'), { width: '90px' });
    setStyle($('#bkHead'), { margin: '18px 0 10px' });
    setStyle($('#bkTitle'), { fontSize: '13px' });
    setStyle($('#blist'), { marginTop: '10px' });
    setStyle($('#cpwGrid'), { maxWidth: '520px' });
    setStyle($('#cmeter'), { marginTop: '4px' });
    setStyle($('#ce'), { color: 'var(--k-danger)', fontSize: '12px', minHeight: '18px' });
    setStyle($('#crun'), { marginTop: '12px' });

    $('#bf').addEventListener('change', applyBackupFreqUI);
    ['bwd', 'bmd', 'bt'].forEach(function (id) {
      var el = $('#' + id);
      if (el) el.addEventListener('change', renderNextBackup);
    });
    $('#bk').addEventListener('input', validateKeepInput);
    $('#bsave').addEventListener('click', saveBackupSettings);
    $('#bdirBtn').addEventListener('click', openDirDialog);
    $('#bnow').addEventListener('click', backupNow);
    $('#bfromfile').addEventListener('click', function () { $('#rf').click(); });
    $('#rf').addEventListener('change', onRestoreFilePicked);

    renderNeverList();
    renderDeletedList();
    bindChangePassword();
    bindLanSection();
    if (bkCfg) applyBackupCfg(bkCfg);
    loadBackupSettings();
    loadBackups();
  }

  // ---------- 内网免密通道（DESIGN 17.4） ----------

  function bindLanSection() {
    var dl = $('#lanDl');
    var urlEl = $('#lanDlUrl');
    var noteEl = $('#lanDlNote');
    var revoke = $('#lanRevoke');
    var revokeNote = $('#lanRevokeNote');
    var revokeErr = $('#lanRevokeErr');
    var base = (statusInfo && statusInfo.lan) || { enabled: false };

    function setDisabled(a) {
      if (a) {
        dl.classList.add('dis');
        dl.setAttribute('aria-disabled', 'true');
        dl.removeAttribute('href');
      } else {
        dl.classList.remove('dis');
        dl.removeAttribute('aria-disabled');
      }
    }

    // 未启用 / 非内网访问时的提示；内网访问时给出可安装地址。
    if (!base.enabled) {
      setDisabled(true);
      urlEl.textContent = '';
      noteEl.textContent = '服务端未启用内网通道（未配置 KD_LAN_LISTEN），内网版脚本不可用。';
    } else if (root.location.protocol === 'http:') {
      var u = root.location.origin + '/keydock.lan.user.js';
      setDisabled(false);
      dl.setAttribute('href', u);
      urlEl.textContent = u;
      noteEl.textContent = '家里使用：匹配所有网站，令牌 90 天并自动续签，首次输一次主密码后长期免输；' +
        '与公网版二选一安装（同一浏览器只装一份），内网 http 为明文传输，勿在不可信网络使用。';
    } else {
      setDisabled(true);
      urlEl.textContent = base.url || '';
      noteEl.textContent = base.url
        ? '请用上面的内网地址打开本页再下载（内网版脚本只允许在内网下载）。'
        : '未探测到内网地址，请用内网 IP 打开本页后再下载。';
    }

    if (!base.enabled) {
      revoke.disabled = true;
    } else {
      api.call('GET', '/lan').then(function (info) {
        if (state.page !== 'settings' || !info) return;
        if (typeof info.epoch === 'number') {
          revokeNote.textContent = '吊销后所有内网版脚本下次打开都要重新输一次主密码（当前代次 ' + info.epoch + '）。';
        }
      }).catch(function () { /* 读取失败不影响其他设置项 */ });
    }

    revoke.addEventListener('click', function () {
      revokeErr.textContent = '';
      if (!root.confirm('吊销内网会话？所有内网版脚本下次打开都要重新输入主密码。')) return;
      revoke.disabled = true;
      api.call('POST', '/lan/revoke').then(function (res) {
        revoke.disabled = false;
        revokeNote.textContent = '已吊销：内网版脚本下次打开需要重新输入主密码（当前代次 ' +
          (res && res.epoch) + '）。';
      }).catch(function (e) {
        revoke.disabled = false;
        revokeErr.textContent = errorMessage(e);
      });
    });
  }

  function loadBackupSettings() {
    if (vault.state !== 'unlocked') return;
    api.call('GET', '/settings/backup').then(function (cfg) {
      if (!cfg || state.page !== 'settings') return;
      bkCfg = cfg;
      applyBackupCfg(cfg);
    }).catch(function (e) {
      var next = $('#bnext');
      if (next) next.textContent = '读取备份设置失败：' + errorMessage(e);
    });
  }

  function applyBackupCfg(cfg) {
    if (!cfg) return;
    var bf = $('#bf');
    if (!bf) return;
    bkDir = cfg.dir || '';
    bf.value = cfg.freq || 'day';
    $('#bwd').value = String(cfg.weekday || 1);
    $('#bmd').value = String(cfg.monthday || 1);
    $('#bt').value = cfg.time || '03:00';
    $('#bk').value = String(cfg.keep === undefined || cfg.keep === null ? 30 : cfg.keep);
    $('#bdir').textContent = '/kd/' + bkDir;
    applyBackupFreqUI();
  }

  function applyBackupFreqUI() {
    var bf = $('#bf');
    if (!bf) return;
    var f = bf.value;
    $('#bwd').classList.toggle('hide', f !== 'week');
    $('#bmd').classList.toggle('hide', f !== 'month');
    $('#bt').classList.toggle('hide', f === 'off');
    $('#bk').disabled = f === 'off';
    renderNextBackup();
  }

  function renderNextBackup() {
    var next = $('#bnext');
    if (!next) return;
    var freq = $('#bf') ? $('#bf').value : 'day';
    if (freq === 'off') {
      next.textContent = '自动备份已关闭';
    } else if (bkCfg && bkCfg.nextAt) {
      next.textContent = '下次备份：' + formatTime(bkCfg.nextAt);
    } else {
      next.textContent = '下次备份：—';
    }
    var err = $('#blerr');
    if (err) err.textContent = (bkCfg && bkCfg.lastError) ? '上次备份失败：' + bkCfg.lastError : '';
  }

  function validateKeepInput() {
    var el = $('#bk');
    var box = $('#bke');
    if (!el || !box) return true;
    var v = Number(el.value);
    var ok = isFinite(v) && Math.floor(v) === v && v >= 1 && v <= 365;
    box.textContent = ok ? '' : '范围 1–365';
    return ok;
  }

  async function saveBackupSettings() {
    if (state.busy) return;
    if (!bkCfg) {
      var be = $('#bke');
      if (be) be.textContent = '正在读取备份设置，请稍候';
      return;
    }
    if (!validateKeepInput()) return;
    var payload = {
      freq: $('#bf').value,
      weekday: Number($('#bwd').value),
      monthday: Number($('#bmd').value),
      time: $('#bt').value,
      keep: Number($('#bk').value),
      dir: bkDir
    };
    setBusy(true);
    try {
      var cfg = await api.call('PUT', '/settings/backup', payload);
      if (cfg) {
        bkCfg = cfg;
        applyBackupCfg(cfg);
      }
      toast('备份设置已保存');
    } catch (e) {
      var box = $('#bke');
      if (box) box.textContent = errorMessage(e);
    } finally {
      setBusy(false);
    }
  }

  // ----- 备份目录选择器 -----

  function openDirDialog() {
    dirState = { path: bkDir || '', sel: bkDir || '', data: null };
    var dlg = UI.modal(
      UI.dialogHeader('选择备份目录') +
      '<div class="bd"><div class="note" id="dnote">只能选择挂载根目录 /kd 下的子目录。</div>' +
      '<div class="list dirs" id="dl"></div>' +
      '<div class="row" id="ndRow"><input type="text" id="nd" placeholder="新目录名，如 backup/2027">' +
      '<button class="btn sm" id="ndb" type="button">新建</button></div>' +
      '<div class="err" id="nde"></div></div>' +
      '<footer><button class="btn" type="button" data-cancel="1">取消</button>' +
      '<button class="btn pri" id="dok" type="button">使用此目录</button></footer>', 'w440');

    setStyle($('#dnote'), { marginBottom: '8px' });
    setStyle($('#ndRow'), { marginTop: '12px' });
    setStyle($('#nd'), { flex: '1' });
    setStyle($('#nde'), { color: 'var(--k-danger)', fontSize: '12px', minHeight: '18px', marginTop: '4px' });
    $$('[data-x],[data-cancel]', dlg).forEach(function (b) {
      b.addEventListener('click', function () { dirState = null; UI.closeModal(); });
    });
    $('#ndb').addEventListener('click', createDir);
    $('#dok').addEventListener('click', useSelectedDir);
    loadDir(dirState.path);
  }

  function loadDir(path) {
    var dl = $('#dl');
    if (dl) dl.innerHTML = '<div class="empty">读取目录…</div>';
    var query = path ? '?path=' + encodeURIComponent(path) : '';
    api.call('GET', '/fs/dirs' + query).then(function (res) {
      if (!dirState) return;
      dirState.path = (res && typeof res.path === 'string') ? res.path : '';
      dirState.data = res || { parent: '', dirs: [] };
      renderDirList();
    }).catch(function (e) {
      var box = $('#dl');
      if (box) box.innerHTML = '<div class="empty">' + esc(errorMessage(e)) + '</div>';
    });
  }

  function renderDirList() {
    var dl = $('#dl');
    var st = dirState;
    if (!dl || !st) return;
    var html = '';
    if (st.path) {
      html += '<div class="it" data-parent="' + esc((st.data && st.data.parent) || '') + '">' +
        '<span class="grow mono">返回上级</span></div>';
    }
    var dirs = (st.data && st.data.dirs) || [];
    if (!dirs.length) {
      html += '<div class="empty">没有子目录</div>';
    } else {
      html += dirs.map(function (d) {
        return '<div class="it' + (st.sel === d.path ? ' on' : '') + '" data-dir="' + esc(d.path) +
          '" data-writable="' + (d.writable ? '1' : '0') + '">' +
          '<span class="grow mono">/kd/' + esc(d.path) + '</span>' +
          (d.path === 'data' ? '<span class="note">数据库所在目录</span>' : '') +
          (!d.writable && d.path !== 'data' ? '<span class="note">不可写</span>' : '') +
          '</div>';
      }).join('');
    }
    dl.innerHTML = html;

    $$('[data-parent]', dl).forEach(function (row) {
      row.addEventListener('click', function () {
        if (!dirState) return;
        dirState.sel = row.getAttribute('data-parent') || '';
        loadDir(dirState.sel);
      });
    });
    $$('[data-dir]', dl).forEach(function (row) {
      // 单击选中并进入该目录；「返回上级」回到上一层并选中上层。
      row.addEventListener('click', function () {
        if (row.getAttribute('data-writable') !== '1') { toast('目录不可写'); return; }
        if (!dirState) return;
        dirState.sel = row.getAttribute('data-dir');
        loadDir(dirState.sel);
      });
    });
    var dok = $('#dok');
    if (dok) dok.disabled = !st.sel || st.sel === 'data';
  }

  async function createDir() {
    if (!dirState) return;
    var input = $('#nd');
    var errBox = $('#nde');
    var v = input.value.trim().replace(/^\/+|\/+$/g, '');
    if (!v || /(^|\/)\.\.(\/|$)/.test(v) || /[\\:*?"<>|]/.test(v)) {
      errBox.textContent = '目录名无效，不能包含 .. 或特殊字符';
      return;
    }
    var target = dirState.path ? dirState.path + '/' + v : v;
    errBox.textContent = '';
    var btn = $('#ndb');
    if (btn) btn.disabled = true;
    try {
      await api.call('POST', '/fs/mkdir', { path: target });
      if (!dirState) return;
      dirState.sel = target;
      input.value = '';
      toast('目录已创建');
      loadDir(dirState.path);
    } catch (e) {
      if (e && (e.code === 'EXISTS' || e.code === 'CONFLICT')) errBox.textContent = '目录已存在';
      else if (e && e.code === 'PATH_DENIED') errBox.textContent = '目录名无效';
      else errBox.textContent = errorMessage(e);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function useSelectedDir() {
    if (!dirState || !dirState.sel) return;
    if (dirState.sel === 'data') { toast('不能选择数据库所在目录'); return; }
    bkDir = dirState.sel;
    var el = $('#bdir');
    if (el) el.textContent = '/kd/' + bkDir;
    dirState = null;
    UI.closeModal();
    toast('已选择 /kd/' + bkDir + '，保存设置后生效');
  }

  // ----- 备份列表 -----

  async function loadBackups() {
    if (vault.state !== 'unlocked') return;
    try {
      var list = await api.call('GET', '/backups');
      bkList = list || [];
      if (state.page === 'settings') renderBackupList();
    } catch (e) {
      if (e && e.code === 'UNAUTHORIZED') return;
      var el = $('#blist');
      if (el && state.page === 'settings') {
        el.innerHTML = '<div class="empty">' + esc(errorMessage(e)) + '</div>';
      }
    }
  }

  function formatSize(n) {
    n = Number(n);
    if (!isFinite(n) || n < 0) return '—';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function renderBackupList() {
    var el = $('#blist');
    if (!el) return;
    var list = bkList.slice().sort(function (a, b) {
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    if (!list.length) {
      el.innerHTML = '<div class="empty">没有备份</div>';
      return;
    }
    el.innerHTML = list.map(function (b) {
      var name = b.name || b.file || '';
      return '<div class="it">' +
        '<span class="kind ' + (b.kind === 'manual' ? 'manual' : '') + '">' +
        esc(BACKUP_KIND[b.kind] || b.kind) + '</span>' +
        '<span class="grow mono" title="' + esc(name) + '">' + esc(formatTime(b.createdAt)) + '</span>' +
        '<span class="mut bsize">' + esc(formatSize(b.size)) + '</span>' +
        '<button class="btn sm" type="button" data-bdl="' + esc(name) + '">导出</button>' +
        '<button class="btn sm" type="button" data-brs="' + esc(name) + '">恢复</button>' +
        (b.kind !== 'auto'
          ? '<button class="btn sm dan" type="button" data-bdel="' + esc(name) + '">删除</button>'
          : '<span class="ph"></span>') +
        '</div>';
    }).join('');

    $$('.bsize', el).forEach(function (s) { setStyle(s, { fontSize: '12px', width: '60px', textAlign: 'right' }); });
    $$('.ph', el).forEach(function (s) { setStyle(s, { width: '50px' }); });
    $$('[data-bdl]', el).forEach(function (b) {
      b.addEventListener('click', function () { downloadBackup(b.getAttribute('data-bdl')); });
    });
    $$('[data-brs]', el).forEach(function (b) {
      b.addEventListener('click', function () { openRestoreDialog(b.getAttribute('data-brs'), null); });
    });
    $$('[data-bdel]', el).forEach(function (b) {
      b.addEventListener('click', function () { deleteBackup(b.getAttribute('data-bdel')); });
    });
  }

  async function backupNow() {
    if (state.busy) return;
    setBusy(true);
    try {
      await api.call('POST', '/backups');
      await loadBackups();
      toast('已备份到 /kd/' + (bkDir || ''));
    } catch (e) {
      toast(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function downloadBackup(name) {
    if (!name) return;
    try {
      var buf = await api.call('GET', '/backups/' + encodeURIComponent(name) + '/download', null, { raw: true });
      var blob = new root.Blob([buf], { type: 'application/octet-stream' });
      var url = root.URL.createObjectURL(blob);
      var a = root.document.createElement('a');
      a.href = url;
      a.download = name;
      root.document.body.appendChild(a);
      a.click();
      root.document.body.removeChild(a);
      setTimeout(function () { root.URL.revokeObjectURL(url); }, 1000);
      toast('已下载 ' + name + '（内容为密文）');
    } catch (e) {
      toast(errorMessage(e));
    }
  }

  function deleteBackup(name) {
    UI.confirmDialog('删除备份', '删除 ' + esc(name) + '？', '删除', async function () {
      setBusy(true);
      try {
        await api.call('DELETE', '/backups/' + encodeURIComponent(name));
        toast('已删除备份');
        await loadBackups();
      } catch (e) {
        if (e && e.code === 'AUTO_PROTECTED') toast('自动备份受保护，不能删除');
        else toast(errorMessage(e));
      } finally {
        setBusy(false);
      }
    }, true);
  }

  // ----- 恢复 -----

  function restoreErrorMessage(e) {
    if (!e) return '恢复失败';
    if (e.code === 'RESTORING') return '正在恢复数据，请稍候';
    if (e.code === 'REKEY_IN_PROGRESS') return '正在修改主密码，请稍后再试';
    if (e.code === 'BAD_BACKUP') return e.message || '备份文件无效';
    if (e.code === 'TOO_LARGE') return '备份文件超过 20 MB';
    return errorMessage(e);
  }

  function openRestoreDialog(name, file) {
    var dlg = UI.modal(
      UI.dialogHeader('从备份恢复') +
      '<div class="bd"><p>恢复 <span class="mono">' + esc(name) + '</span>？</p>' +
      '<div class="warnbox">恢复前会自动备份当前数据。恢复后所有设备需要用<b>该备份对应的主密码</b>重新解锁。</div>' +
      '<div id="rrun" class="hide"><div class="prog"><i id="rpg"></i></div>' +
      '<div class="log" id="rlg"></div></div>' +
      '<div class="err" id="rerr"></div></div>' +
      '<footer><button class="btn" id="rc" type="button">取消</button>' +
      '<button class="btn dan solid" id="rok" type="button">恢复</button></footer>');

    setStyle($('#rrun'), { marginTop: '12px' });
    setStyle($('#rerr'), { color: 'var(--k-danger)', fontSize: '12px', minHeight: '18px', marginTop: '6px' });
    $$('[data-x]', dlg).forEach(function (b) { b.addEventListener('click', UI.closeModal); });
    $('#rc').addEventListener('click', function () { if (!state.busy) UI.closeModal(); });

    $('#rok').addEventListener('click', async function () {
      if (state.busy) return;
      setBusy(true);
      var rok = $('#rok');
      var rc = $('#rc');
      if (rok) rok.disabled = true;
      if (rc) rc.disabled = true;
      $$('header .x', dlg).forEach(function (x) { x.disabled = true; });
      var run = $('#rrun');
      if (run) run.classList.remove('hide');
      var rerr = $('#rerr');
      if (rerr) rerr.textContent = '';
      var lg = $('#rlg');
      var bar = $('#rpg');
      function log(line) {
        if (!lg) return;
        lg.textContent += line + '\n';
        lg.scrollTop = lg.scrollHeight;
      }
      function progress(p) { if (bar) bar.style.width = p + '%'; }
      progress(8);
      log('校验备份文件格式与版本…');
      try {
        if (file) {
          var buf = await file.arrayBuffer();
          await api.call('POST', '/restore/upload', null, { rawBody: buf, timeout: 120000 });
        } else {
          await api.call('POST', '/backups/' + encodeURIComponent(name) + '/restore', null, { timeout: 120000 });
        }
        progress(100);
        log('✓ 已自动备份当前数据（pre_restore）');
        log('✓ 数据库已替换，完整性检查通过');
        log('✓ 已吊销所有令牌');
        log('恢复完成');
        setTimeout(function () {
          UI.closeModal();
          setBusy(false);
          vault.lock();
          state.unlockMessage = '';
          state.lastSyncAt = 0;
          render();
          toast('恢复完成，请重新解锁');
        }, 400);
      } catch (e) {
        setBusy(false);
        if (rok) rok.disabled = false;
        if (rc) rc.disabled = false;
        $$('header .x', dlg).forEach(function (x) { x.disabled = false; });
        var msg = restoreErrorMessage(e);
        if (rerr) rerr.textContent = msg;
        else toast(msg);
      }
    });
  }

  function onRestoreFilePicked(e) {
    var input = e.target;
    var file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (!/\.db$/i.test(file.name)) {
      toast('请选择 KeyDock 备份文件（.db）');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast('备份文件超过 20 MB');
      return;
    }
    openRestoreDialog(file.name, file);
  }

  // ----- 永不保存 -----

  function renderNeverList() {
    var el = $('#nlist');
    if (!el) return;
    var list = vault.neverSave();
    if (!list.length) {
      el.innerHTML = '<div class="empty">没有</div>';
      setStyle($('#nlist .empty'), { padding: '18px' });
      return;
    }
    el.innerHTML = list.map(function (n) {
      return '<div class="it"><span class="grow">' + esc(n.host) + '</span>' +
        '<button class="btn sm" type="button" data-nsrm="' + esc(n.id) + '">移除</button></div>';
    }).join('');
    $$('[data-nsrm]', el).forEach(function (b) {
      b.addEventListener('click', async function () {
        if (state.busy) return;
        try {
          await vault.removeNeverSave(b.getAttribute('data-nsrm'));
          toast('已移除，该网站会重新提示保存');
          renderNeverList();
        } catch (e) {
          toast(errorMessage(e));
        }
      });
    });
  }

  // ----- 已删除（沿用阶段 3 实现） -----

  function renderDeletedList() {
    var list = vault.deleted();
    var el = $('#dlist');
    if (!el) return;
    if (!list.length) {
      el.innerHTML = '<div class="empty">没有</div>';
      return;
    }
    el.innerHTML = list.map(function (d) {
      return '<div class="it"><span class="grow">' + esc(d.title || '（无标题）') + ' · ' +
        esc(d.username) + ' <span class="note">' + esc(hostOf(d.url)) + '</span></span>' +
        '<span class="note mono nowrap">删除于 ' + esc(formatTime(d.deletedAt)) + '</span>' +
        '<button class="btn sm" type="button" data-undel="' + esc(d.id) + '">找回</button></div>';
    }).join('');
    $$('[data-undel]', el).forEach(function (b) {
      b.addEventListener('click', async function () {
        if (state.busy) return;
        setBusy(true);
        try {
          await vault.undeleteItem(b.getAttribute('data-undel'));
          setBusy(false);
          toast('已找回');
          await syncNow();
          render();
        } catch (e) {
          setBusy(false);
          await handleWriteError(e);
        }
      });
    });
  }

  // ----- 修改主密码 -----

  function changePasswordErrorMessage(e) {
    if (!e) return '修改失败';
    if (e.code === 'AUTH_FAILED') return '当前主密码错误';
    if (e.code === 'LOCKED') return '尝试过多，请 ' + lockedMinutes(e) + ' 分钟后再试';
    if (e.code === 'RATE_LIMITED') return '登录尝试过于频繁，请稍后再试';
    if (e.code === 'REKEY_IN_PROGRESS') return '已有进行中的修改，请 10 分钟后再试';
    return errorMessage(e);
  }

  function bindChangePassword() {
    var c0 = $('#c0');
    var c1 = $('#c1');
    var c2 = $('#c2');
    var ok = $('#cok');
    if (!c0 || !c1 || !c2 || !ok) return;
    function check() {
      var a = c0.value;
      var n = c1.value;
      var r = c2.value;
      UI.meterFill($('#cmt'), n);
      var ce = $('#ce');
      if (ce) {
        ce.textContent = n && n.length < 12 ? '新主密码至少 12 位'
          : (r && n !== r ? '两次输入不一致'
            : (n && n === a ? '新旧主密码相同' : ''));
      }
      ok.disabled = !(a && n.length >= 12 && n === r && n !== a);
    }
    c0.addEventListener('input', check);
    c1.addEventListener('input', check);
    c2.addEventListener('input', check);
    ok.addEventListener('click', function () { runChangePassword(c0.value, c1.value); });
    check();
  }

  async function runChangePassword(oldPw, newPw) {
    if (state.busy) return;
    var c0 = $('#c0');
    var c1 = $('#c1');
    var c2 = $('#c2');
    var ok = $('#cok');
    var run = $('#crun');
    var pg = $('#cpg');
    var lg = $('#clg');
    var ce = $('#ce');

    setBusy(true);
    if (c0) c0.disabled = true;
    if (c1) c1.disabled = true;
    if (c2) c2.disabled = true;
    if (ok) ok.disabled = true;
    if (ce) ce.textContent = '';
    if (run) run.classList.remove('hide');
    if (lg) lg.textContent = '';
    if (pg) pg.style.width = '0%';

    function log(message) {
      if (!lg || !message) return;
      lg.textContent += message + '\n';
      lg.scrollTop = lg.scrollHeight;
    }
    function progress(p) { if (pg) pg.style.width = p + '%'; }

    function onStep(s) {
      if (!s) return;
      if (s.message) log(s.message);
      if (s.step === 'verify') progress(8);
      else if (s.step === 'backup') progress(16);
      else if (s.step === 'keys') progress(24);
      else if (s.step === 'encrypt') {
        var total = s.total || 0;
        progress(total ? 24 + Math.min(1, (s.done || 0) / total) * 60 : 84);
        if (total && s.done === total) log('已加密 ' + total + '/' + total);
      } else if (s.step === 'commit') progress(92);
      else if (s.step === 'done') progress(100);
    }

    // 旧密码错误时服务端返回 401；临时屏蔽全局登出，让表单显示错误。
    suppressUnauthorized = true;
    try {
      var res = await vault.changeMasterPassword(oldPw, newPw, onStep);
      suppressUnauthorized = false;
      setBusy(false);
      state.lastSyncAt = Date.now();
      showRecoveryKey($('#main'), res.recoveryKey, '新的恢复密钥', function () {
        state.page = 'items';
        render();
        toast('主密码已修改');
      });
    } catch (e) {
      suppressUnauthorized = false;
      setBusy(false);
      if (c0) c0.disabled = false;
      if (c1) c1.disabled = false;
      if (c2) c2.disabled = false;
      if (ok) ok.disabled = false;
      if (run) run.classList.add('hide');
      var msg = changePasswordErrorMessage(e);
      if (ce) ce.textContent = msg;
      else toast(msg);
    }
  }

  function renderPlaceholderPage(main, title) {
    main.innerHTML = '<div class="page"><h2>' + esc(title) + '</h2>' +
      '<div class="sec"><div class="note">将在后续版本提供</div></div></div>';
  }

  // ---------- 启动 ----------

  // 经内网 http 通道打开时在顶栏显示「内网免密模式」标识。
  function updateLanBadge() {
    var badge = $('#lanBadge');
    if (!badge) return;
    var lan = (statusInfo && statusInfo.lan) || {};
    if (lan.enabled && root.location.protocol === 'http:') {
      badge.classList.remove('hide');
      badge.title = '内网通道：' + (lan.url || root.location.origin);
    } else {
      badge.classList.add('hide');
    }
  }

  function renderStartupError(message) {
    var main = $('#main');
    main.innerHTML = '<div class="center"><div class="gate">' +
      '<h2>无法连接服务端</h2><p class="mut">' + esc(message) + '</p>' +
      '<button class="btn pri wide" id="retry" type="button">重试</button></div></div>';
    $('#retry').addEventListener('click', function () { start(); });
  }

  var started = false;
  function bindOnce() {
    if (started) return;
    started = true;
    bindShell();
    setInterval(function () {
      if (vault.state === 'unlocked' && root.document.visibilityState === 'visible') syncNow();
    }, 60000);
    setInterval(updateSyncText, 15000);
    root.document.addEventListener('visibilitychange', function () {
      if (root.document.visibilityState === 'visible' && vault.state === 'unlocked') syncNow();
    });
  }

  function start() {
    bindOnce();
    deviceId = ensureDeviceId();
    deviceName = detectDeviceName();
    api = root.KDApi.create({
      baseURL: '',
      deviceId: deviceId,
      fetch: root.fetch.bind(root),
      getToken: function () { return token; },
      setToken: function (t) { token = t; },
      onUnauthorized: onUnauthorized
    });
    vault = root.KDVault.create({ api: api, crypto: C });

    api.call('GET', '/status', null, { auth: false }).then(function (st) {
      statusInfo = st || { version: '' };
      updateVersion();
      updateLanBadge();
      return vault.probe();
    }).then(function () {
      render();
      if (vault.state === 'unlocked') {
        state.lastSyncAt = Date.now();
        updateSyncText();
      }
    }).catch(function (e) {
      renderStartupError(errorMessage(e));
    });
  }

  start();
})(window);
