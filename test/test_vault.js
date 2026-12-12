'use strict';

/**
 * C3-3：KDVault 对真实服务端到端测试。
 *
 * 脚本自行完成：临时目录、临时自签名证书、构建并启动 KeyDock、
 * NODE_TLS_REJECT_UNAUTHORIZED=0、iter=100000。无需人工输入。
 * 运行：node test/test_vault.js
 */

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

const assert = require('node:assert/strict');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const https = require('node:https');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TMP_BASE = process.env.KD_TMP_ROOT || path.join(os.homedir(), 'build', 'keydock', 'tmp');
const ITER = 100000;
const PASSWORD = 'vault-pass-0001';
const NEW_PASSWORD = 'vault-new-pass-0002';

const KDCrypto = require(path.join(ROOT, 'app', 'web', 'shared', 'crypto.js'));
const KDApi = require(path.join(ROOT, 'app', 'web', 'shared', 'api.js'));
const KDVault = require(path.join(ROOT, 'app', 'web', 'js', 'vault.js'));

let tmp = '';
let server = null;

function log(msg) {
  process.stdout.write('==> ' + msg + '\n');
}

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

function cleanup() {
  if (server && server.pid) {
    try { server.kill('SIGTERM'); } catch (e) { /* 忽略 */ }
    server = null;
  }
  if (tmp) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 忽略 */ }
    tmp = '';
  }
}
process.on('exit', cleanup);
process.on('SIGINT', () => { cleanup(); process.exit(130); });
process.on('SIGTERM', () => { cleanup(); process.exit(143); });

function buildAndStart(port) {
  fs.mkdirSync(TMP_BASE, { recursive: true });
  tmp = fs.mkdtempSync(path.join(TMP_BASE, 'stage3vault.'));

  log('生成临时证书');
  const cert = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-sha256', '-days', '1',
    '-keyout', path.join(tmp, 'key.pem'), '-out', path.join(tmp, 'cert.pem'),
    '-subj', '/CN=127.0.0.1', '-addext', 'subjectAltName=IP:127.0.0.1'
  ], { stdio: 'ignore' });
  if (cert.status !== 0) throw new Error('openssl 生成证书失败');

  log('构建 keydock 二进制');
  const bin = path.join(tmp, 'keydock');
  const env = Object.assign({}, process.env, {
    GOPATH: process.env.GOPATH || path.join(os.homedir(), 'build', 'keydock', 'gopath'),
    GOCACHE: process.env.GOCACHE || path.join(os.homedir(), 'build', 'keydock', 'gocache'),
    GOPROXY: process.env.GOPROXY || 'https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct',
    CGO_ENABLED: '0'
  });
  const build = spawnSync('go', ['build', '-trimpath', '-o', bin, './cmd/keydock'], {
    cwd: path.join(ROOT, 'app'), env, stdio: 'inherit'
  });
  if (build.status !== 0) throw new Error('go build 失败');

  log('启动临时 HTTPS 服务（端口 ' + port + '）');
  server = spawn(bin, [], {
    env: Object.assign({}, process.env, {
      KD_ROOT: path.join(tmp, 'root'),
      KD_LISTEN: '127.0.0.1:' + port,
      KD_CERT: path.join(tmp, 'cert.pem'),
      KD_KEY: path.join(tmp, 'key.pem')
    }),
    stdio: ['ignore', 'ignore', 'inherit']
  });

  return waitReady(port);
}

function waitReady(port) {
  const deadline = Date.now() + 15000;
  return new Promise((resolve, reject) => {
    const tick = () => {
      const req = https.get({
        host: '127.0.0.1', port, path: '/api/v1/status', rejectUnauthorized: false, timeout: 1000
      }, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        retry();
      });
      req.on('error', retry);
      req.on('timeout', () => { req.destroy(); retry(); });
    };
    const retry = () => {
      if (server && server.exitCode !== null) return reject(new Error('服务已退出'));
      if (Date.now() > deadline) return reject(new Error('服务 15 秒内未就绪'));
      setTimeout(tick, 100);
    };
    tick();
  });
}

function makeDevice(id) {
  // 22 位 base64url 设备 ID。
  return id || require('node:crypto').randomBytes(16).toString('base64url');
}

function makeVault(port, opts) {
  opts = opts || {};
  let token = '';
  const api = KDApi.create({
    baseURL: 'https://127.0.0.1:' + port,
    deviceId: opts.deviceId || makeDevice(),
    fetch: globalThis.fetch,
    getToken: () => token,
    setToken: (t) => { token = t; }
  });
  const vault = KDVault.create({
    api,
    crypto: KDCrypto,
    iter: ITER,
    now: opts.now || (() => Date.now())
  });
  return { vault, getToken: () => token };
}

async function main() {
  const port = await freePort();
  await buildAndStart(port);

  const deviceA = makeDevice();
  const a = makeVault(port, { deviceId: deviceA });

  log('probe -> uninit');
  assert.equal(await a.vault.probe(), 'uninit');

  log('init -> unlocked，返回恢复密钥');
  const initRes = await a.vault.init(PASSWORD, '测试设备A');
  assert.equal(a.vault.state, 'unlocked');
  assert.match(initRes.recoveryKey, /^([A-Z2-9]{5}-){5}[A-Z2-9]{5}$/);

  log('分组：新建、改名、重名与长度校验');
  const g1 = await a.vault.saveGroup({ name: '购物' });
  const g2 = await a.vault.saveGroup({ name: '工作' });
  await a.vault.saveGroup({ id: g1.id, name: '购物清单' });
  await assert.rejects(a.vault.saveGroup({ name: '工作' }), (e) => e.code === 'DUP_GROUP_NAME');
  await assert.rejects(a.vault.saveGroup({ name: '   ' }), (e) => e.code === 'BAD_GROUP_NAME');
  await assert.rejects(a.vault.saveGroup({ name: 'x'.repeat(21) }), (e) => e.code === 'BAD_GROUP_NAME');
  const names = a.vault.groups().map((g) => g.name);
  assert.deepEqual(names, ['购物清单', '工作']);

  log('新增 3 个账号（含空标题取主机名、网址校验）');
  const item1 = await a.vault.saveItem({
    title: '淘宝', url: 'https://login.taobao.com', username: 'u1', password: 'p1', groupId: g1.id
  });
  const item2 = await a.vault.saveItem({
    title: '', url: 'https://example.com/login', username: 'u2', password: 'p2', groupId: g2.id
  });
  const item3 = await a.vault.saveItem({
    title: 'GitHub', url: 'https://github.com/login', username: 'u3', password: 'p3'
  });
  assert.equal(item2.title, 'example.com');
  await assert.rejects(a.vault.saveItem({ title: 'x', url: 'ftp://x', password: 'p' }),
    (e) => e.code === 'BAD_URL');
  assert.equal(a.vault.items().length, 3);

  log('筛选与计数');
  assert.equal(a.vault.filter({ group: 'all', q: 'taobao' }).length, 1);
  assert.equal(a.vault.filter({ group: 'none' }).length, 1);
  assert.equal(a.vault.filter({ group: g1.id }).length, 1);
  let counts = a.vault.counts();
  assert.equal(counts.all, 3);
  assert.equal(counts.none, 1);
  assert.equal(counts[g1.id], 1);
  assert.equal(counts[g2.id], 1);

  log('删除分组后组内账号变未分组');
  await a.vault.deleteGroup(g1.id);
  assert.equal(a.vault.items().find((x) => x.id === item1.id).groupId, '');
  assert.equal(a.vault.groups().some((g) => g.id === g1.id), false);

  log('编辑账号产生历史版本，恢复历史');
  const beforePw = 'p1';
  await a.vault.saveItem({
    id: item1.id, title: '淘宝', url: 'https://login.taobao.com',
    username: 'u1', password: 'p1-new', groupId: ''
  });
  const hist = await a.vault.history(item1.id);
  assert.ok(hist.length >= 1);
  const old = hist.find((h) => h.password === beforePw);
  assert.ok(old, '历史版本应包含旧密码');
  await a.vault.restoreHistory(item1.id, old.historyId);
  assert.equal(a.vault.items().find((x) => x.id === item1.id).password, beforePw);

  log('删除、已删除列表、找回');
  await a.vault.deleteItem(item2.id);
  assert.equal(a.vault.items().some((x) => x.id === item2.id), false);
  let del = a.vault.deleted();
  assert.equal(del.length, 1);
  assert.equal(del[0].title, 'example.com');
  await a.vault.undeleteItem(item2.id);
  assert.equal(a.vault.items().some((x) => x.id === item2.id), true);
  assert.equal(a.vault.deleted().length, 0);

  log('两个 vault 实例模拟两设备冲突');
  const b = makeVault(port, { deviceId: makeDevice(), now: () => Date.now() - 60000 });
  await b.vault.unlock(PASSWORD, '测试设备B');
  // A 先写入新版本。
  await a.vault.saveItem({
    id: item3.id, title: 'GitHub-A', url: 'https://github.com/login',
    username: 'u3', password: 'A-new-password', groupId: ''
  });
  // B 的缓存仍是旧版本，用较早时间写入 -> superseded。
  await assert.rejects(b.vault.saveItem({
    id: item3.id, title: 'GitHub-B', url: 'https://github.com/login',
    username: 'u3', password: 'B-conflict', groupId: ''
  }), (e) => e.name === 'KDConflict');
  const bItem = b.vault.items().find((x) => x.id === item3.id);
  assert.equal(bItem.password, 'A-new-password', '冲突后缓存应更新为服务端版本');

  log('恢复密钥重设主密码');
  const itemCount = a.vault.items().length;
  a.vault.lock();
  assert.equal(a.vault.state, 'locked');
  assert.equal(a.getToken(), '', 'lock 应清空令牌');
  const rec = await a.vault.recover(initRes.recoveryKey, NEW_PASSWORD, '测试设备A');
  assert.equal(a.vault.state, 'unlocked');
  assert.notEqual(rec.recoveryKey, initRes.recoveryKey);
  assert.equal(a.vault.items().length, itemCount, '恢复后数据应完整');

  log('旧主密码失效，新主密码可用');
  a.vault.lock();
  await assert.rejects(a.vault.unlock(PASSWORD, '测试设备A'),
    (e) => e.code === 'AUTH_FAILED');
  await a.vault.unlock(NEW_PASSWORD, '测试设备A');
  assert.equal(a.vault.state, 'unlocked');

  log('旧恢复密钥失效，新恢复密钥可用');
  a.vault.lock();
  await assert.rejects(a.vault.recover(initRes.recoveryKey, 'another-pass-0003', '测试设备A'),
    (e) => e.code === 'AUTH_FAILED');
  const rec2 = await a.vault.recover(rec.recoveryKey, 'another-pass-0003', '测试设备A');
  assert.match(rec2.recoveryKey, /^([A-Z2-9]{5}-){5}[A-Z2-9]{5}$/);

  process.stdout.write('==> 全部通过：init/lock/unlock/saveItem/groups/delete/undelete/history/restore/冲突/recover\n');
}

main().then(() => {
  cleanup();
  process.exit(0);
}).catch((err) => {
  console.error('FAIL:', err && err.stack ? err.stack : err);
  cleanup();
  process.exit(1);
});
