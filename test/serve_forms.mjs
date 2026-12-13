#!/usr/bin/env node
/**
 * 本地测试页服务器（仅测试用）。
 *   HTTP  http://127.0.0.1:8099/    —— 用于验证「HTTP 页面只显示入口图标」
 *   HTTPS https://127.0.0.1:8443/   —— 用于验证「HTTPS 页面自动填写」
 * 证书在系统临时目录自动生成（openssl 自签名），不写入仓库。
 *
 * 用法：node test/serve_forms.mjs
 */
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'test', 'forms');
const EMBED = path.join(ROOT, 'app', 'internal', 'userscript', 'embed', 'keydock.user.js');
// 版本号以根目录 VERSION 为唯一来源，避免测试服与产物版本不一致。
const VERSION = fs.readFileSync(path.join(ROOT, 'VERSION'), 'utf8').trim();
const PUBLIC_URL = process.env.KD_PUBLIC_URL || 'http://127.0.0.1:10086';
const CERT_DIR = path.join(os.tmpdir(), 'keydock-forms-cert');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function ensureCert() {
  const key = path.join(CERT_DIR, 'key.pem');
  const cert = path.join(CERT_DIR, 'cert.pem');
  if (fs.existsSync(key) && fs.existsSync(cert)) return { key, cert };
  fs.mkdirSync(CERT_DIR, { recursive: true });
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2',
    '-keyout', key, '-out', cert,
    '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost'
  ], { stdio: 'ignore' });
  return { key, cert };
}

function handle(req, res) {
  let rel = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);

  // 顺带提供渲染好的油猴脚本，便于在本地安装测试。
  if (rel === '/keydock.user.js') {
    if (!fs.existsSync(EMBED)) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('缺少 ' + EMBED + '，请先运行 scripts/gen_userscript.sh');
      return;
    }
    const host = new URL(PUBLIC_URL).hostname;
    const body = fs.readFileSync(EMBED, 'utf8')
      .replaceAll('__KD_PUBLIC_URL__', PUBLIC_URL)
      .replaceAll('__KD_HOST__', host)
      .replaceAll('__KD_VERSION__', VERSION);
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(body);
    return;
  }

  if (rel === '/' || rel.endsWith('/')) rel += 'basic.html';
  const file = path.join(DIR, rel.replace(/^\//, ''));
  if (!file.startsWith(DIR) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  res.end(fs.readFileSync(file));
}

// 同时监听 IPv4 与 IPv6：127.0.0.1、localhost(::1) 与 WSL/NAS 的局域网 IPv4 都可访问。
function listenBoth(factory, port) {
  const v4 = factory();
  v4.listen({ port, host: '0.0.0.0' });
  // IPv6 只监听 ::，避免与 IPv4 重复绑定；失败不影响 IPv4 用例。
  const v6 = factory();
  v6.on('error', () => { /* 环境不支持 IPv6 时忽略 */ });
  v6.listen({ port, host: '::', ipv6Only: true });
}

listenBoth(() => http.createServer(handle), 8099);
console.log('HTTP  http://127.0.0.1:8099/');

const { key, cert } = ensureCert();
const tlsOptions = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) };
listenBoth(() => https.createServer(tlsOptions, handle), 8443);
console.log('HTTPS https://127.0.0.1:8443/');
