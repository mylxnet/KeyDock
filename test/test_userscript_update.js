/**
 * 脚本版本自检的单元测试（v1.4.1）。
 * 油猴模板是单文件 IIFE，没有模块导出，这里从源码中取出 versionCmp 单独求值。
 */
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '..', 'userscript', 'keydock.user.js'), 'utf8');
const found = /\n  function versionCmp\(a, b\) \{[\s\S]*?\n  \}\n/.exec(src);
assert.ok(found, '模板里未找到 versionCmp');
const versionCmp = new Function(found[0] + '\n  return versionCmp;')();

test('versionCmp 按数字段比较，不按字符串', () => {
  assert.equal(versionCmp('1.4.1', '1.4.0'), 1);
  assert.equal(versionCmp('1.4.0', '1.4.1'), -1);
  assert.equal(versionCmp('1.4.0', '1.4.0'), 0);
  assert.equal(versionCmp('1.10.0', '1.9.9'), 1);   // 字符串比较会得到相反结果
  assert.equal(versionCmp('2.0', '1.99.99'), 1);
  assert.equal(versionCmp('1.4', '1.4.0'), 0);
  assert.equal(versionCmp('', '0.0.0'), 0);
});

test('版本自检拉取 meta 并在发现新版本时给出安装入口', () => {
  assert.ok(src.indexOf("scriptBase() + '.meta.js'") >= 0, '未拉取 .meta.js');
  assert.ok(src.indexOf("scriptBase() + '.user.js'") >= 0, '未提供 .user.js 安装地址');
  assert.ok(src.indexOf('CHECK_TTL') >= 0, '缺少检查间隔节流');
  assert.ok(src.indexOf('checkUpdate') >= 0, '缺少启动时调用');
  // 脚本刚升级时绕过节流重查，避免旧记录挡住新版本。
  assert.ok(src.indexOf('rec.self === VERSION') >= 0, '缺少升级后立即重查');
  // 入口不能只藏在小钥匙的多账号下拉里：细条角标与岛内提示都要有。
  assert.ok(src.indexOf('has-update') >= 0, '缺少细条角标');
  assert.ok(src.indexOf('点这里更新脚本') >= 0, '缺少岛内更新提示');
});
