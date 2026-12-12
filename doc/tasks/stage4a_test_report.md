# 阶段 4a 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）。依据：`doc/tasks/RULES.md` 第 5/6 节、`doc/tasks/stage4a.md`（测试任务 S4a-T01/T02）、`doc/tasks/stage4a_interfaces.md` 第 1/2/3/4.4/5 节、`doc/PROJECT.md` 第 14 节（T17）。
> 约束：未查看 `app/web/js/`、`app/web/shared/api.js`、`app/web/shared/csv.js` 的实现，未查看编码 Agent 的测试；`csv.js` 仅通过 `require` 黑盒调用，HTML/CSS/JS 仅做文本级静态检查。测试只写 `test_codebuddy/`，构建与临时数据均在 `$HOME/build/keydock-test/`。
> 启动信号：编码报告 `doc/tasks/stage4a_report.md` 已出现，本次重新编译并全量运行。

## 1. 做了什么（按任务编号）

| 编号 | 用例文件 | 内容 |
|---|---|---|
| S4a-T01 | `test_codebuddy/js/s4a_csv.test.js` | `KDCsv.parse` 黑盒单测，共 20 个：返回值与字段、`k` 序号、表头乱序/缺省/大小写、BOM、引号内逗号/双引号/`\n`/`\r\n`、`\r\n`/`\n`/`\r`/末行无换行、空行过滤、空字段、表头缺失（含当前表头文案）、10000 上限与文案、七种分类与默认勾选、fdup 取靠后一行、fdup 键忽略 scheme/路径、同主机不同用户名、不同域名同用户名、仅表头返回空 rows |
| S4a-T02 | `test_codebuddy/js/s4a_static.test.js` | 静态检查，共 8 个：`index.html` 无内联 `<script>` 内容与 `on*=`、`csv.js` 加载位置、`app.js` 动态字符串无内联事件、全部 js `node --check`、`app.css` 含第 3 节全部类且声明体非空、既有类定义与基线 `HEAD` 逐条一致、`csv.js` 为纯逻辑模块（不访问 `document`/`localStorage`）、页面本地 `src/href` 经真实服务 GET 200 |
| 回归 | `test_codebuddy/js/s3_static.test.js` | 阶段 3 的脚本顺序断言按阶段 4a 接口补入 `shared/csv.js`（api.js 之后、vault.js 之前），其余不变 |

本次同时修正了第 1 次运行留下的 3 处测试侧问题（详见第 5 节），未改动任何 `app/`、`prototype/` 或其他 `doc/` 文件，未执行任何 git 写操作。

## 2. 文件清单

修改（本次第 2 次运行）：
- `test_codebuddy/js/s4a_csv.test.js`
  - `k` 断言由「首条数据 k=1」改为「首条数据 k=0」：接口「0 起，含表头偏移」有歧义，prototype `parseCSV` 在 shift 表头后 `rows.map((r,k)=>…)`，界面标准以 prototype 为准。
  - `BAD_HEADER` 文案断言允许逗号后空格：prototype 用 `hd.join(', ')` 输出当前表头，接口只要求「逗号连接」。
  - 分类用例重构：原用例中 same/dup 行共用同一 host+username，按接口「文件内重复优先」会被判为 fdup；改用不同主机分别验证 same/dup，并补充 fdup 保留靠后行密码/名称的断言。
  - 新增：引号内 CRLF、fdup 键忽略 scheme/路径、仅表头返回空 rows、`TOO_MANY` 完整文案。
- `test_codebuddy/js/s4a_static.test.js`
  - 新增 `csv.js` 纯逻辑检查（去注释后扫描 `document`/`localStorage`）。
  - `app.css` 新增类检查增加「声明体非空」。
- `test_codebuddy/js/s3_static.test.js`
  - `EXPECTED_SCRIPTS` 按阶段 4a 接口加入 `shared/csv.js`。
- `doc/tasks/stage4a_test_report.md`（本文件）

未新增用例文件；第 1 次运行的 `test_codebuddy/js/index.js` 已注册两个 4a 文件，本次未改。

## 3. 命令与真实输出摘要

### 3.1 Node 阶段 4a 分文件

```
$ node --test test_codebuddy/js/s4a_csv.test.js
# tests 20
# pass 20
# fail 0
# skipped 0

$ node --test test_codebuddy/js/s4a_static.test.js
# tests 8
# pass 8
# fail 0
# skipped 0
```

### 3.2 Node 全量（汇总入口，含阶段 1～3 回归）

```
$ node --test test_codebuddy/js/
1..90
# tests 90
# pass 90
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 9751.09257
```

### 3.3 Go 测试模块（`test_codebuddy/go`，`GOPATH/GOCACHE/GOPROXY` 按 RULES 设置）

```
$ gofmt -l .
（无输出）
$ go build ./...
BUILD_OK
$ go vet ./...
VET_OK
$ go test -race -count=1 ./...
ok  	keydock/test	209.668s
ok  	keydock/test/backuppkg	11.971s
```

测试辅助在 S4a-T02 的 GET 200 用例中重新编译了 `./cmd/keydock` 并启动真实 HTTPS 临时服务（临时证书、临时 `KD_ROOT`），编译与启动均成功。

### 3.4 静态检查结果

- `index.html` 无内联 `<script>` 内容、无 `on*=` 事件属性。
- 脚本顺序：`shared/crypto.js → shared/psl.js → shared/api.js → shared/csv.js → js/vault.js → test-assist.js → js/ui.js → js/app.js`，`csv.js` 恰好一次且位置符合接口。
- `app/web` 下全部 js 通过 `node --check`。
- `app.css` 含 `.drop`、`.drop.over`、`.prog`、`.prog i`、`.log`、`.st.fdup`、`.st.bad`，且既有选择器定义与基线 `HEAD` 一致。
- 页面引用的本地资源经真实服务逐个请求全部 200。

### 3.5 未运行项

- 浏览器自动化实测未由测试 Agent 运行（本环境无 Playwright/Puppeteer/Chromium）；按 `stage4a.md` 由 AWS Quick 执行示例数据、预览徽标、三选、全选、导入、账号页核对、真实 Edge CSV 与浅/深色检查。

## 4. 统计

- Go 测试模块：`build` / `vet` / `gofmt` 通过；`-race` 全量 2/2 个包通过。
- Node 全量：90/90 通过，0 失败、0 跳过；其中阶段 4a 28/28（S4a-T01 20 + S4a-T02 8）。
- 首次编译通过：Go 2/2 包；Node 汇总入口 12/12 个 js 文件全部加载并执行。
- 缺陷：0（见第 5 节缺陷单）。

## 5. 问题

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| — | — | 本次全量运行未发现有效产品缺陷 | — | — |

### 5.2 首轮失败及处理（均为测试侧，不计缺陷）

| # | 用例 | 现象 | 根因 | 处理 |
|---|---|---|---|---|
| 1 | S4a-T01 `k` 行号 | 实际 `[0,1,2]`，用例期望 `[1,2,3]` | 接口「0 起，含表头偏移」表述有歧义；prototype 在 shift 表头后按数据行 0 起编号，实现与 prototype 一致 | 修正用例为 0 起；接口歧义列入疑问 1 |
| 2 | S4a-T01 表头缺失文案 | 实际 `当前表头：username, password, name`，用例要求原文 `username,password,name` | prototype 用 `hd.join(', ')`，接口只写「逗号连接」；实现与 prototype 一致 | 用例允许逗号后空格，仍要求按序含全部列名 |
| 3 | S4a-T01 分类总表 | 两行 same/dup 被实际判为 fdup | 用例把 same 与 dup 构造成同一 host+username，触发接口第 2 节「文件内重复优先、只留靠后一行」；实现正确 | 改用不同主机分别验证 same/dup，并补 fdup 保留靠后行断言 |
| 4 | S3-T05 脚本顺序（回归） | 全量运行时失败，实际脚本列表多出 `shared/csv.js` | 阶段 3 用例固定了精确脚本列表；阶段 4a 接口要求新增该脚本 | 在 `EXPECTED_SCRIPTS` 中按接口位置加入 `shared/csv.js` |

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **`k` 的语义**：接口写「k 为行号（0 起，含表头偏移）」，字面可理解为表头占 0、首条数据为 1；但 prototype `parseCSV` 在 `rows.shift()` 后 `map((r,k)=>…)`，首条数据为 0。本报告按 prototype（界面标准）断言 0 起，实现与之一致。建议在接口中改为「数据行序号，0 起」以消除歧义。
2. **`BAD_FORMAT` 的触发场景**：接口只列错误码未规定场景；编码实现用于空文件。本阶段未把空文件行为写成断言（仅记录实测 `BAD_FORMAT`、文案「文件为空或不是有效的 CSV 文件」），请 AWS Quick 确认是否接受。
3. **服务端白名单一行改动**（编码报告疑问 1）：为让 `/shared/csv.js` GET 200，`app/internal/api/api.go` 的 `sharedFiles` 增加了 `csv.js`。本测试的 GET 200 用例已通过；是否接受该服务端改动请 AWS Quick 判定。
4. **fdup 键的域名粒度**：接口允许 `KDPsl.baseDomain(host)` 或 prototype 的主机名定义二选一。用例只断言完全相同主机名的重复；`www.a.com` 与 `a.com` 是否合并随实现选择而不同，本阶段未断言。
5. **仅表头文件**：接口未规定。本次补充用例验证返回 `rows=[]` 且不抛错，实测通过；如产品要求报错请明确。
6. **浏览器验收**：示例数据、预览徽标、逐条三选/全部设为、导入统计、真实 Edge CSV、浅/深色仍需 AWS Quick 按 `stage4a.md` 验收清单执行。
