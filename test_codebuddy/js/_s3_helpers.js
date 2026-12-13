'use strict';
// 阶段 3 测试辅助（S3-T03 ～ S3-T05）：
//   * 加载 app/web 下的 KDApi / KDVault（只在文件已生成时加载，缺失则跳过用例）
//   * 编译并启动真实服务（临时证书、临时 KD_ROOT），供 KDVault 黑盒测试与静态检查使用
// 只依据 doc/tasks/stage3_interfaces.md 与 doc/PROJECT.md，不读取 app/web 下逻辑模块的实现。

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; // 自签测试证书

const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const nodeCrypto = require('node:crypto');

const PROJECT = path.resolve(__dirname, '..', '..');
const APP_DIR = path.join(PROJECT, 'app');
const WEB_DIR = path.join(APP_DIR, 'web');

const TMP_BASE = process.env.KD_TEST_TMP || path.join(os.homedir(), 'build', 'keydock-test', 'tmp');
const BUILD_DIR = process.env.KD_TEST_BUILD || path.join(os.homedir(), 'build', 'keydock-test');

// ---------- 加载被测模块 ----------

/**
 * 要求逻辑模块存在并导出对象、且按要求挂到 globalThis。
 * 文件尚未生成时跳过用例（第 1 次运行编码 Agent 并行进行中），不伪造失败。
 */
function loadModule(t, file, globalName) {
  if (!fs.existsSync(file)) {
    t.skip(`${path.relative(PROJECT, file)} 尚未生成，本用例未运行`);
    return null;
  }
  delete require.cache[require.resolve(file)];
  const api = require(file);
  if (!api || typeof api !== 'object') throw new Error(`${file} 未导出对象`);
  if (globalThis[globalName] !== api) {
    throw new Error(`${file} 未把导出对象挂到 globalThis.${globalName}（UMD 形态不符）`);
  }
  return api;
}

const loadCrypto = (t) => loadModule(t, path.join(WEB_DIR, 'shared', 'crypto.js'), 'KDCrypto');
const loadApi = (t) => loadModule(t, path.join(WEB_DIR, 'shared', 'api.js'), 'KDApi');
const loadVault = (t) => loadModule(t, path.join(WEB_DIR, 'js', 'vault.js'), 'KDVault');

// ---------- 构建与启动真实服务 ----------

let cachedBin = null;

function buildEnv() {
  const home = os.homedir();
  return Object.assign({}, process.env, {
    GOPATH: path.join(home, 'build', 'keydock', 'gopath'),
    GOCACHE: path.join(home, 'build', 'keydock', 'gocache'),
    GOMODCACHE: path.join(home, 'build', 'keydock', 'gopath', 'pkg', 'mod'),
    GOPROXY: 'https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct',
    CGO_ENABLED: '0',
    GOFLAGS: '',
  });
}

/** 编译 cmd/keydock 到 $HOME/build/keydock-test/bin，返回路径（进程内只编译一次）。 */
function ensureBinary() {
  if (cachedBin) return cachedBin;
  if (process.env.KD_TEST_STAGE3_BIN) {
    cachedBin = process.env.KD_TEST_STAGE3_BIN;
    return cachedBin;
  }
  fs.mkdirSync(path.join(BUILD_DIR, 'bin'), { recursive: true });
  // 每个测试进程编译到独立文件：node --test 会并行启动多个文件，共用输出路径会互相截断。
  const out = path.join(BUILD_DIR, 'bin', `keydock-stage3-${process.pid}`);
  const r = spawnSync('go', ['build', '-trimpath', '-o', out, './cmd/keydock'], {
    cwd: APP_DIR,
    env: buildEnv(),
    encoding: 'utf8',
    timeout: 240000,
  });
  if (r.status !== 0) {
    throw new Error(`编译 cmd/keydock 失败（status=${r.status}）：${r.stderr || r.stdout}`);
  }
  cachedBin = out;
  process.once('exit', () => {
    try { fs.rmSync(out, { force: true }); } catch { /* 忽略清理失败 */ }
  });
  return out;
}

/** 申请一个空闲端口。 */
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

/** 生成自签证书，返回 { cert, key }。 */
function makeCert(dir) {
  const cert = path.join(dir, 'fullchain.pem');
  const key = path.join(dir, 'privkey.pem');
  const r = spawnSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '1',
    '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
  ], { encoding: 'utf8' });
  if (r.status !== 0) {
    throw new Error(`生成临时证书失败（openssl 是否可用？）：${r.stderr || r.stdout}`);
  }
  return { cert, key };
}

/**
 * 启动真实服务。opts.pages=true 时设置 KD_TEST_PAGES=1。
 * 返回 { base, root, tmp, logs(), stop() }。
 */
async function startServer(t, opts = {}) {
  const bin = ensureBinary();
  fs.mkdirSync(TMP_BASE, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(TMP_BASE, 's3-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const root = path.join(tmp, 'root');
  fs.mkdirSync(root, { recursive: true });
  const { cert, key } = makeCert(tmp);
  const port = await freePort();
  const base = `https://127.0.0.1:${port}`;

  const env = Object.assign({}, process.env, {
    KD_ROOT: root,
    KD_LISTEN: `127.0.0.1:${port}`,
    KD_CERT: cert,
    KD_KEY: key,
    KD_PUBLIC_URL: base,
    KD_LOG_LEVEL: 'WARN',
    KD_CERT_CHECK: '1h',
    TZ: 'Asia/Shanghai',
  });
  delete env.KD_TEST_PAGES;
  if (opts.pages) env.KD_TEST_PAGES = '1';

  const child = spawn(bin, [], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (d) => { out += d.toString(); });
  child.stderr.on('data', (d) => { out += d.toString(); });

  let exited = false;
  let exitInfo = null;
  child.once('exit', (code, signal) => {
    exited = true;
    exitInfo = { code, signal };
  });

  // 用单调时钟计时：本机（WSL）系统时间会被宿主校时前后跳，用 Date.now() 会误判超时
  const deadline = performance.now() + 30000;
  for (;;) {
    if (exited) throw new Error(`服务提前退出（${JSON.stringify(exitInfo)}）：${out}`);
    try {
      const resp = await fetch(base + '/api/v1/status', { signal: AbortSignal.timeout(2000) });
      await resp.arrayBuffer();
      break;
    } catch (e) {
      if (performance.now() > deadline) throw new Error(`30 秒内服务未就绪：${e && e.message}\n${out}`);
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  const stop = async () => {
    if (!exited) {
      child.kill('SIGTERM');
      const stopAt = Date.now() + 5000;
      while (!exited && Date.now() < stopAt) await new Promise((r) => setTimeout(r, 50));
      if (!exited) child.kill('SIGKILL');
    }
    fs.rmSync(tmp, { recursive: true, force: true });
  };
  t.after(stop);

  return { base, root, tmp, logs: () => out, child, stop };
}

// ---------- KDApi / KDVault 装配 ----------

/** 22 位 base64url 设备 ID（接口第 5 节）。 */
function deviceId() {
  return nodeCrypto.randomBytes(16).toString('base64url').slice(0, 22);
}

/** 用注入的 KDApi.create 构造客户端；令牌保存在闭包内（与浏览器的内存令牌一致）。 */
function makeClient(KDApi, base, dev) {
  let token = null;
  const state = { unauthorized: 0 };
  const client = KDApi.create({
    baseURL: base,
    deviceId: dev,
    fetch: (...args) => globalThis.fetch(...args),
    getToken: () => token,
    setToken: (v) => { token = v; },
    onUnauthorized: () => { state.unauthorized += 1; },
  });
  Object.defineProperty(client, '__debug', { value: { state, token: () => token } });
  return client;
}

/** 构造 KDVault；nowFn 控制 updatedAt（默认真实时钟）。 */
function makeVault(KDVault, KDCrypto, client, nowFn) {
  return KDVault.create({
    api: client,
    crypto: KDCrypto,
    now: nowFn || (() => Date.now()),
    iter: 100000,
  });
}

// ---------- 断言工具 ----------

/** 断言异步调用抛出指定 code 的错误，返回该错误。 */
async function expectFail(promise, codes, where) {
  const list = Array.isArray(codes) ? codes : [codes];
  let err = null;
  try {
    await promise;
  } catch (e) {
    err = e;
  }
  if (!err) throw new Error(`${where}: 期望抛出 ${list.join('/')}，实际成功返回`);
  if (!list.includes(err.code) && !list.includes(err.name)) {
    throw new Error(`${where}: code/name = ${err.code}/${err.name}，期望 ${list.join('/')}`);
  }
  return err;
}

module.exports = {
  PROJECT,
  APP_DIR,
  WEB_DIR,
  BUILD_DIR,
  loadCrypto,
  loadApi,
  loadVault,
  ensureBinary,
  startServer,
  deviceId,
  makeClient,
  makeVault,
  expectFail,
};
