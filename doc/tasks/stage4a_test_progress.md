# 阶段 4a 测试进度（CodeBuddy · 第 1 次运行）

- 时间：2026-12-13（第 1 次运行，与编码 Agent 并行）
- 依据：`doc/tasks/RULES.md` 第 5 节、`doc/tasks/stage4a.md` 测试任务、`doc/tasks/stage4a_interfaces.md` 第 2/3/4.4/5 节、`doc/PROJECT.md` 第 14 节（T17）。
- 约束遵守：未读取 `app/web/js/`、`app/web/shared/api.js`、`app/web/shared/csv.js` 的实现，未读取编码方测试；仅通过 `require` 调用被测模块，并对 HTML/CSS 做文本级静态检查。
- 本次只写用例、做语法检查，不等待编码完成；编码报告出现后由第 2 次运行全量编译、运行并出缺陷单/测试报告。

## 1. 新增 / 修改文件

| 文件 | 说明 |
|---|---|
| `test_codebuddy/js/s4a_csv.test.js` | S4a-T01，KDCsv.parse 黑盒单测（17 个） |
| `test_codebuddy/js/s4a_static.test.js` | S4a-T02，静态检查（7 个） |
| `test_codebuddy/js/index.js` | 追加 require 上述两个文件 |

构建/临时文件按约定放在 `$HOME/build/keydock-test/`（静态检查复用 `_s3_helpers.startServer` 的临时证书与临时 KD_ROOT）。

## 2. 用例清单

### S4a-T01 `shared/csv.js`（17 个）

| # | 用例 | 断言要点（对应接口） |
|---|---|---|
| 1 | 基本解析与返回值 | `{fname, rows}`；fname 原样；字段 `k/title/url/user/pw/st/act/on`；name 空为 `''`；新账号 `new` 且默认勾选 |
| 2 | `k` 行号 | 首条数据 `k=1`，连续递增（含表头偏移） |
| 3 | 表头顺序可变 / 多余列忽略 | 按列名取值，`name/url/username/password/note/extra` 乱序 |
| 4 | 缺 `name` 列 | 可解析，title 为空 |
| 5 | 表头大小写与空格 | ` URL , UserName , Password ` 可识别 |
| 6 | BOM（调用方已去） | 去除 `\uFEFF` 后首列无残留 |
| 7 | BOM（原始传入） | 兼容则首列不带 BOM；不兼容只允许抛 `BAD_HEADER`（接口允许） |
| 8 | 引号字段 | 引号内逗号、`""`→`"`、引号内换行不拆行 |
| 9 | 行分隔 | `\r\n` / `\r` / 混合 / 末行无换行 |
| 10 | 空行过滤 | 纯空行、仅逗号行不计入数据行 |
| 11 | 空字段 | 空用户名不算 bad；空密码为 bad 且默认不勾选 |
| 12 | 表头校验 | 分别缺 url/username/password 及全中文表头，抛 `BAD_HEADER`，message 含当前表头原文 |
| 13 | 条数上限 | 10000 条通过；10001 条抛 `TOO_MANY`，message 含「10,000」 |
| 14 | 分类总表 | new / same / dup（act=keep）/ fdup / bad 三型；默认勾选表；路径与 scheme 不同不算差异 |
| 15 | fdup 与现有账号重叠 | 靠前行 `fdup`，靠后保留行再与现有账号比对为 `same` |
| 16 | 同主机不同用户名 | 不构成 fdup |
| 17 | 不同域名同用户名 | 不构成 fdup |

### S4a-T02 静态检查（7 个）

| # | 用例 | 断言要点 |
|---|---|---|
| 1 | index.html 内联脚本 / 事件属性 | 无内联 `<script>` 内容；无 `on*=` 属性 |
| 2 | 脚本加载顺序 | `shared/csv.js` 恰好一次，位置在 `shared/api.js` 之后、`js/vault.js` 之前 |
| 3 | 动态 HTML 内联事件 | 对 `app.js` 做文本扫描，生成字符串内不得出现 `onclick=` 等（CSP 要求） |
| 4 | 全部 js 语法 | `app/web` 下所有 `.js` 通过 `node --check` |
| 5 | app.css 新增类 | 含 `.drop`、`.drop.over`、`.prog`、`.prog i`、`.log`、`.st.fdup`、`.st.bad` |
| 6 | app.css 既有类未改 | 以 `git show HEAD:app/web/app.css` 为基线，逐选择器比对声明体 |
| 7 | 页面引用 GET 200 | 解析 index.html 的本地 `src/href`，用真实服务（临时证书/临时根目录）逐个请求 200 |

## 3. 本次执行与编译

| 命令 | 结果 |
|---|---|
| `node --check test_codebuddy/js/s4a_csv.test.js` | 通过 |
| `node --check test_codebuddy/js/s4a_static.test.js` | 通过 |
| `node --check test_codebuddy/js/index.js` | 通过 |
| `node --test test_codebuddy/js/s4a_csv.test.js` | 17 个全部 SKIP：`app/web/shared/csv.js` 尚未生成（编码进行中） |
| `node --test --test-name-pattern="node --check" …/s4a_static.test.js` | 1 个通过 |
| `node --test --test-name-pattern="app.css" …/s4a_static.test.js` | 既有类未改用例通过；新增类用例失败（`.drop/.prog/.log/.st.fdup/.st.bad` 等尚未补入，属于编码未完成，非用例错误） |

未运行：T02 的 index.html 顺序与 GET 200 用例（`index.html` 尚未引用 `csv.js`、服务端可能正在改动），留待第 2 次运行。

## 4. 疑问

1. fdup 的键允许用 `baseDomain(host)` 或 prototype 的主机名定义（接口第 2 节）。用例只断言「完全同一主机名」的重复，未断言 `www.a.com` 与 `a.com` 是否合并，避免两种实现择一导致的误判。
2. `k` 为「行号（0 起，含表头偏移）」，但空行被丢弃后是按物理行号还是按结果序号递增，接口未写明；用例仅在无空行场景断言连续。
3. 空文件、只有表头、表头重复列名的行为接口未规定，本阶段未覆盖。
4. 分类总表第 2 行（`mail.example.com` 的 alice）依赖「host + username」比较时忽略路径与 scheme；若实现按完整 URL 比较，用例会失败并记缺陷。
5. T02 第 3 条对 `app.js` 的内联事件检查是文本正则扫描，可能对注释/字符串常量产生误报，第 2 次运行若命中会人工复核后归属。
6. app.css 既有类比对以当前 `HEAD` 为基线；若编码方对既有规则做了纯格式改动也会被判为改动，需按 RULES「不得改动既有类」处理。

## 5. 第 2 次运行计划

编码 `stage4a_report.md` 出现后：重新 `node --check`、`node --test test_codebuddy/js/` 全量运行，逐条判定缺陷，写 `doc/tasks/stage4a_test_report.md` 与缺陷单。
