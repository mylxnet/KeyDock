/**
 * 密钥坞 KeyDock · 测试辅助（仅在 KD_TEST_PAGES=1 时由服务端下发内容）
 *
 * 用途：交给用户/验收人员手动测试时，不要求手动输入任何密码（PROJECT.md 14.1）。
 * 该文件始终随 go:embed 打包，但服务端在正式模式下返回空内容，不会进入运行页面。
 */
(function () {
  'use strict';
  window.KD_TEST = {
    password: 'KeyDock-Test-2026',
    newPassword: 'KeyDock-New-2026',
    wrong: 'wrong-pass-0000'
  };
})();
