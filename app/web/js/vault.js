/**
 * 密钥坞 KeyDock · 密码库逻辑模块 js/vault.js
 *
 * 管理后台与测试共用；不访问 document / window.localStorage，
 * 令牌与网络由注入的 KDApi 客户端负责，时钟与迭代次数可注入。
 */
(function (root) {
  'use strict';

  var BAD_URL_RE = /^https?:\/\/[^\s/]+/i;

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
    var cursor = 0;
    var lastSyncAt = 0;

    function needUnlocked() {
      if (state !== 'unlocked' || !vk) throw kdError('LOCKED', '密码库已锁定');
    }

    function resetCache() {
      items = {};
      groups = {};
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

    function lock() {
      state = 'locked';
      vk = null;
      resetCache();
      if (typeof api.setToken === 'function') api.setToken('');
    }

    var vault = {
      probe: probe,
      init: init,
      unlock: unlock,
      recover: recover,
      lock: lock,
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
      saveItem: saveItem,
      deleteItem: deleteItem,
      undeleteItem: undeleteItem,
      saveGroup: saveGroup,
      deleteGroup: deleteGroup,
      history: history,
      restoreHistory: restoreHistory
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
