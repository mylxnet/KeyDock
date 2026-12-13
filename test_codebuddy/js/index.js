'use strict';
// 汇总入口：本机 Node 22 把 `node --test <目录>` 按 CommonJS 目录模块解析（index.js），
// 不会自动扫描目录下的 *.test.js。显式 require 全部用例，保证
// `node --test test_codebuddy/js/` 与 `node --test test_codebuddy/js/*.test.js` 结果一致。

require('./t01_vectors.test.js');
require('./t02_format.test.js');
require('./t03_failures.test.js');
require('./t04_recovery.test.js');
require('./t05_psl.test.js');
// 阶段 3
require('./s3_api.test.js');
require('./s3_vault.test.js');
require('./s3_static.test.js');
// 阶段 4a
require('./s4a_csv.test.js');
require('./s4a_static.test.js');
// 阶段 4b
require('./s4b_static.test.js');
require('./s4b_rawbody.test.js');
require('./s4b_e2e.test.js');
