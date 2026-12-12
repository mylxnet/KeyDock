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

  var state = {
    page: 'items',
    group: 'all',
    q: '',
    busy: false,
    syncing: false,
    unlockMessage: '',
    lastSyncAt: 0,
    network: false
  };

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
    else if (state.page === 'settings') renderSettingsPage(main);
    else if (state.page === 'import') renderImportPage(main);
    else renderPlaceholderPage(main, '设备');
    updateSyncText();
  }

  function updateVersion() {
    $('#footVer').textContent = 'v' + (statusInfo.version || '…') + ' by Mr lin';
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
      '<tbody id="tb"></tbody></table></div></section></div>';

    $$('[data-group]', main).forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.group = btn.getAttribute('data-group');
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
    if (!rows.length) {
      tb.innerHTML = '<tr><td colspan="5" class="empty">' +
        (state.q ? '没有匹配的账号' : '这个分组还没有账号') + '</td></tr>';
      return;
    }
    tb.innerHTML = rows.map(function (it) {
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

  // ---------- 导入页（Edge CSV） ----------

  // prototype/index.html 的示例数据原样保留；密码均为演示用假数据。
  var SAMPLE = 'name,url,username,password,note\n' +
    '淘宝,https://login.taobao.com/,mylxnet,Tb#2026safe,\n' +
    '淘宝,https://login.taobao.com/,lin_shop,Shop2026!,\n' +
    '京东,https://passport.jd.com/new/login.aspx,138****6621,Jd!new2026,\n' +
    '知乎,https://www.zhihu.com/signin,mylxnet,Zh#old11,\n' +
    '知乎,https://www.zhihu.com/signin,mylxnet,Zh#9981,\n' +
    'GitHub,https://github.com/login,mylxnet,gh_new2026,\n' +
    '百度,https://passport.baidu.com/,mylxnet,Bd2026@@,\n' +
    '网易邮箱,https://mail.163.com/,mylxnet@163.com,Wy!7766,\n' +
    ',https://broken.example/,,,\n' +
    '腾讯云,https://cloud.tencent.com/login,100023456,Tx@cloud1,';

  var IMP_ACT = { keep: '保留现有', over: '用 CSV 覆盖', both: '两个都保留' };
  var IMP_STL = { new: '新增', dup: '密码不同', same: '完全相同', fdup: '文件内重复' };

  function importCounted(r) {
    return r.on && (r.st === 'new' || (r.st === 'dup' && r.act !== 'keep'));
  }

  // 用 CSSOM 设置布局细节，避免 CSP 禁止的内联 style 属性。
  function setStyle(el, props) {
    if (!el) return;
    Object.keys(props).forEach(function (k) { el.style[k] = props[k]; });
  }

  function renderImportPage(main) {
    main.innerHTML = '<div class="page"><h2>导入 Edge 密码</h2>' +
      '<div class="sec" id="impA"><div class="drop" id="drop">' +
      '把 Edge 导出的 CSV 拖到这里，或 <button class="lnk" id="pickFile" type="button">选择文件</button>' +
      '<input type="file" id="fi" accept=".csv" class="hide">' +
      '<div class="note" id="dropNote">Edge：设置 → 密码 → 导出密码。文件只在浏览器里读取和加密。</div>' +
      '<div class="row" id="demoRow"><button class="btn sm" id="demo" type="button">用示例数据演示</button></div>' +
      '</div><div id="fierr"></div></div>' +
      '<div id="impB"></div></div>';

    setStyle($('#dropNote'), { marginTop: '6px' });
    setStyle($('#demoRow'), { marginTop: '10px' });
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
    $('#demo').addEventListener('click', function () {
      if (state.busy) return;
      parseImportText(SAMPLE, '示例.csv');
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

  // 选择文件后立即校验：后缀、大小、表头、条数；错误不等到点击导入。
  function readImportFile(file) {
    if (!file) return;
    if (!/\.csv$/i.test(file.name || '')) { showImportError('请选择 .csv 文件'); return; }
    if (file.size > 20 * 1024 * 1024) { showImportError('文件超过 20 MB'); return; }
    var reader = new root.FileReader();
    reader.onload = function () {
      parseImportText(String(reader.result || '').replace(/^\uFEFF/, ''), file.name);
    };
    reader.onerror = function () { showImportError('读取文件失败'); };
    reader.readAsText(file, 'utf-8');
  }

  function parseImportText(text, fname) {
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
    imp = { fname: parsed.fname, rows: parsed.rows };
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

    var rowsHtml = R.map(function (r) {
      var statusText = r.st === 'bad' ? (r.url ? '缺少密码' : '网址无效') : IMP_STL[r.st];
      var statusTitle = r.st === 'fdup'
        ? ' title="同一账号在文件里出现多次，只导入靠后的一行"' : '';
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
    preview.innerHTML = '<div class="sec"><h3>预览：' + esc(imp.fname) + '</h3>' +
      '<div class="row" id="impStats">' +
      '<span><span class="st new">新增</span> ' + count('new') + '</span>' +
      '<span><span class="st dup">密码不同</span> ' + dupCount + '</span>' +
      '<span><span class="st same">完全相同</span> ' + count('same') + '</span>' +
      '<span><span class="st fdup">文件内重复</span> ' + count('fdup') + '</span>' +
      '<span><span class="st bad">无法导入</span> ' + count('bad') + '</span>' +
      '<span class="sp"></span>' + dupAll + '</div>' +
      '<div class="tblwrap" id="impTblwrap"><table><colgroup><col><col><col><col><col><col></colgroup>' +
      '<thead><tr><th><input type="checkbox" id="ca"></th><th>名称</th><th>网址</th>' +
      '<th>用户名</th><th>状态</th><th>处理</th></tr></thead>' +
      '<tbody>' + rowsHtml + '</tbody></table></div>' +
      '<div class="note" id="impNote">「用 CSV 覆盖」时旧密码进入历史版本；「两个都保留」会另存为一个新账号。</div>' +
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
    // 预览区保持禁用（与 demo 一致），上传区恢复可用以便导入下一个文件。
    $$('#impA input, #impA button').forEach(function (el) { el.disabled = false; });
  }

  // ---------- 设置页与占位页 ----------

  function renderSettingsPage(main) {
    main.innerHTML = '<div class="page"><h2>设置</h2>' +
      '<div class="sec"><h3>备份</h3><div class="note">将在后续版本提供</div></div>' +
      '<div class="sec"><h3>永不保存的网站</h3><div class="note">将在后续版本提供</div></div>' +
      '<div class="sec"><h3>已删除</h3><div class="list" id="dlist"></div>' +
      '<div class="note">删除满 90 天后彻底清除。</div></div>' +
      '<div class="sec"><h3>修改主密码</h3><div class="note">将在后续版本提供</div></div>' +
      '<div class="sec"><h3>关于</h3><div class="grid2">' +
      '<label>版本</label><span>v' + esc(statusInfo.version || '…') + ' by Mr lin</span>' +
      '<label>油猴脚本</label><span class="mono">' + esc(root.location.origin + '/keydock.user.js') + '</span>' +
      '<label>数据目录</label><span class="mono">/kd/data/keydock.db</span>' +
      '</div></div></div>';

    var list = vault.deleted();
    var el = $('#dlist');
    if (!list.length) {
      el.innerHTML = '<div class="empty">没有</div>';
    } else {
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
  }

  function renderPlaceholderPage(main, title) {
    main.innerHTML = '<div class="page"><h2>' + esc(title) + '</h2>' +
      '<div class="sec"><div class="note">将在后续版本提供</div></div></div>';
  }

  // ---------- 启动 ----------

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
