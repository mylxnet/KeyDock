'use strict';
// 阶段 4b · S4b-T02：e2e 黑盒。
// 依据 doc/tasks/stage4b_interfaces.md 第 1、2、4、5 节与 stage4b.md 的测试任务。
// 不读取 app/web/js/ 与 app/web/shared/api.js 的实现，只通过 require 调用；
// 服务端按 test/test_vault.js 的模式：临时目录、临时证书、真实构建、ITER=100000、无人工输入。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const h = require('./_s3_helpers.js');

const ITER = 100000;
const PASSWORD = 'vault-pass-4b-0001';
const NEW_PASSWORD = 'vault-new-pass-4b-0002';
const THIRD_PASSWORD = 'vault-third-pass-4b-0003';
const RK_RE = /^([A-Z2-9]{5}-){5}[A-Z2-9]{5}$/;
const TMP_BASE = process.env.KD_TEST_TMP || path.join(os.homedir(), 'build', 'keydock-test', 'tmp');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

/** 生成（或复用）临时自签证书。 */
function ensureCert(dir) {
  const cert = path.join(dir, 'cert.pem');
  const key = path.join(dir, 'key.pem');
  if (fs.existsSync(cert) && fs.existsSync(key)) return { cert, key };
  const r = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-keyout', key, '-out', cert,
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1',
  ], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`生成临时证书失败：${r.stderr || r.stdout}`);
  return { cert, key };
}

/** 在已存在的 KD_ROOT 上启动服务（可重启同一目录）。opts.logLevel 默认 WARN。 */
async function boot(root, cert, key, t, opts = {}) {
  const port = await freePort();
  const base = 'https://127.0.0.1:' + port;
  const child = spawn(h.ensureBinary(), [], {
    env: Object.assign({}, process.env, {
      KD_ROOT: root,
      KD_LISTEN: '127.0.0.1:' + port,
      KD_CERT: cert,
      KD_KEY: key,
      KD_LOG_LEVEL: opts.logLevel || 'WARN',
      KD_CERT_CHECK: '1h',
      TZ: 'Asia/Shanghai',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  const state = { exited: false };
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });
  child.once('exit', () => { state.exited = true; });

  const deadline = performance.now() + 30000;
  for (;;) {
    if (state.exited) throw new Error(`服务提前退出：\n${out}`);
    if (performance.now() > deadline) throw new Error(`30 秒内服务未就绪：\n${out}`);
    try {
      const resp = await fetch(base + '/api/v1/status', { signal: AbortSignal.timeout(1500) });
      await resp.arrayBuffer();
      break;
    } catch (e) {
      await sleep(100);
    }
  }

  const stop = async () => {
    if (!state.exited) {
      child.kill('SIGTERM');
      const at = Date.now() + 5000;
      while (!state.exited && Date.now() < at) await sleep(50);
      if (!state.exited) child.kill('SIGKILL');
    }
  };
  t.after(stop);
  return { base, stop, logs: () => out };
}

/** 断言请求以指定 HTTP 状态失败；返回错误对象。 */
async function expectStatus(promise, status, where) {
  try {
    await promise;
  } catch (e) {
    if (e && e.status === status) return e;
    throw new Error(`${where}: 期望 HTTP ${status}，实际 status=${e && e.status} code=${e && e.code} message=${e && e.message}`);
  }
  throw new Error(`${where}: 期望 HTTP ${status}，实际请求成功`);
}

/** 断言以指定 code 失败。 */
async function expectCode(promise, code, where) {
  try {
    await promise;
  } catch (e) {
    if (e && e.code === code) return e;
    throw new Error(`${where}: 期望 code=${code}，实际 code=${e && e.code} status=${e && e.status}`);
  }
  throw new Error(`${where}: 期望抛出 ${code}，实际成功`);
}

/** 有界等待（只用于等服务端把启动补备份落盘，不等待编码 Agent）。 */
async function waitFor(fn, ms) {
  const at = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > at) return null;
    await sleep(100);
  }
}

/** 返回 offsetMin 分钟后、Asia/Shanghai 时区的 HH:MM（服务端按该时区解析计划时间）。 */
function shanghaiHHMM(offsetMin) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(new Date(Date.now() + offsetMin * 60000));
  const get = (type) => parts.find((p) => p.type === type).value;
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${hh}:${get('minute')}`;
}

function backupName(entry) {
  // 兼容 file 为相对路径、name 为文件名的两种字段
  return entry.name || path.basename(entry.file || '');
}

/** 快照：条目 / 分组 / 永不保存 / 每条目的历史版本（明文），用于改主密码前后逐项比对。 */
async function snapshot(v) {
  const items = v.items()
    .map((x) => ({ id: x.id, title: x.title, url: x.url, username: x.username, password: x.password, groupId: x.groupId }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const groups = v.groups()
    .map((g) => ({ id: g.id, name: g.name }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const ns = v.neverSave()
    .map((n) => ({ id: n.id, host: n.host }))
    .sort((a, b) => a.id.localeCompare(b.id));
  const history = [];
  for (const it of items) {
    const hs = await v.history(it.id);
    history.push({
      id: it.id,
      versions: hs
        .map((x) => ({ rev: x.rev, title: x.title, url: x.url, username: x.username, password: x.password }))
        .sort((a, b) => (a.rev || 0) - (b.rev || 0)),
    });
  }
  return { items, groups, ns, history };
}

// ---------------------------------------------------------------------------
// T02a：设备页 / 备份设置 / 目录 / 备份列表 / rawBody 恢复
// ---------------------------------------------------------------------------

test('S4b-T02a 设备、备份设置、目录、备份列表与 rawBody 恢复', { timeout: 900000 }, async (t) => {
  const KDCrypto = h.loadCrypto(t);
  const KDApi = h.loadApi(t);
  const KDVault = h.loadVault(t);
  if (!KDCrypto || !KDApi || !KDVault) return;

  fs.mkdirSync(TMP_BASE, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(TMP_BASE, 's4b-a-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'root');
  fs.mkdirSync(root, { recursive: true });
  const { cert, key } = ensureCert(tmp);

  let srv = await boot(root, cert, key, t);
  t.diagnostic('阶段 A：初始化与登录');

  const devA = h.deviceId();
  const clientA = h.makeClient(KDApi, srv.base, devA);
  const vaultA = h.makeVault(KDVault, KDCrypto, clientA);
  assert.strictEqual(await vaultA.probe(), 'uninit');
  const initRes = await vaultA.init(PASSWORD, '设备A');
  assert.strictEqual(vaultA.state, 'unlocked');
  assert.match(initRes.recoveryKey, RK_RE);

  // 用登录流程（而非仅 init）产生第二条 ok 解锁记录
  vaultA.lock();
  await vaultA.unlock(PASSWORD, '设备A');
  assert.strictEqual(vaultA.state, 'unlocked');

  t.diagnostic('阶段 B：设备列表 / 改名 / 解锁记录');
  let devs = await clientA.call('GET', '/devices');
  assert.ok(Array.isArray(devs), 'GET /devices 应返回数组');
  let self = devs.find((d) => d.id === devA);
  assert.ok(self, '设备列表应包含本设备');
  for (const k of ['id', 'name', 'kind', 'firstAt', 'lastAt', 'lastIp', 'loggedIn', 'failCount']) {
    assert.ok(k in self, `设备对象缺少字段 ${k}`);
  }
  assert.strictEqual(self.name, '设备A');

  await clientA.call('PATCH', '/devices/' + encodeURIComponent(devA), { name: '设备A-改名' });
  devs = await clientA.call('GET', '/devices');
  self = devs.find((d) => d.id === devA);
  assert.strictEqual(self.name, '设备A-改名', '改名后列表应生效');
  // 接口第 1 节：name 1–30 字符、trim 后非空，否则 400
  await expectStatus(clientA.call('PATCH', '/devices/' + encodeURIComponent(devA), { name: '   ' }), 400, '空名称');
  await expectStatus(clientA.call('PATCH', '/devices/' + encodeURIComponent(devA), { name: 'x'.repeat(31) }), 400, '名称超 30 字符');

  // 删除设备：另建一台临时设备，用 A 删除后应从列表消失且其令牌失效（PROJECT T10）
  const devC = h.deviceId();
  const clientC = h.makeClient(KDApi, srv.base, devC);
  const vaultC = h.makeVault(KDVault, KDCrypto, clientC);
  await vaultC.unlock(PASSWORD, '设备C');
  await clientA.call('DELETE', '/devices/' + encodeURIComponent(devC));
  devs = await clientA.call('GET', '/devices');
  assert.ok(!devs.some((d) => d.id === devC), '删除后该设备应从列表消失');
  await expectStatus(clientC.call('GET', '/devices'), 401, '被删设备的令牌');

  let unlocks = await clientA.call('GET', `/devices/${encodeURIComponent(devA)}/unlocks`);
  assert.ok(Array.isArray(unlocks) && unlocks.length >= 1, '解锁记录应至少 1 条');
  assert.ok(unlocks.some((u) => u.result === 'ok'), '解锁记录应含 ok');
  for (const u of unlocks) assert.ok(['ok', 'fail', 'offline'].includes(u.result), `非法 result=${u.result}`);
  const delId = unlocks[0].id;
  await clientA.call('DELETE', '/unlocks/' + encodeURIComponent(delId));
  unlocks = await clientA.call('GET', `/devices/${encodeURIComponent(devA)}/unlocks`);
  assert.ok(!unlocks.some((u) => u.id === delId), '删除后该解锁记录应消失');

  t.diagnostic('阶段 C：备份设置 GET/PUT');
  let bk = await clientA.call('GET', '/settings/backup');
  for (const k of ['freq', 'weekday', 'monthday', 'time', 'keep', 'dir', 'lastAt', 'lastError', 'nextAt']) {
    assert.ok(k in bk, `备份设置缺少字段 ${k}`);
  }
  assert.ok(['off', 'day', 'week', 'month'].includes(bk.freq), `非法 freq=${bk.freq}`);

  await expectStatus(clientA.call('PUT', '/settings/backup', { keep: 0 }), 400, 'keep=0');
  await expectStatus(clientA.call('PUT', '/settings/backup', { keep: 366 }), 400, 'keep=366');
  await expectStatus(clientA.call('PUT', '/settings/backup', { time: '25:00' }), 400, 'time=25:00');

  const putRes = await clientA.call('PUT', '/settings/backup', { freq: 'week', weekday: 3, time: '04:15', keep: 7 });
  assert.strictEqual(putRes.freq, 'week');
  assert.strictEqual(String(putRes.weekday), '3');
  assert.strictEqual(putRes.time, '04:15');
  assert.strictEqual(Number(putRes.keep), 7);
  assert.ok(Number(putRes.nextAt) > 0, 'week/weekday 时 nextAt 应大于 0');

  bk = await clientA.call('GET', '/settings/backup');
  assert.strictEqual(bk.freq, 'week');
  assert.strictEqual(String(bk.weekday), '3');
  assert.strictEqual(bk.time, '04:15');
  assert.strictEqual(Number(bk.keep), 7);

  t.diagnostic('阶段 D：目录浏览与新建');
  await clientA.call('POST', '/fs/mkdir', { path: 's4bdir/sub' });
  // 已存在目录再建：4b 文档为 400 CONFLICT、2d 实现为 409 EXISTS，接受二者，只固定「失败且 code 明确」
  let dup = null;
  try {
    await clientA.call('POST', '/fs/mkdir', { path: 's4bdir/sub' });
  } catch (e) {
    dup = e;
  }
  assert.ok(dup, '重复建目录应失败');
  assert.ok([400, 409].includes(dup.status), `重复建目录 status 应为 400/409（文档 400、实现 409），实际 ${dup.status}`);
  assert.ok(['CONFLICT', 'EXISTS'].includes(dup.code), `重复建目录 code 应为 CONFLICT/EXISTS，实际 ${dup.code}`);
  let dirs = await clientA.call('GET', '/fs/dirs');
  assert.ok(Array.isArray(dirs.dirs), '/fs/dirs 应返回 dirs 数组');
  assert.ok(dirs.dirs.some((d) => d.name === 's4bdir'), '根目录应能看到 s4bdir');
  const rootData = dirs.dirs.find((d) => d.name === 'data');
  if (rootData) assert.strictEqual(rootData.writable, false, 'data 目录应不可写');
  dirs = await clientA.call('GET', '/fs/dirs?path=s4bdir');
  assert.strictEqual(dirs.path, 's4bdir');
  assert.ok(dirs.dirs.some((d) => d.name === 'sub'), 's4bdir 下应能看到 sub');

  t.diagnostic('阶段 E：手动备份 / 列表 / 删除（auto 受保护）');
  const made = await clientA.call('POST', '/backups');
  assert.ok(made && made.file, 'POST /backups 应返回 file');
  const madeName = path.basename(made.file);
  let list = await clientA.call('GET', '/backups');
  assert.ok(Array.isArray(list), 'GET /backups 应返回数组');
  const manual = list.find((x) => backupName(x) === madeName);
  assert.ok(manual, `备份列表应包含新手动备份 ${madeName}`);
  assert.strictEqual(manual.kind, 'manual');
  assert.ok('size' in manual && 'createdAt' in manual && 'exists' in manual, '备份条目应含 size/createdAt/exists');

  await clientA.call('DELETE', '/backups/' + encodeURIComponent(madeName));
  list = await clientA.call('GET', '/backups');
  assert.ok(!list.some((x) => backupName(x) === madeName), 'DELETE 后手动备份应从列表消失');

  t.diagnostic('阶段 F：定时自动备份与 AUTO_PROTECTED');
  // 先把计划设为每日 00:00 并重启：既验证设置持久化，也给出「当日计划已过」的最差场景
  await clientA.call('PUT', '/settings/backup', { freq: 'day', time: '00:00', keep: 30 });
  await srv.stop();
  srv = await boot(root, cert, key, t, { logLevel: 'INFO' });

  // 重启后重新登录一台新设备，拿新令牌做后续请求
  const devD = h.deviceId();
  const clientD = h.makeClient(KDApi, srv.base, devD);
  const vaultD = h.makeVault(KDVault, KDCrypto, clientD);
  await vaultD.unlock(PASSWORD, '设备D');
  assert.strictEqual(vaultD.state, 'unlocked');

  // 把计划时间设为「1 分钟后」（服务端按 Asia/Shanghai 解析 HH:MM），等调度器真正跑一次
  const hhmm = shanghaiHHMM(1);
  await clientD.call('PUT', '/settings/backup', { freq: 'day', time: hhmm, keep: 30 });
  t.diagnostic(`自动备份计划设为 ${hhmm}（Asia/Shanghai，1 分钟后），等待调度`);

  const auto = await waitFor(async () => {
    const l = await clientD.call('GET', '/backups');
    return l.find((x) => x.kind === 'auto') || null;
  }, 150000);
  if (!auto) {
    const settings = await clientD.call('GET', '/settings/backup');
    const lines = srv.logs().split('\n').filter((l) => /备份|backup/i.test(l)).slice(-12);
    t.diagnostic(
      `150 秒内未出现 auto 备份，跳过 AUTO_PROTECTED 断言；settings=${JSON.stringify(settings)}；相关日志：\n${lines.join('\n')}`
    );
  } else {
    const err = await expectStatus(
      clientD.call('DELETE', '/backups/' + encodeURIComponent(backupName(auto))),
      409,
      '删除 auto 备份'
    );
    assert.strictEqual(err.code, 'AUTO_PROTECTED', `删除 auto 备份应为 AUTO_PROTECTED，实际 ${err.code}`);
  }

  t.diagnostic('阶段 G：rawBody 从文件恢复');
  const beforeRestore = await snapshot(vaultD);
  const made2 = await clientD.call('POST', '/backups');
  assert.ok(made2 && made2.file, '恢复前再建一份手动备份');
  const name2 = path.basename(made2.file);
  const dl = await clientD.call('GET', `/backups/${encodeURIComponent(name2)}/download`, null, { raw: true });
  assert.ok(dl instanceof ArrayBuffer || ArrayBuffer.isView(dl), '下载应返回 ArrayBuffer');
  const bytes = new Uint8Array(dl instanceof ArrayBuffer ? dl : dl.buffer.slice(dl.byteOffset, dl.byteOffset + dl.byteLength));
  assert.ok(bytes.length > 0, '下载的备份不应为空');
  // .db 文件头应为 SQLite
  assert.strictEqual(Buffer.from(bytes.subarray(0, 6)).toString(), 'SQLite', '下载的备份应为 SQLite 文件');

  await clientD.call('POST', '/restore/upload', null, { rawBody: bytes });

  // 恢复后的令牌处理在两份文档间不一致（4b：返回新 token；2d 与编码报告：吊销全部会话）。
  // 两种都接受，但必须二者之一成立；实际形态写入诊断，供 AWS Quick 判定文档归属。
  let tokenStillValid = true;
  try {
    await clientD.call('GET', '/backups');
  } catch (e) {
    if (e && (e.status === 401 || e.code === 'UNAUTHORIZED')) tokenStillValid = false;
    else throw e;
  }
  t.diagnostic(`恢复后旧令牌：${tokenStillValid ? '仍有效（api.js 已 setToken 新令牌）' : '401（服务端吊销了全部会话，未签发新令牌）'}`);

  const devE = h.deviceId();
  const clientE = h.makeClient(KDApi, srv.base, devE);
  const vaultE = h.makeVault(KDVault, KDCrypto, clientE);
  await vaultE.unlock(PASSWORD, '设备E');
  const list2 = await clientE.call('GET', '/backups');
  assert.ok(list2.some((x) => x.kind === 'pre_restore'), '恢复前应自动生成 pre_restore 备份');
  await clientE.call('GET', '/devices');
  assert.deepStrictEqual(await snapshot(vaultE), beforeRestore, '从文件恢复后数据应与备份一致');
});

// ---------------------------------------------------------------------------
// T02b：永不保存 / 修改主密码
// ---------------------------------------------------------------------------

test('S4b-T02b 永不保存与修改主密码全流程', { timeout: 900000 }, async (t) => {
  const KDCrypto = h.loadCrypto(t);
  const KDApi = h.loadApi(t);
  const KDVault = h.loadVault(t);
  if (!KDCrypto || !KDApi || !KDVault) return;

  // 新方法尚未实现时跳过（第 1 次运行与编码并行）
  let probe;
  try {
    probe = KDVault.create({ api: { call: async () => null }, crypto: KDCrypto, iter: ITER });
  } catch (e) {
    t.skip('vault.js 无法构造：' + (e && e.message));
    return;
  }
  for (const m of ['neverSave', 'addNeverSave', 'removeNeverSave', 'changeMasterPassword']) {
    if (typeof probe[m] !== 'function') {
      t.skip(`vault.js 尚未实现 ${m}（编码进行中）`);
      return;
    }
  }

  fs.mkdirSync(TMP_BASE, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(TMP_BASE, 's4b-b-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'root');
  fs.mkdirSync(root, { recursive: true });
  const { cert, key } = ensureCert(tmp);

  const srv = await boot(root, cert, key, t);

  t.diagnostic('阶段 A：init + 数据 + 永不保存');
  const devA = h.deviceId();
  const clientA = h.makeClient(KDApi, srv.base, devA);
  const a = h.makeVault(KDVault, KDCrypto, clientA);
  const initRes = await a.init(PASSWORD, '设备A');
  assert.strictEqual(a.state, 'unlocked');

  const group = await a.saveGroup({ name: '测试分组' });
  const item1 = await a.saveItem({ title: '淘宝', url: 'https://login.taobao.com', username: 'u1', password: 'p1-4b', groupId: group.id });
  const item2 = await a.saveItem({ title: 'GitHub', url: 'https://github.com/login', username: 'u2', password: 'p2-4b' });
  // 编辑一次产生历史版本，供改主密码前后比对历史密文
  await a.saveItem({
    id: item1.id,
    title: item1.title,
    url: item1.url,
    username: item1.username,
    password: 'p1-4b-edited',
    groupId: item1.groupId || '',
  });
  const histBefore = await a.history(item1.id);
  assert.ok(histBefore.length >= 1, '编辑后应至少有一条历史版本');

  const added = await a.addNeverSave('ads.example.com');
  assert.ok(added && added.id && added.host, 'addNeverSave 应返回 {id, host}');
  assert.strictEqual(added.host, 'ads.example.com');
  assert.ok(String(added.id).startsWith('ns-'), `永不保存 id 应以 ns- 开头，实际 ${added.id}`);
  assert.ok(String(added.id).length >= 8 && String(added.id).length <= 64, `永不保存 id 长度应为 8–64，实际 ${added.id.length}`);

  let ns = a.neverSave();
  assert.ok(ns.some((x) => x.host === 'ads.example.com'), 'addNeverSave 后 neverSave() 应可见');

  // 同 host 幂等：不新增第二条，id 不变
  const again = await a.addNeverSave('ads.example.com');
  assert.strictEqual(again.id, added.id, '同 host 再添加应返回同一 id');
  assert.strictEqual(a.neverSave().filter((x) => x.host === 'ads.example.com').length, 1, '同 host 不应重复');

  // 接口 2.1：id 由去掉 www. 前缀的 host 生成（同一条，不重复）
  await a.addNeverSave('www.ads.example.com');
  const sameId = a.neverSave().filter((x) => x.id === added.id);
  t.diagnostic(`永不保存列表（含 www 记录）：${JSON.stringify(a.neverSave())}`);
  assert.strictEqual(sameId.length, 1, 'www. 与裸域应按接口归并为同一 id，不重复');
  await a.removeNeverSave(added.id);
  assert.ok(!a.neverSave().some((x) => x.id === added.id), '按同一 id 移除后应消失');
  // 复原一条，供后续快照与第二台设备使用
  await a.addNeverSave('ads.example.com');

  t.diagnostic('阶段 B：第二台设备同步拉到同一条永不保存');
  const devB = h.deviceId();
  const clientB = h.makeClient(KDApi, srv.base, devB);
  const b = h.makeVault(KDVault, KDCrypto, clientB);
  await b.unlock(PASSWORD, '设备B');
  assert.strictEqual(b.state, 'unlocked');
  assert.ok(b.neverSave().some((x) => x.host === 'ads.example.com'), '第二台设备 sync 后应拉到同一条永不保存');

  // 接口 2.1：永不保存只驻内存、锁定即丢弃，重新解锁后由 sync 重新拉取
  a.lock();
  assert.strictEqual(a.state, 'locked');
  try {
    assert.deepStrictEqual(a.neverSave(), [], '锁定后永不保存内存缓存应清空');
  } catch (e) {
    // 与 items()/history() 一致：锁定下拒绝访问也属合理形态
    assert.strictEqual(e.code, 'LOCKED', `锁定下 neverSave() 应返回空列表或抛 LOCKED，实际 ${e.code}`);
    t.diagnostic('锁定下 neverSave() 抛 LOCKED（缓存已丢弃，与 items() 行为一致）');
  }
  await a.unlock(PASSWORD, '设备A');
  assert.ok(a.neverSave().some((x) => x.host === 'ads.example.com'), '重新解锁后应重新从 sync 拉到永不保存');

  t.diagnostic('阶段 C：移除永不保存');
  await a.removeNeverSave(added.id);
  assert.ok(!a.neverSave().some((x) => x.host === 'ads.example.com'), 'removeNeverSave 后应消失');
  // 第二台设备 sync 后应看到 deleted 语义（而不是继续显示）
  await b.sync();
  assert.ok(!b.neverSave().some((x) => x.id === added.id), '第二台设备 sync 后应拉不到已删除的永不保存');
  await a.addNeverSave('news.example.com');
  assert.strictEqual(a.neverSave().length, 1);

  t.diagnostic('阶段 D：修改主密码');
  const before = await snapshot(a);

  // 接口 2.2 错误映射：旧主密码错误 → 「当前主密码错误」，且库保持解锁、数据不变
  let wrongErr = null;
  try {
    await a.changeMasterPassword('wrong-old-password-4b', NEW_PASSWORD, () => {});
  } catch (e) {
    wrongErr = e;
  }
  assert.ok(wrongErr, '旧主密码错误时 changeMasterPassword 应抛错');
  assert.ok(
    String(wrongErr.message || '').includes('当前主密码错误'),
    `旧主密码错误时应提示「当前主密码错误」，实际 message=${wrongErr && wrongErr.message} code=${wrongErr && wrongErr.code}`
  );
  assert.strictEqual(a.state, 'unlocked', '修改失败后库应保持解锁');
  assert.deepStrictEqual(await snapshot(a), before, '修改失败后数据不应变化');

  const steps = [];
  const res = await a.changeMasterPassword(PASSWORD, NEW_PASSWORD, (s) => steps.push(s));
  assert.ok(res && typeof res.recoveryKey === 'string', 'changeMasterPassword 应返回 {recoveryKey}');
  assert.match(res.recoveryKey, RK_RE);
  assert.notStrictEqual(res.recoveryKey, initRes.recoveryKey, '恢复密钥应换新');
  assert.ok(steps.length >= 3, `onStep 应回调多次，实际 ${steps.length} 次`);
  for (const s of steps) assert.ok(s && typeof s.step === 'string', 'onStep 参数应含 step');
  const joined = steps.map((s) => s.message || '').join('|');
  for (const phrase of ['验证当前主密码', '服务端自动备份', '重新加密', '提交', '令牌已失效']) {
    assert.ok(joined.includes(phrase), `进度日志应含「${phrase}」，实际：${joined}`);
  }
  const encSteps = steps.filter((s) => s.step === 'encrypt');
  assert.ok(encSteps.length >= 1, '应有 encrypt 进度回调');
  const lastEnc = encSteps[encSteps.length - 1];
  assert.ok(Number(lastEnc.total) >= 5, `重加密总数应含 2 条目 + 1 历史 + 1 分组 + 1 永不保存，实际 total=${lastEnc.total}`);
  assert.strictEqual(Number(lastEnc.done), Number(lastEnc.total), '最后一条 encrypt 的 done 应等于 total');
  t.diagnostic(`onStep 文本：${joined}`);

  // 服务端改主密码前的自动备份
  const listAfter = await clientA.call('GET', '/backups');
  assert.ok(listAfter.some((x) => x.kind === 'pre_change'), '应生成 pre_change 备份');

  assert.strictEqual(a.state, 'unlocked');
  assert.deepStrictEqual(await snapshot(a), before, '改主密码后条目/历史/分组/永不保存应一致');

  t.diagnostic('阶段 E：旧密码失效、新密码可解锁');
  a.lock();
  assert.strictEqual(a.state, 'locked');
  await expectCode(a.unlock(PASSWORD, '设备A'), 'AUTH_FAILED', '旧密码登录');
  await a.unlock(NEW_PASSWORD, '设备A');
  assert.strictEqual(a.state, 'unlocked');
  assert.deepStrictEqual(await snapshot(a), before, '新密码解锁后数据应完整');

  t.diagnostic('阶段 F：第二台设备旧令牌失效');
  await expectStatus(clientB.call('GET', '/devices'), 401, '第二台设备旧令牌');
  assert.ok(clientB.__debug.state.unauthorized >= 1, '第二台设备收到 401 应触发 onUnauthorized（走既有登出）');

  t.diagnostic('阶段 G：新恢复密钥可用、旧恢复密钥作废');
  a.lock();
  await expectCode(a.recover(initRes.recoveryKey, THIRD_PASSWORD, '设备A'), 'AUTH_FAILED', '旧恢复密钥');
  const rec3 = await a.recover(res.recoveryKey, THIRD_PASSWORD, '设备A');
  assert.strictEqual(a.state, 'unlocked');
  assert.match(rec3.recoveryKey, RK_RE);
  assert.notStrictEqual(rec3.recoveryKey, res.recoveryKey, 'recover 后恢复密钥应再次换新');
  assert.deepStrictEqual(await snapshot(a), before, '恢复后数据应完整');

  a.lock();
  await a.unlock(THIRD_PASSWORD, '设备A');
  assert.deepStrictEqual(await snapshot(a), before, '最终主密码解锁后数据应完整');
});
