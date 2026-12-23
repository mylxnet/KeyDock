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

test('更新提示为常驻浮条：不自动消失，也不走 1.2 秒 toast', () => {
  // v1.5.5 起：更新提示由独立浮条承担，不再调用 uiToast（它 1.2 秒后自动隐藏）。
  assert.ok(src.indexOf('function showUpdateBar') >= 0, '缺少常驻更新浮条');
  assert.ok(src.indexOf("uiToast('有新版本") < 0, '仍在用会 1.2 秒消失的 uiToast 提示更新');
  assert.ok(src.indexOf('UPDATE_SKIP_KEY') >= 0, '缺少「稍后」的版本记录');
  // 浮条隐藏在「稍后」回调里，而不是定时器里。
  const idx = src.indexOf('ui.updLater.addEventListener');
  assert.ok(idx >= 0, '缺少「稍后」按钮回调');
  const block = src.slice(idx, idx + 400);
  assert.ok(block.indexOf('updbar.hidden = true') >= 0, '「稍后」未隐藏浮条');
  assert.equal(/setTimeout/.test(block), false, '「稍后」不应依赖定时器');
  // 节流命中（缓存记录）时也要弹出浮条。
  const cache = src.indexOf('rec.self === VERSION && Date.now() - rec.at < CHECK_TTL');
  assert.ok(cache >= 0, '未找到节流分支');
  const cacheBlock = src.slice(cache, cache + 400);
  assert.ok(cacheBlock.indexOf('showUpdateBar(rec.latest)') >= 0, '缓存命中时未弹浮条');
});

test('账号下拉：Top Layer + 避让遮挡 + 多账号不自动展开', () => {
  // 下拉进入 Top Layer（manual popover），失败时回退 z-index。
  assert.ok(src.indexOf("setAttribute('popover', 'manual')") >= 0, '缺少 manual popover');
  assert.ok(src.indexOf('showPopover()') >= 0, '缺少 showPopover');
  assert.ok(src.indexOf('hidePopover()') >= 0, '缺少 hidePopover');
  assert.ok(src.indexOf('flyPopoverBroken') >= 0, '缺少 popover 回退标记');
  // 定位避让：会检测可交互元素并计算重叠。
  assert.ok(src.indexOf('function placeFly') >= 0, '缺少 placeFly');
  assert.ok(src.indexOf('obstacles') >= 0, '缺少遮挡检测');
  // 多账号自动填充不再自动展开下拉。
  const af = src.indexOf('async function autoFill()');
  assert.ok(af >= 0, '缺少 autoFill');
  const afEnd = src.indexOf('// ---------- 保存提示', af);
  const afBlock = src.slice(af, afEnd > af ? afEnd : af + 2000);
  assert.equal(/openFly\(/.test(afBlock), false, 'autoFill 多账号不应自动 openFly');
  // 点下拉标题/空白区会收起。
  assert.ok(src.indexOf("closest('.fly-row')") >= 0, '缺少下拉非选项区点击收起判断');
});

test('账号下拉：键盘打开、默认选中第一条与回车填写', () => {
  // 打开后默认选中第一条。
  assert.ok(src.indexOf('setFlyActive(uiFlyRows.length ? 0 : -1)') >= 0, '下拉打开未默认选中第一条');
  // 密码框聚焦按 ↓ 触发选账号。
  const kd = src.indexOf('function onKeydownCapture(e)');
  assert.ok(kd >= 0, '缺少 onKeydownCapture');
  const kdEnd = src.indexOf('// 页面跳转后：新页面检查', kd);
  const block = src.slice(kd, kdEnd > kd ? kdEnd : kd + 4000);
  assert.ok(block.indexOf("e.key === 'ArrowDown'") >= 0, '缺少 ↓ 打开逻辑');
  assert.ok(block.indexOf('onlyFields.password === t') >= 0, '未限定当前密码框');
  assert.ok(block.indexOf('onKeyClick({') >= 0, '未复用钥匙点击逻辑');
  assert.ok(block.indexOf("e.key === 'Enter' && uiFlyActive >= 0") >= 0, '缺少回车填入逻辑');
  assert.ok(block.indexOf("e.key >= '1' && e.key <= '9'") >= 0, '缺少数字键快选');
});

