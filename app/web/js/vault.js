/**
 * 密钥坞 KeyDock · 密码库逻辑模块 js/vault.js
 *
 * 管理后台与测试共用；不访问 document / window.localStorage，
 * 令牌与网络由注入的 KDApi 客户端负责，时钟与迭代次数可注入。
 */
(function (root) {
  'use strict';

  var BAD_URL_RE = /^https?:\/\/[^\s/]+/i;
  // 「永不保存」记录使用固定 AAD，防止与账号/分组密文互相挪用。
  var NEVER_SAVE_AAD = 'keydock-never-save';

  function kdError(code, message) {
    var err = new Error(message || code);
    err.name = 'KDError';
    err.code = code;
    return err;
  }

  function kdConflict(message) {
    var err = new Error(message || '冲突');
    err.name = 'KDConflict';
    err.code = 'CONFLICT';
    return err;
  }

  // 从网址中取主机名；URL 不可用时退回正则。
  function hostOf(url) {
    if (typeof url !== 'string') return '';
    try {
      if (typeof root.URL === 'function') {
        return new root.URL(url).host;
      }
    } catch (e) { /* 继续用正则 */ }
    var m = /^https?:\/\/([^\s/?#]+)/i.exec(url);
    return m ? m[1].replace(/^.*@/, '') : '';
  }

  /**
   * 创建密码库。
   * @param {Object} opts {api, crypto, now, iter}
   */
  function create(opts) {
    opts = opts || {};
    var api = opts.api;
    var C = opts.crypto || root.KDCrypto;
    if (!api || typeof api.call !== 'function') throw new Error('KDVault: 缺少 api');
    if (!C) throw new Error('KDVault: 缺少 crypto');
    var now = typeof opts.now === 'function' ? opts.now : function () { return Date.now(); };
    var iter = (opts.iter === undefined || opts.iter === null) ? C.KDF_ITER : opts.iter;

    var state = 'unknown';
    var vk = null;
    var items = {};
    var groups = {};
    // 永不保存记录：id -> {id, host}；只保存在内存，重新解锁时从 sync 拉取。
    var never = {};
    var cursor = 0;
    var lastSyncAt = 0;

    function needUnlocked() {
      if (state !== 'unlocked' || !vk) throw kdError('LOCKED', '密码库已锁定');
    }

    function resetCache() {
      items = {};
      groups = {};
      never = {};
      cursor = 0;
      lastSyncAt = 0;
    }

    function randomId() {
      var bytes = C.randomBytes(16);
      return C.b64encode(bytes)
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
    }

    function publicItem(e) {
      return {
        id: e.id, rev: e.rev, updatedAt: e.updatedAt,
        title: e.title || '', url: e.url || '', username: e.username || '',
        password: e.password || '', groupId: e.groupId || ''
      };
    }

    function publicDeleted(e) {
      var it = publicItem(e);
      it.deletedAt = e.deletedAt || 0;
      return it;
    }

    // 把服务端 item 合并进内存缓存（解密失败时尽量保留旧明文）。
    async function applyItem(it) {
      var prev = items[it.id];
      var entry = {
        id: it.id, rev: it.rev, updatedAt: it.updatedAt,
        deleted: !!it.deleted, deletedAt: it.deletedAt || 0,
        title: prev ? prev.title : '', url: prev ? prev.url : '',
        username: prev ? prev.username : '', password: prev ? prev.password : '',
        groupId: prev ? prev.groupId : ''
      };
      if (it.cipher) {
        try {
          var plain = await C.decItem(vk, it.cipher, C.itemAAD(it.id, it.rev));
          if (plain && typeof plain === 'object') {
            entry.title = plain.title || '';
            entry.url = plain.url || '';
            entry.username = plain.username || '';
            entry.password = plain.password || '';
            entry.groupId = plain.groupId || '';
          }
        } catch (e) {
          // 解不开时保留旧明文；删除条目通常无需解密。
        }
      }
      items[it.id] = entry;
    }

    async function applyGroup(g) {
      var prev = groups[g.id];
      var entry = {
        id: g.id, sort: g.sort, updatedAt: g.updatedAt,
        deleted: !!g.deleted, name: prev ? prev.name : ''
      };
      if (g.cipher) {
        try {
          var plain = await C.decItem(vk, g.cipher, C.itemAAD(g.id, 1));
          if (plain && typeof plain === 'object') entry.name = plain.name || '';
        } catch (e) { /* 保留旧名称 */ }
      }
      groups[g.id] = entry;
    }

    // 主机名规范化：去掉首尾空白与 www. 前缀（与「永不保存」的 id 规则一致）。
    function normalizeNeverHost(host) {
      var h = String(host === undefined || host === null ? '' : host).trim();
      h = h.replace(/^www\./i, '');
      return h;
    }

    // id = 'ns-' + base64url(host)；base64 去填充，长度不足 8 位追加 '-pad'。
    function newNeverId(host) {
      var encoded = '';
      if (typeof TextEncoder === 'function') {
        var bytes = new TextEncoder().encode(host);
        encoded = C.b64encode(bytes);
      } else {
        encoded = C.b64encode(new Uint8Array(0));
      }
      encoded = encoded.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      var id = 'ns-' + encoded;
      // 服务端要求 8–64 位；超长主机名截断编码部分，避免超过上限。
      if (id.length > 64) id = id.slice(0, 64);
      while (id.length < 8) id += '-pad';
      return id;
    }

    // 应用服务端下发的一条永不保存记录；解密失败只跳过该条。
    async function applyNeverSave(n) {
      if (!n || !n.id) return;
      if (n.deleted) {
        delete never[n.id];
        return;
      }
      if (!n.cipher) {
        delete never[n.id];
        return;
      }
      try {
        var plain = await C.decItem(vk, n.cipher, NEVER_SAVE_AAD);
        var host = plain && typeof plain === 'object' ? normalizeNeverHost(plain.host) : '';
        if (!host) {
          delete never[n.id];
          return;
        }
        never[n.id] = { id: String(n.id), host: host };
      } catch (e) {
        // AAD / 密文不符按「密文损坏」跳过，不中断整个列表。
        console.warn('KDVault: 永不保存记录解密失败，已跳过', n.id);
      }
    }

    function neverList() {
      var out = [];
      for (var key in never) {
        if (!Object.prototype.hasOwnProperty.call(never, key)) continue;
        out.push({ id: never[key].id, host: never[key].host });
      }
      out.sort(function (a, b) {
        return a.host < b.host ? -1 : (a.host > b.host ? 1 : 0);
      });
      return out;
    }

    // 推送一条永不保存变更；失败时抛出，调用方不保留本地变更。
    async function pushNeverSave(payload) {
      var res = await api.call('POST', '/sync/push', { neverSave: [payload] });
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      return result;
    }

    async function addNeverSave(host) {
      needUnlocked();
      var h = normalizeNeverHost(host);
      if (!h) throw kdError('BAD_HOST', '网站主机名为空');
      var id = newNeverId(h);
      // 同 host 幂等：已存在直接返回，不重复推送。
      if (never[id]) return { id: id, host: never[id].host };
      var cipher = await C.encItem(vk, { host: h }, NEVER_SAVE_AAD);
      await pushNeverSave({ id: id, cipher: cipher, deleted: false });
      never[id] = { id: id, host: h };
      return { id: id, host: h };
    }

    async function removeNeverSave(id) {
      needUnlocked();
      id = String(id === undefined || id === null ? '' : id);
      if (!never[id]) throw kdError('NOT_FOUND', '该网站不在永不保存列表');
      await pushNeverSave({ id: id, cipher: '', deleted: true });
      delete never[id];
    }

    // 循环拉取直到 more=false。
    async function sync() {
      needUnlocked();
      for (var loop = 0; loop < 1000; loop++) {
        var res = await api.call('GET', '/sync?since=' + encodeURIComponent(String(cursor)));
        if (!res) break;
        var list = res.items || [];
        for (var i = 0; i < list.length; i++) await applyItem(list[i]);
        var glist = res.groups || [];
        for (var j = 0; j < glist.length; j++) await applyGroup(glist[j]);
        var nlist = res.neverSave || [];
        for (var k = 0; k < nlist.length; k++) await applyNeverSave(nlist[k]);
        var nextCursor = typeof res.cursor === 'number' ? res.cursor : cursor;
        var prevCursor = cursor;
        if (nextCursor > cursor) cursor = nextCursor;
        if (!res.more) break;
        if (cursor === prevCursor) {
          // cursor 未前进且 more=true，避免死循环。
          break;
        }
      }
      lastSyncAt = now();
    }

    // 推送一条 item；superseded 时更新缓存并抛 KDConflict。
    async function pushItem(payload, localEntry) {
      var res = await api.call('POST', '/sync/push', { items: [payload] });
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      if (result.status === 'superseded') {
        if (result.current) await applyItem(result.current);
        var err = kdConflict('该账号已在其他设备修改');
        err.current = result.current || null;
        throw err;
      }
      items[payload.id] = localEntry;
      return localEntry;
    }

    // 推送一条 group；冲突时同样更新缓存并抛 KDConflict。
    async function pushGroup(payload, localEntry) {
      var res = await api.call('POST', '/sync/push', { groups: [payload] });
      var result = res && res.results && res.results[0];
      if (!result) throw kdError('PUSH_FAILED', '服务端未返回推送结果');
      if (typeof result.serverAt === 'number' && result.serverAt > cursor) {
        cursor = result.serverAt;
      }
      if (result.status === 'rejected') {
        throw kdError(result.code || 'REJECTED', '推送被拒绝：' + (result.code || ''));
      }
      if (result.status === 'superseded') {
        if (result.current) await applyGroup(result.current);
        throw kdConflict('该分组已在其他设备修改');
      }
      groups[payload.id] = localEntry;
      return localEntry;
    }

    async function saveItem(input) {
      needUnlocked();
      input = input || {};
      var url = String(input.url || '').trim();
      if (!BAD_URL_RE.test(url)) throw kdError('BAD_URL', '网址必须以 http:// 或 https:// 开头');
      var title = String(input.title || '').trim();
      if (!title) title = hostOf(url);
      var username = String(input.username || '');
      var password = String(input.password || '');
      var groupId = String(input.groupId || '');

      var id = input.id ? String(input.id) : randomId();
      var prev = input.id ? items[id] : null;
      if (input.id && (!prev || prev.deleted)) throw kdError('NOT_FOUND', '账号不存在');
      var rev = prev ? prev.rev + 1 : 1;
      var updatedAt = now();
      var plain = { title: title, url: url, username: username, password: password, groupId: groupId };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: false, deletedAt: 0,
        title: title, url: url, username: username, password: password, groupId: groupId
      };
      return pushItem({
        id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: false
      }, entry).then(publicItem);
    }

    async function deleteItem(id) {
      needUnlocked();
      var prev = items[id];
      if (!prev || prev.deleted) throw kdError('NOT_FOUND', '账号不存在');
      var rev = prev.rev + 1;
      var updatedAt = now();
      var plain = {
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: true, deletedAt: updatedAt,
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      await pushItem({ id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: true }, entry);
    }

    async function undeleteItem(id) {
      needUnlocked();
      var prev = items[id];
      if (!prev || !prev.deleted) throw kdError('NOT_FOUND', '已删除账号不存在');
      var rev = prev.rev + 1;
      var updatedAt = now();
      var plain = {
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      var cipher = await C.encItem(vk, plain, C.itemAAD(id, rev));
      var entry = {
        id: id, rev: rev, updatedAt: updatedAt, deleted: false, deletedAt: 0,
        title: prev.title, url: prev.url, username: prev.username,
        password: prev.password, groupId: prev.groupId
      };
      await pushItem({ id: id, cipher: cipher, rev: rev, updatedAt: updatedAt, deleted: false }, entry);
    }

    async function saveGroup(input) {
      needUnlocked();
      input = input || {};
      var name = String(input.name || '').trim();
      if (name.length < 1 || name.length > 20) {
        throw kdError('BAD_GROUP_NAME', '分组名称须为 1–20 个字符');
      }
      var id = input.id ? String(input.id) : randomId();
      var prev = input.id ? groups[id] : null;
      if (input.id && (!prev || prev.deleted)) throw kdError('NOT_FOUND', '分组不存在');
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        if (g.deleted || g.id === id) continue;
        if (g.name === name) throw kdError('DUP_GROUP_NAME', '已有同名分组');
      }
      var sort = prev ? prev.sort : nextGroupSort();
      var updatedAt = now();
      var cipher = await C.encItem(vk, { name: name }, C.itemAAD(id, 1));
      var entry = { id: id, name: name, sort: sort, updatedAt: updatedAt, deleted: false };
      await pushGroup({ id: id, cipher: cipher, sort: sort, updatedAt: updatedAt, deleted: false }, entry);
      return { id: id, name: name, sort: sort };
    }

    function nextGroupSort() {
      var max = 0;
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        if (groups[key].sort > max) max = groups[key].sort;
      }
      return max + 1;
    }

    async function deleteGroup(id) {
      needUnlocked();
      var g = groups[id];
      if (!g || g.deleted) throw kdError('NOT_FOUND', '分组不存在');
      // 先逐条把组内账号改为未分组（每条 rev+1 并推送）。
      var list = [];
      for (var key in items) {
        if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
        if (!items[key].deleted && items[key].groupId === id) list.push(items[key]);
      }
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        await saveItem({
          id: it.id, title: it.title, url: it.url, username: it.username,
          password: it.password, groupId: ''
        });
      }
      var updatedAt = now();
      var cipher = await C.encItem(vk, { name: g.name }, C.itemAAD(id, 1));
      var entry = { id: id, name: g.name, sort: g.sort, updatedAt: updatedAt, deleted: true };
      await pushGroup({ id: id, cipher: cipher, sort: g.sort, updatedAt: updatedAt, deleted: true }, entry);
    }

    async function history(id) {
      needUnlocked();
      var list = await api.call('GET', '/items/' + encodeURIComponent(id) + '/history');
      list = list || [];
      var out = [];
      for (var i = 0; i < list.length; i++) {
        var he = list[i];
        var row = {
          historyId: he.id, replacedAt: he.replacedAt, reason: he.reason,
          password: null, title: null, username: null, url: null
        };
        try {
          var plain = await C.decItem(vk, he.cipher, C.itemAAD(id, he.rev));
          if (plain && typeof plain === 'object') {
            row.password = plain.password === undefined ? null : plain.password;
            row.title = plain.title === undefined ? null : plain.title;
            row.username = plain.username === undefined ? null : plain.username;
            row.url = plain.url === undefined ? null : plain.url;
          }
        } catch (e) {
          // 解不开的条目 password 保持 null。
        }
        out.push(row);
      }
      return out;
    }

    async function restoreHistory(id, historyId) {
      needUnlocked();
      var current = items[id];
      if (!current || current.deleted) throw kdError('NOT_FOUND', '账号不存在');
      var list = await api.call('GET', '/items/' + encodeURIComponent(id) + '/history');
      list = list || [];
      var he = null;
      for (var i = 0; i < list.length; i++) {
        if (String(list[i].id) === String(historyId)) { he = list[i]; break; }
      }
      if (!he) throw kdError('NOT_FOUND', '历史版本不存在');
      var plain;
      try {
        plain = await C.decItem(vk, he.cipher, C.itemAAD(id, he.rev));
      } catch (e) {
        throw kdError('DECRYPT_FAILED', '历史版本无法解密');
      }
      var rev = current.rev + 1;
      var updatedAt = now();
      var data = {
        title: plain.title || '', url: plain.url || '',
        username: plain.username || '', password: plain.password || '',
        groupId: plain.groupId || ''
      };
      var cipher = await C.encItem(vk, data, C.itemAAD(id, rev));
      await api.call('POST', '/items/' + encodeURIComponent(id) + '/restore', {
        historyId: he.id, cipher: cipher, rev: rev, updatedAt: updatedAt
      });
      current.rev = rev;
      current.updatedAt = updatedAt;
      current.deleted = false;
      current.deletedAt = 0;
      current.title = data.title;
      current.url = data.url;
      current.username = data.username;
      current.password = data.password;
      current.groupId = data.groupId;
      return publicItem(current);
    }

    function groupsList() {
      var out = [];
      for (var key in groups) {
        if (!Object.prototype.hasOwnProperty.call(groups, key)) continue;
        var g = groups[key];
        if (g.deleted) continue;
        out.push({ id: g.id, name: g.name, sort: g.sort });
      }
      out.sort(function (a, b) {
        if (a.sort !== b.sort) return a.sort - b.sort;
        return a.name < b.name ? -1 : (a.name > b.name ? 1 : 0);
      });
      return out;
    }

    function activeItems() {
      var out = [];
      for (var key in items) {
        if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
        if (!items[key].deleted) out.push(items[key]);
      }
      return out;
    }

    function filtered(query) {
      query = query || {};
      var group = query.group === undefined ? 'all' : String(query.group);
      var q = String(query.q || '').trim().toLowerCase();
      var out = [];
      var list = activeItems();
      for (var i = 0; i < list.length; i++) {
        var it = list[i];
        if (group === 'none') {
          if (it.groupId) continue;
        } else if (group !== 'all' && it.groupId !== group) {
          continue;
        }
        if (q) {
          var hay = (it.title + '\n' + it.url + '\n' + it.username).toLowerCase();
          if (hay.indexOf(q) < 0) continue;
        }
        out.push(it);
      }
      out.sort(function (a, b) { return b.updatedAt - a.updatedAt; });
      return out.map(publicItem);
    }

    function counts() {
      var result = { all: 0, none: 0 };
      var list = groupsList();
      for (var i = 0; i < list.length; i++) result[list[i].id] = 0;
      var act = activeItems();
      for (var j = 0; j < act.length; j++) {
        var it = act[j];
        result.all += 1;
        if (!it.groupId) result.none += 1;
        else if (Object.prototype.hasOwnProperty.call(result, it.groupId)) result[it.groupId] += 1;
      }
      return result;
    }

    function probe() {
      if (state === 'unlocked') return Promise.resolve(state);
      return api.call('GET', '/status', null, { auth: false }).then(function (res) {
        state = (res && res.inited) ? 'locked' : 'uninit';
        return state;
      });
    }

    async function init(password, deviceName) {
      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var rkSalt = C.randomBytes(C.SALT_LEN);
      var vaultKey = await C.newVaultKey();
      var mk = await C.deriveMaster(password, kdfSalt, iter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, vaultKey);
      var recoveryKey = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, iter);
      var rkAuth = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, vaultKey);

      await api.call('POST', '/init', {
        kdfSalt: C.b64encode(kdfSalt),
        kdfIter: iter,
        authKey: C.b64encode(authKey),
        wrappedVK: wrappedVK,
        rkSalt: C.b64encode(rkSalt),
        rkAuth: C.b64encode(rkAuth),
        wrappedVKRk: wrappedVKRk,
        deviceName: deviceName || ''
      }, { auth: false });

      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      lastSyncAt = now();
      return { recoveryKey: recoveryKey };
    }

    async function unlock(password, deviceName) {
      var pre = await api.call('GET', '/prelogin', null, { auth: false });
      var kdfSalt = C.b64decode(pre.kdfSalt);
      var mk = await C.deriveMaster(password, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var res = await api.call('POST', '/login', {
        authKey: C.b64encode(authKey),
        deviceName: deviceName || ''
      }, { auth: false });
      var vaultKey = await C.unwrapVK(wk, res.wrappedVK);
      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      await sync();
      return true;
    }

    async function recover(recoveryKey, newPassword, deviceName) {
      var pre = await api.call('GET', '/recover/prelogin', null, { auth: false });
      var oldSalt = C.b64decode(pre.rkSalt);
      var oldMk = await C.deriveFromRecovery(recoveryKey, oldSalt, pre.kdfIter);
      var oldRkAuth = await C.deriveAuth(oldMk);
      var oldRkWk = await C.deriveWrapKey(oldMk);
      // recover/prelogin 返回当前 wrappedVKRk，用旧恢复密钥解出库密钥 VK。
      // 解不开说明恢复密钥不正确（或密文损坏），统一按认证失败处理。
      var vaultKey;
      try {
        vaultKey = await C.unwrapVK(oldRkWk, pre.wrappedVKRk);
      } catch (e) {
        throw kdError('AUTH_FAILED', '恢复密钥错误');
      }

      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var mk = await C.deriveMaster(newPassword, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, vaultKey);

      var rkSalt = C.randomBytes(C.SALT_LEN);
      var newRk = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(newRk, rkSalt, pre.kdfIter);
      var rkAuthNew = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, vaultKey);

      await api.call('POST', '/recover', {
        rkAuth: C.b64encode(oldRkAuth),
        kdfSalt: C.b64encode(kdfSalt),
        authKey: C.b64encode(authKey),
        wrappedVK: wrappedVK,
        rkSalt: C.b64encode(rkSalt),
        rkAuthNew: C.b64encode(rkAuthNew),
        wrappedVKRk: wrappedVKRk,
        deviceName: deviceName || ''
      }, { auth: false });

      vk = vaultKey;
      resetCache();
      state = 'unlocked';
      await sync();
      return { recoveryKey: newRk };
    }

    // 修改主密码：验证旧密码 → rekey/begin → 用旧 VK 解密全部密文 →
    // 生成新密钥与新恢复密钥 → 用新 VK 全量重加密 → rekey/commit。
    // onStep({step,total?,done?,message}) 供 UI 渲染日志与进度。
    async function changeMasterPassword(oldPw, newPw, onStep) {
      needUnlocked();
      var step = typeof onStep === 'function' ? onStep : function () {};

      step({ step: 'verify', message: '验证当前主密码' });
      var pre = await api.call('GET', '/prelogin', null, { auth: false });
      var oldSalt = C.b64decode(pre.kdfSalt);
      var oldMk = await C.deriveMaster(oldPw, oldSalt, pre.kdfIter);
      var oldAuth = await C.deriveAuth(oldMk);

      var begin;
      try {
        begin = await api.call('POST', '/rekey/begin', { authKey: C.b64encode(oldAuth) });
      } catch (e) {
        if (e && e.code === 'AUTH_FAILED') throw kdError('AUTH_FAILED', '当前主密码错误');
        if (e && e.code === 'REKEY_IN_PROGRESS') {
          throw kdError('REKEY_IN_PROGRESS', '已有进行中的修改，请 10 分钟后再试');
        }
        throw e;
      }
      if (!begin) throw kdError('REKEY_FAILED', '服务端未返回 rekey 数据');
      step({ step: 'backup', message: '服务端自动备份 → ' + (begin.backup || '（未命名备份）') });

      var oldVaultKey = vk;
      var srcItems = begin.items || [];
      var srcHistory = begin.history || [];
      var srcGroups = begin.groups || [];
      var srcNever = begin.neverSave || [];

      // 先用旧库密钥解开全部密文（含已删除条目的密文与历史版本）。
      var decItems = [];
      var i;
      for (i = 0; i < srcItems.length; i++) {
        var it = srcItems[i];
        var itemPlain = null;
        if (it.cipher) itemPlain = await C.decItem(oldVaultKey, it.cipher, C.itemAAD(it.id, it.rev));
        if (!itemPlain && !it.deleted) throw kdError('DECRYPT_FAILED', '账号密文无法解密：' + it.id);
        decItems.push({ meta: it, plain: itemPlain });
      }
      var decHistory = [];
      for (i = 0; i < srcHistory.length; i++) {
        var he = srcHistory[i];
        if (!he.cipher) throw kdError('DECRYPT_FAILED', '历史版本密文缺失：' + he.id);
        var historyPlain = await C.decItem(oldVaultKey, he.cipher, C.itemAAD(he.itemId, he.rev));
        decHistory.push({ meta: he, plain: historyPlain });
      }
      var decGroups = [];
      for (i = 0; i < srcGroups.length; i++) {
        var gr = srcGroups[i];
        var groupPlain = null;
        if (gr.cipher) groupPlain = await C.decItem(oldVaultKey, gr.cipher, C.itemAAD(gr.id, 1));
        if (!groupPlain && !gr.deleted) throw kdError('DECRYPT_FAILED', '分组密文无法解密：' + gr.id);
        decGroups.push({ meta: gr, plain: groupPlain });
      }
      var decNever = [];
      for (i = 0; i < srcNever.length; i++) {
        var nv = srcNever[i];
        var neverPlain = null;
        if (nv.cipher) neverPlain = await C.decItem(oldVaultKey, nv.cipher, NEVER_SAVE_AAD);
        if (!neverPlain && !nv.deleted) throw kdError('DECRYPT_FAILED', '永不保存密文无法解密：' + nv.id);
        decNever.push({ meta: nv, plain: neverPlain });
      }

      step({ step: 'keys', message: '生成新的库密钥' });
      var kdfSalt = C.randomBytes(C.SALT_LEN);
      var newVaultKey = await C.newVaultKey();
      var mk = await C.deriveMaster(newPw, kdfSalt, pre.kdfIter);
      var authKey = await C.deriveAuth(mk);
      var wk = await C.deriveWrapKey(mk);
      var wrappedVK = await C.wrapVK(wk, newVaultKey);
      // 用户已裁决：修改主密码后恢复密钥换新，旧恢复密钥立即作废。
      var rkSalt = C.randomBytes(C.SALT_LEN);
      var recoveryKey = C.newRecoveryKey();
      var rkMk = await C.deriveFromRecovery(recoveryKey, rkSalt, pre.kdfIter);
      var rkAuth = await C.deriveAuth(rkMk);
      var rkWk = await C.deriveWrapKey(rkMk);
      var wrappedVKRk = await C.wrapVK(rkWk, newVaultKey);

      var total = decItems.length + decHistory.length + decGroups.length + decNever.length;
      step({
        step: 'encrypt', total: total, done: 0,
        message: '重新加密 ' + total + ' 条记录（含历史版本）…'
      });
      var done = 0;
      async function tick() {
        done += 1;
        step({ step: 'encrypt', total: total, done: done });
      }

      var outItems = [];
      for (i = 0; i < decItems.length; i++) {
        var di = decItems[i];
        // 已删除条目允许空密文；未删除条目必须能重新加密。
        var itemCipher = di.plain
          ? await C.encItem(newVaultKey, di.plain, C.itemAAD(di.meta.id, di.meta.rev))
          : '';
        outItems.push({ id: di.meta.id, cipher: itemCipher });
        await tick();
      }
      var outHistory = [];
      for (i = 0; i < decHistory.length; i++) {
        var dh = decHistory[i];
        outHistory.push({
          id: dh.meta.id,
          cipher: await C.encItem(newVaultKey, dh.plain, C.itemAAD(dh.meta.itemId, dh.meta.rev))
        });
        await tick();
      }
      var outGroups = [];
      for (i = 0; i < decGroups.length; i++) {
        var dg = decGroups[i];
        var groupCipher = dg.plain
          ? await C.encItem(newVaultKey, dg.plain, C.itemAAD(dg.meta.id, 1))
          : '';
        outGroups.push({ id: dg.meta.id, cipher: groupCipher });
        await tick();
      }
      var outNever = [];
      for (i = 0; i < decNever.length; i++) {
        var dn = decNever[i];
        var neverCipher = dn.plain ? await C.encItem(newVaultKey, dn.plain, NEVER_SAVE_AAD) : '';
        outNever.push({ id: dn.meta.id, cipher: neverCipher });
        await tick();
      }

      step({ step: 'commit', message: '提交（单个事务）' });
      await api.call('POST', '/rekey/commit', {
        rekeyId: begin.rekeyId,
        vaultVersion: begin.vaultVersion,
        vault: {
          kdfSalt: C.b64encode(kdfSalt),
          kdfIter: pre.kdfIter,
          authKey: C.b64encode(authKey),
          wrappedVK: wrappedVK,
          rkSalt: C.b64encode(rkSalt),
          rkAuth: C.b64encode(rkAuth),
          wrappedVKRk: wrappedVKRk
        },
        items: outItems,
        history: outHistory,
        groups: outGroups,
        neverSave: outNever
      }, { timeout: 120000 });

      // 本地缓存按新库密钥重建；cursor 保留，避免下次同步全量重拉。
      function plainField(plain, prev, key, dflt) {
        if (plain && plain[key] !== undefined && plain[key] !== null) return plain[key];
        if (prev && prev[key] !== undefined && prev[key] !== null) return prev[key];
        return dflt;
      }
      var newItems = {};
      for (i = 0; i < decItems.length; i++) {
        var mi = decItems[i];
        var prevItem = items[mi.meta.id];
        newItems[mi.meta.id] = {
          id: mi.meta.id, rev: mi.meta.rev, updatedAt: mi.meta.updatedAt,
          deleted: !!mi.meta.deleted, deletedAt: mi.meta.deletedAt || 0,
          title: plainField(mi.plain, prevItem, 'title', ''),
          url: plainField(mi.plain, prevItem, 'url', ''),
          username: plainField(mi.plain, prevItem, 'username', ''),
          password: plainField(mi.plain, prevItem, 'password', ''),
          groupId: plainField(mi.plain, prevItem, 'groupId', '')
        };
      }
      var newGroups = {};
      for (i = 0; i < decGroups.length; i++) {
        var mg = decGroups[i];
        var prevGroup = groups[mg.meta.id];
        newGroups[mg.meta.id] = {
          id: mg.meta.id, sort: mg.meta.sort, updatedAt: mg.meta.updatedAt,
          deleted: !!mg.meta.deleted,
          name: plainField(mg.plain, prevGroup, 'name', '')
        };
      }
      var newNever = {};
      for (i = 0; i < decNever.length; i++) {
        var mn = decNever[i];
        if (mn.meta.deleted || !mn.plain) continue;
        var mnHost = normalizeNeverHost(mn.plain.host);
        if (mnHost) newNever[mn.meta.id] = { id: mn.meta.id, host: mnHost };
      }

      vk = newVaultKey;
      items = newItems;
      groups = newGroups;
      never = newNever;
      lastSyncAt = now();

      step({ step: 'done', message: '其他设备的令牌已失效' });
      // 新恢复密钥只通过返回值交给 UI 展示，不写入任何存储。
      return { recoveryKey: recoveryKey };
    }

    function lock() {
      state = 'locked';
      vk = null;
      resetCache();
      if (typeof api.setToken === 'function') api.setToken('');
    }

    // 导出库密钥原始字节：仅供油猴脚本把解锁状态暂存到本浏览器会话。
    // 管理后台使用原生 Web Crypto，VK 是不可导出的 CryptoKey，返回空串表示不支持。
    function exportVK() {
      needUnlocked();
      if (vk instanceof Uint8Array) return C.b64encode(vk);
      if (typeof ArrayBuffer !== 'undefined' && vk instanceof ArrayBuffer) {
        return C.b64encode(new Uint8Array(vk));
      }
      return '';
    }

    // 用暂存的库密钥恢复解锁状态；令牌由调用方通过 api.setToken 设置。
    function resumeVK(encoded) {
      var raw = null;
      try { raw = C.b64decode(String(encoded || '')); } catch (e) { raw = null; }
      if (raw && !(raw instanceof Uint8Array)) {
        try { raw = new Uint8Array(raw); } catch (e) { raw = null; }
      }
      if (!raw || raw.length !== 32) throw kdError('BAD_SESSION', '本机会话数据无效');
      vk = raw;
      resetCache();
      state = 'unlocked';
      lastSyncAt = now();
    }

    var vault = {
      probe: probe,
      init: init,
      unlock: unlock,
      recover: recover,
      lock: lock,
      exportVK: exportVK,
      resumeVK: resumeVK,
      sync: sync,
      items: function () { needUnlocked(); return activeItems().map(publicItem); },
      deleted: function () {
        needUnlocked();
        var out = [];
        for (var key in items) {
          if (!Object.prototype.hasOwnProperty.call(items, key)) continue;
          if (items[key].deleted) out.push(publicDeleted(items[key]));
        }
        out.sort(function (a, b) { return b.deletedAt - a.deletedAt; });
        return out;
      },
      groups: function () { needUnlocked(); return groupsList(); },
      filter: function (query) { needUnlocked(); return filtered(query); },
      counts: function () { needUnlocked(); return counts(); },
      neverSave: function () { needUnlocked(); return neverList(); },
      addNeverSave: addNeverSave,
      removeNeverSave: removeNeverSave,
      saveItem: saveItem,
      deleteItem: deleteItem,
      undeleteItem: undeleteItem,
      saveGroup: saveGroup,
      deleteGroup: deleteGroup,
      history: history,
      restoreHistory: restoreHistory,
      changeMasterPassword: changeMasterPassword
    };
    Object.defineProperty(vault, 'state', {
      enumerable: true,
      get: function () { return state; }
    });
    return vault;
  }

  var KDVault = { create: create };
  root.KDVault = KDVault;
  if (typeof module !== 'undefined' && module.exports) module.exports = KDVault;
})(typeof globalThis !== 'undefined' ? globalThis : this);
