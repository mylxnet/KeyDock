'use strict';
// S3-T04 KDVault（stage3_interfaces.md 第 3 节）对真实服务验证：
// 自建临时 HTTPS 服务（临时证书、临时 KD_ROOT），iter=100000，注入时钟。
// 覆盖：状态流转、错误主密码、locked 抛错、filter/counts、saveItem 校验、分组规则、
//       deleteGroup 置空、delete/undelete、history/restoreHistory、两实例冲突、recover。

const { test } = require('node:test');
const assert = require('node:assert');
const h = require('./_s3_helpers.js');

const P1 = 'KeyDock-Test-2026';
const P2 = 'KeyDock-New-2026';
const P3 = 'KeyDock-Third-2026';
const RK_RE = /^[A-HJ-NP-Z2-9]{5}(-[A-HJ-NP-Z2-9]{5}){5}$/;
const ID_RE = /^[A-Za-z0-9_-]{22}$/;

function modules(t) {
  const KDApi = h.loadApi(t);
  if (!KDApi) return null;
  const KDVault = h.loadVault(t);
  if (!KDVault) return null;
  const KDCrypto = h.loadCrypto(t);
  if (!KDCrypto) return null;
  return { KDApi, KDVault, KDCrypto };
}

/** 启动服务并构造一个未初始化的 vault。 */
async function newVault(t, mods, nowFn) {
  const srv = await h.startServer(t);
  const dev = h.deviceId();
  const client = h.makeClient(mods.KDApi, srv.base, dev);
  return { srv, dev, client, vault: h.makeVault(mods.KDVault, mods.KDCrypto, client, nowFn) };
}

const item = (over) => Object.assign({
  title: '示例',
  url: 'https://example.com/login',
  username: 'user',
  password: 'pass-1',
  groupId: '',
}, over);

// 从已有条目取出 saveItem 需要的字段（避免把 rev/updatedAt 等只读字段回传）。
const from = (it, over) => Object.assign({
  id: it.id,
  title: it.title,
  url: it.url,
  username: it.username,
  password: it.password,
  groupId: it.groupId || '',
}, over);

test('S3-T04 状态流转、锁定、错误主密码', { timeout: 120000 }, async (t) => {
  const mods = modules(t);
  if (!mods) return;
  const clock = { t: 1700000000000 };
  const { vault } = await newVault(t, mods, () => clock.t);

  assert.strictEqual(vault.state, 'unknown', '创建后初始状态应为 unknown');

  const probed = await vault.probe();
  assert.strictEqual(probed, 'uninit', '未初始化时 probe 应返回 uninit');
  assert.strictEqual(vault.state, 'uninit');

  const initRes = await vault.init(P1, '测试设备');
  assert.ok(initRes && typeof initRes.recoveryKey === 'string', 'init 应返回 { recoveryKey }');
  assert.match(initRes.recoveryKey, RK_RE, `恢复密钥格式不符：${initRes.recoveryKey}`);
  assert.strictEqual(vault.state, 'unlocked');
  assert.deepStrictEqual(vault.items(), [], '初始化后条目应为空');

  vault.lock();
  assert.strictEqual(vault.state, 'locked');
  await h.expectFail(vault.sync(), ['LOCKED'], 'locked 下 sync');
  await h.expectFail(vault.saveItem(item({})), ['LOCKED'], 'locked 下 saveItem');
  await h.expectFail(vault.history('AAAAAAAAAAAAAAAAAAAAAA'), ['LOCKED'], 'locked 下 history');

  const err = await h.expectFail(vault.unlock('wrong-pass-0000', '测试设备'), ['AUTH_FAILED'], '错误主密码');
  assert.strictEqual(err.name, 'KDApiError', '错误主密码应抛 KDApiError');
  assert.strictEqual(vault.state, 'locked', '解锁失败后仍应为 locked');

  const probed2 = await vault.probe();
  assert.strictEqual(probed2, 'locked', '已初始化后 probe 应返回 locked');

  await vault.unlock(P1, '测试设备');
  assert.strictEqual(vault.state, 'unlocked', '正确主密码解锁后应为 unlocked');
});

test('S3-T04 条目、过滤、计数、分组、历史与删除', { timeout: 180000 }, async (t) => {
  const mods = modules(t);
  if (!mods) return;
  const clock = { t: 1700000000000 };
  const { vault } = await newVault(t, mods, () => clock.t);
  await vault.init(P1, '测试设备');
  const tick = () => { clock.t += 1000; return clock.t; };

  // ---- 分组规则 ----
  await vault.saveGroup({ name: '  工作  ' });
  const work = vault.groups().find((g) => g.name === '工作');
  assert.ok(work, '分组名应去掉首尾空白后保存为「工作」');
  await h.expectFail(vault.saveGroup({ name: '工作' }), ['DUP_GROUP_NAME'], '分组重名');
  await h.expectFail(vault.saveGroup({ name: '' }), ['BAD_GROUP_NAME'], '空分组名');
  await h.expectFail(vault.saveGroup({ name: '   ' }), ['BAD_GROUP_NAME'], '全空白分组名');
  await h.expectFail(vault.saveGroup({ name: 'x'.repeat(21) }), ['BAD_GROUP_NAME'], '21 字分组名');
  // 长度边界：1 与 20 字符均合法（接口第 3 节：1–20 字符）。
  await vault.saveGroup({ name: 'A' });
  assert.ok(vault.groups().some((g) => g.name === 'A'), '1 字分组名应合法');
  const twenty = 'B'.repeat(20);
  await vault.saveGroup({ name: twenty });
  assert.ok(vault.groups().some((g) => g.name === twenty), '20 字分组名应合法');
  // groups() 结构 [{id,name,sort}] 且按 sort、name 升序。
  const gs = vault.groups();
  for (const g of gs) {
    assert.ok(typeof g.id === 'string' && g.id.length > 0, 'group.id 应为非空字符串');
    assert.ok(typeof g.name === 'string', 'group.name 应为字符串');
    assert.strictEqual(typeof g.sort, 'number', 'group.sort 应为数字');
  }
  const gsSorted = [...gs].sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
  assert.deepStrictEqual(gs.map((g) => g.id), gsSorted.map((g) => g.id), 'groups() 应按 sort、name 升序');

  // ---- 新增条目 ----
  clock.t = tick();
  const t1 = await vault.saveItem(item({
    title: 'GitHub', url: 'https://github.com/login', username: 'Alice', password: 'pw-1', groupId: work.id,
  }));
  assert.match(t1.id, ID_RE, `新建 id 应为 22 位 base64url，实际 ${t1.id}`);
  assert.strictEqual(t1.rev, 1, '新建条目 rev 应为 1');
  assert.strictEqual(t1.updatedAt, clock.t, 'updatedAt 应取注入的 now');

  clock.t = tick();
  const t2 = await vault.saveItem(item({
    title: '淘宝', url: 'https://login.taobao.com', username: 'bob', password: 'pw-2', groupId: '',
  }));

  clock.t = tick();
  const t3 = await vault.saveItem(item({
    title: '', url: 'https://mail.example.com/inbox', username: 'carol', password: 'pw-3', groupId: work.id,
  }));
  assert.strictEqual(t3.title, 'mail.example.com', 'title 为空时应取主机名');

  // items() 结构：{id,rev,updatedAt,title,url,username,password,groupId}。
  for (const it of vault.items()) {
    for (const k of ['id', 'rev', 'updatedAt', 'title', 'url', 'username', 'password', 'groupId']) {
      assert.ok(Object.prototype.hasOwnProperty.call(it, k), `items() 条目缺少字段 ${k}`);
    }
  }

  // ---- saveItem 网址校验 ----
  for (const bad of ['example.com', 'ftp://example.com', 'http:// example.com', 'https:///x', '']) {
    await h.expectFail(vault.saveItem(item({ url: bad })), ['BAD_URL'], `非法网址 ${JSON.stringify(bad)}`);
  }

  // ---- filter / counts ----
  assert.deepStrictEqual(vault.filter({ q: 'github' }).map((i) => i.id), [t1.id], 'q 应不区分大小写匹配 title/url');
  assert.deepStrictEqual(vault.filter({ q: 'ALICE' }).map((i) => i.id), [t1.id], 'q 应匹配 username');
  assert.deepStrictEqual(vault.filter({ q: 'TAOBAO.COM' }).map((i) => i.id), [t2.id], 'q 应匹配 url');
  assert.deepStrictEqual(vault.filter({ group: 'all' }).map((i) => i.id), [t3.id, t2.id, t1.id], 'all 应按 updatedAt 降序');
  assert.deepStrictEqual(vault.filter({ group: 'none' }).map((i) => i.id), [t2.id], '未分组只含 groupId 为空的条目');
  assert.deepStrictEqual(vault.filter({ group: work.id }).map((i) => i.id), [t3.id, t1.id], '按分组过滤并按 updatedAt 降序');

  const counts = vault.counts();
  assert.strictEqual(counts.all, 3, 'counts.all 应为 3');
  assert.strictEqual(counts.none, 1, 'counts.none 应为 1');
  assert.strictEqual(counts[work.id], 2, '分组计数应为 2');

  // ---- 编辑与历史 ----
  clock.t = tick();
  const edited = await vault.saveItem(from(t1, { password: 'pw-1-new' }));
  assert.strictEqual(edited.id, t1.id);
  assert.strictEqual(edited.rev, 2, '编辑后 rev 应为 2');

  const hist = await vault.history(t1.id);
  assert.ok(hist.length >= 1, '编辑后应至少有一条历史');
  const old = hist.find((x) => x.password === 'pw-1');
  assert.ok(old, `历史中应有旧密码 pw-1，实际：${JSON.stringify(hist)}`);
  assert.ok(old.historyId !== undefined && old.historyId !== null, '历史条目应带 historyId');

  clock.t = tick();
  await vault.restoreHistory(t1.id, old.historyId);
  const restored = vault.items().find((i) => i.id === t1.id);
  assert.ok(restored, '恢复后条目应仍在 items() 中');
  assert.strictEqual(restored.password, 'pw-1', 'restoreHistory 后条目密码应恢复为历史版本');
  assert.ok(restored.rev > edited.rev, '恢复后 rev 应递增');

  // ---- deleteGroup：组内账号变未分组 ----
  clock.t = tick();
  await vault.deleteGroup(work.id);
  assert.ok(!vault.groups().some((g) => g.id === work.id), '分组应已删除');
  for (const it of vault.items()) {
    assert.ok(!it.groupId, `deleteGroup 后条目 ${it.id} 的 groupId 应为空，实际 ${it.groupId}`);
  }

  // ---- delete / undelete ----
  clock.t = tick();
  await vault.deleteItem(t2.id);
  assert.ok(!vault.items().some((i) => i.id === t2.id), '删除后 items 不应包含该条目');
  const del = vault.deleted().find((i) => i.id === t2.id);
  assert.ok(del, '删除后应出现在 deleted()');
  assert.ok(del.deletedAt > 0, 'deletedAt 应为正数');

  clock.t = tick();
  await vault.undeleteItem(t2.id);
  assert.ok(vault.items().some((i) => i.id === t2.id), '找回后 items 应包含该条目');
  assert.ok(!vault.deleted().some((i) => i.id === t2.id), '找回后 deleted() 不应包含该条目');
});

test('S3-T04 两实例冲突抛 KDConflict 且缓存更新为服务端版本', { timeout: 120000 }, async (t) => {
  const mods = modules(t);
  if (!mods) return;
  const base = 1700000000000;
  const srv = await h.startServer(t);

  const clockA = { t: base + 1000 };
  const clientA = h.makeClient(mods.KDApi, srv.base, h.deviceId());
  const vaultA = h.makeVault(mods.KDVault, mods.KDCrypto, clientA, () => clockA.t);
  await vaultA.init(P1, '设备A');

  const clockB = { t: base + 2000 };
  const clientB = h.makeClient(mods.KDApi, srv.base, h.deviceId());
  const vaultB = h.makeVault(mods.KDVault, mods.KDCrypto, clientB, () => clockB.t);
  assert.strictEqual(await vaultB.probe(), 'locked');

  clockA.t = base + 3000;
  const created = await vaultA.saveItem(item({ title: '共同条目', password: 'orig' }));

  await vaultB.unlock(P1, '设备B');
  assert.ok(vaultB.items().some((i) => i.id === created.id), '设备 B 解锁后应同步到设备 A 创建的条目');

  clockA.t = base + 6000;
  const aEdit = await vaultA.saveItem(from(created, { title: 'A 修改', password: 'from-A' }));
  assert.strictEqual(aEdit.rev, 2);

  clockB.t = base + 5000; // 早于服务端当前版本 → 冲突
  const conflict = await h.expectFail(
    vaultB.saveItem(from(created, { title: 'B 修改', password: 'from-B' })),
    ['KDConflict'],
    '旧版本覆盖',
  );
  t.diagnostic(`冲突错误：name=${conflict.name} code=${conflict.code}`);

  const after = vaultB.items().find((i) => i.id === created.id);
  assert.ok(after, '冲突后条目仍在 B 的缓存中');
  assert.strictEqual(after.title, 'A 修改', '冲突后缓存应更新为服务端版本');
  assert.strictEqual(after.password, 'from-A', '冲突后缓存密码应为服务端版本');
  assert.strictEqual(after.rev, 2, '冲突后缓存 rev 应为服务端 rev');
});

test('S3-T04 recover 后旧恢复密钥失效、新主密码可解锁', { timeout: 180000 }, async (t) => {
  const mods = modules(t);
  if (!mods) return;
  const { vault, srv } = await newVault(t, mods);
  const rk1 = (await vault.init(P1, '测试设备')).recoveryKey;

  const rec = await vault.recover(rk1, P2, '测试设备');
  assert.ok(rec && typeof rec.recoveryKey === 'string', 'recover 应返回新的 recoveryKey');
  assert.match(rec.recoveryKey, RK_RE);
  assert.notStrictEqual(rec.recoveryKey, rk1, 'recover 应生成新的恢复密钥');
  assert.strictEqual(vault.state, 'unlocked');

  vault.lock();
  await h.expectFail(vault.unlock(P1, '测试设备'), ['AUTH_FAILED'], 'recover 后旧主密码');
  await vault.unlock(P2, '测试设备');
  assert.strictEqual(vault.state, 'unlocked', '新主密码应能解锁');

  // 另一实例用旧 RK 恢复必须失败。
  const clientC = h.makeClient(mods.KDApi, srv.base, h.deviceId());
  const vaultC = h.makeVault(mods.KDVault, mods.KDCrypto, clientC);
  await vaultC.probe();
  await h.expectFail(vaultC.recover(rk1, P3, '设备C'), ['AUTH_FAILED'], '旧恢复密钥');

  // 新 RK 仍可用。
  const rec2 = await vaultC.recover(rec.recoveryKey, P3, '设备C');
  assert.match(rec2.recoveryKey, RK_RE);
  assert.strictEqual(vaultC.state, 'unlocked');
});

test('S3-T04 locked 状态读方法抛 LOCKED（接口第 3 节「所有方法」）', { timeout: 120000 }, async (t) => {
  const mods = modules(t);
  if (!mods) return;
  const { vault } = await newVault(t, mods);
  await vault.init(P1, '测试设备');
  vault.lock();
  assert.strictEqual(vault.state, 'locked');

  const expectLocked = async (fn, where) => {
    let err = null;
    try { await fn(); } catch (e) { err = e; }
    assert.ok(err, `${where}: locked 状态下应抛错`);
    assert.strictEqual(err.code, 'LOCKED', `${where}: code 应为 LOCKED，实际 ${err.code}`);
  };

  await expectLocked(() => vault.items(), 'items()');
  await expectLocked(() => vault.deleted(), 'deleted()');
  await expectLocked(() => vault.groups(), 'groups()');
  await expectLocked(() => vault.filter({ q: '' }), 'filter()');
  await expectLocked(() => vault.counts(), 'counts()');
});
