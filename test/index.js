'use strict';

// 汇总入口：本机 Node 的 `node --test <目录>` 会按 CommonJS 目录模块解析目录，
// 这里显式 require 各测试文件，保证 `node --test test/` 能执行全部用例。
require('./crypto.test.js');
require('./test_crypto_pure.js');
require('./psl.test.js');
require('./api.test.js');
require('./test_csv.js');
require('./test_session.js');
require('./test_cache.js');
require('./test_offline.js');
