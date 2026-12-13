# 阶段 4b 测试报告（管理后台设备页与设置页）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash） · 第 2 次运行 · 日期：2026-12-13
> 依据：`doc/tasks/RULES.md` 第 5/6 节、`doc/tasks/stage4b.md` 测试任务、`doc/tasks/stage4b_interfaces.md` 第 0–6 节、`doc/PROJECT.md` 第 14 节（T10/T12/T13/T15/T16）。
> 约束：未读取 `app/web/js/` 与 `app/web/shared/api.js` 的实现，未读取编码方测试；只通过 `require` 调用被测模块，HTML/CSS/JS 仅做文本级静态检查与 HTTP 取资源。

## 1. 做了什么（按任务编号）

- **S4b-T01 静态检查（7 个用例，全部通过）**：index.html 无内联 `<script>` 内容与 `on*=`；app.js 生成的 HTML 字符串无内联事件；`app/web` 全部 js `node --check`；`app.css` 含接口第 3 节 4 个新增类且声明体非空；与基线 `5c31389` 逐选择器比对确认既有类未改动；index.html 引用的本地资源在真实 embed 中逐个 GET 200；项目 `node --test test/` 43/43 通过（api.js 缺省行为回归）。
- **S4b-T02 rawBody 单元检查（新增，4 个用例）**：用假 fetch 直接验证 `options.rawBody` 的 Uint8Array / ArrayBuffer 两种形态原样发出、`Content-Type: application/octet-stream`、Authorization 与 method 不变、与 JSON body 同时给出时 rawBody 优先、不传 rawBody 时仍按 JSON 序列化（缺省行为逐字未变）。
- **S4b-T02a e2e 黑盒（1 个用例，7 个阶段）**：真实构建 + 临时证书 + 临时 `KD_ROOT`，`ITER=100000`、`NODE_TLS_REJECT_UNAUTHORIZED=0`、无人工输入。覆盖 init/登录、设备列表字段/改名（含空名与超长 400）/解锁记录列表与删除/删除设备（列表消失 + 该设备令牌 401）、备份设置 GET/PUT 与非法值 400、目录 mkdir/dirs（含重复目录失败）与 data 不可写、手动备份创建/列表字段/删除、定时 auto 备份生成与 `DELETE` 409 `AUTO_PROTECTED`、`download` 取字节 + `rawBody` 上传恢复 + pre_restore 生成 + 恢复后数据一致。
- **S4b-T02b e2e 黑盒（1 个用例，7 个阶段）**：预置分组/2 条目/1 条历史；`addNeverSave` 返回 `{id,host}`、id 规则（`ns-` 前缀、8–64 位）、同 host 幂等、`www.` 归并、第二台设备 sync 可见、`removeNeverSave` 后本机消失且第二台设备 sync 拉不到（deleted 语义）、锁定后缓存丢弃、重新解锁从 sync 重新拉取；`changeMasterPassword` 旧密码错误映射与「保持解锁、数据不变」、成功返回新恢复密钥、onStep 文案/进度/总数、pre_change 备份、条目+历史+分组+永不保存快照一致、旧密码 401、新密码可解锁、第二台设备旧 token 401 且触发 onUnauthorized、旧恢复密钥作废、新恢复密钥 recover 成功并再次换新。
- 补齐第 1 次运行缺漏：第 1 次运行因编码未完成而失败的 app.css 新增类、rawBody、永不保存/改主密码三类用例，本次全部重跑通过；新增 rawBody 专项、历史快照、旧密码错误、设备删除、名称校验、重复目录等用例。

## 2. 文件清单

新增：

- `test_codebuddy/js/s4b_rawbody.test.js`（本次新增，4 个用例）

修改：

- `test_codebuddy/js/s4b_e2e.test.js`（第 1 次运行已存在；本次补历史快照、旧密码错误、设备删除/名称校验、重复目录、auto 备份改为定时触发、恢复令牌双形态判定、锁定缓存用例）
- `test_codebuddy/js/s4b_static.test.js`（第 1 次运行已存在，本次未改内容，仅重跑）
- `test_codebuddy/js/index.js`（追加 require rawBody 用例）
- `test_codebuddy/js/_s3_helpers.js`（服务就绪等待由 `Date.now()` 改为单调时钟 `performance.now()`，见第 5 节问题 2）
- `doc/tasks/stage4b_test_report.md`（本文件）

未修改 `app/`、`userscript/`、`scripts/`、`doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、其它阶段报告。

## 3. 命令与真实输出摘要

### 3.1 重新编译

```text
$ cd app && GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache go build ./...
BUILD_EXIT=0
```

（测试进程内 `go build ./cmd/keydock` 也随每次 e2e 重新执行，成功后才启动服务。）

### 3.2 全部 js 语法

由 S4b-T01「全部 js 通过 node --check」用例覆盖，结果 `ok 93`；测试自身 `node --check` 亦通过。

### 3.3 测试全量运行

```text
$ node --test test_codebuddy/js/
1..103
# tests 103
# pass 103
# fail 0
# skipped 0
# duration_ms 87252.820703
```

4b 用例逐条：

```text
ok 91 - S4b-T01 index.html 无内联 <script> 内容、无 on*= 事件属性
ok 92 - S4b-T01 app.js 生成的 HTML 字符串不含内联事件属性（CSP）
ok 93 - S4b-T01 全部 js 通过 node --check
ok 94 - S4b-T01 app.css 含接口第 3 节全部新增类
ok 95 - S4b-T01 app.css 未改动既有类定义（与阶段基线比对）
ok 96 - S4b-T01 index.html 引用的本地资源在 embed 中全部 GET 200
ok 97 - S4b-T01 项目 node --test test/ 全过（api.js 缺省行为回归）
ok 98 - S4b-T02 rawBody：Uint8Array 原样作为请求体，Content-Type 为 octet-stream
ok 99 - S4b-T02 rawBody：ArrayBuffer 原样作为请求体
ok 100 - S4b-T02 rawBody 与 JSON body 同时给出时以 rawBody 为准
ok 101 - S4b-T02 缺省 JSON 路径未受影响（不传 rawBody 仍为 JSON 字符串）
ok 102 - S4b-T02a 设备、备份设置、目录、备份列表与 rawBody 恢复
ok 103 - S4b-T02b 永不保存与修改主密码全流程
```

关键运行内诊断（原样摘录）：

```text
# 自动备份计划设为 13:17（Asia/Shanghai，1 分钟后），等待调度
# 恢复后旧令牌：401（服务端吊销了全部会话，未签发新令牌）
# 永不保存列表（含 www 记录）：[{"id":"ns-YWRzLmV4YW1wbGUuY29t","host":"ads.example.com"}]
# 锁定下 neverSave() 抛 LOCKED（缓存已丢弃，与 items() 行为一致）
# onStep 文本：验证当前主密码|服务端自动备份 → keydock-pre_change-20261213-132147.db|生成新的库密钥|重新加密 6 条记录（含历史版本）…|||||||提交（单个事务）|其他设备的令牌已失效
```

### 3.4 项目既有回归（供对照，非本阶段用例）

```text
$ node --test test/
# tests 43
# pass 43
# fail 0
```

```text
$ node test/test_vault.js
==> 全部通过：init/lock/unlock/saveItem/groups/delete/undelete/history/restore/冲突/recover
```

## 4. 统计

| 项 | 结果 |
|---|---|
| 编译（Go `go build ./...` / `cmd/keydock`） | 通过 |
| 4b 用例 | **13 / 13 通过**（S4b-T01 7 + rawBody 4 + S4b-T02a 1 + S4b-T02b 1） |
| test_codebuddy 全量 | **103 / 103 通过**，0 跳过 |
| 项目 `node --test test/`（T01 内嵌） | 43 / 43 通过 |
| 项目 `node test/test_vault.js` | 通过 |
| 缺陷 | 见第 5 节缺陷单：0 条代码错，4 条方案不清/测试错，最终归属由 AWS Quick 判定 |

## 5. 问题

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| D4b-01 | S4b-T02a 阶段 G | `POST /restore/upload` 成功后，原设备令牌立即失效（`GET /backups` 得 401 `UNAUTHORIZED`），服务端未签发新令牌 | `stage4b_interfaces.md` 第 1 节：恢复会吊销全部会话并**为当前设备签发新令牌，响应含新 token，走 api.js 的 setToken**；而 2d 接口与实现只返回 `{restoredFrom,preRestore}` | 方案不清（文档与既有服务端冲突；编码报告 5.1 已按真实服务端改为恢复后 `lock()` 回解锁页，与验收清单「用该备份恢复后重新解锁」一致） |
| D4b-02 | S4b-T02a 阶段 D | `POST /fs/mkdir` 建已存在目录返回 **409 `EXISTS`** | 4b 接口表：**400** `CONFLICT`（已存在） | 方案不清（2d 实现为 409 EXISTS；编码报告 5.2 已记录、前端兼容两种 code；本用例接受 400/409 与 CONFLICT/EXISTS） |
| D4b-03 | S4b-T02a 阶段 F（第 1 次运行） | 每日 00:00 计划下重启服务，25 秒内未出现 `auto` 备份；`lastAt=0`、`nextAt` 为未来时刻，说明**重启不做补备份** | 若启动补备份是需求，则重启后应补一次自动备份 | 测试错（2d 文档未承诺启动补做；第 1 次运行按「启动补备份」设计用例）。已改为把计划设为 **1 分钟后** 等调度真实触发，本次 auto 备份生成、`DELETE` 409 `AUTO_PROTECTED` 均通过 |
| D4b-04 | S4b-T02b 阶段 B | 锁定状态下 `neverSave()` 抛 `LOCKED`，而非返回空数组 | 接口 2.1 只写「锁定即丢弃」，未规定锁定下的返回形态 | 方案不清（与 `items()`/`history()` 锁定即抛 LOCKED 的既有约定一致，判定为可接受；用例同时接受「空数组」与「LOCKED」两种形态） |

补充说明（不计缺陷）：`PATCH /devices/{id}` 2b 为 200 设备对象、4b 为 200 空；`DELETE /devices/{id}`、`DELETE /unlocks/{id}` 2b 为 204、4b 为 200；`PUT /settings/backup` 非法字段 2d 为 `BAD_SETTING`、4b 为 `BAD_REQUEST`。用例只断言 2xx/400 等语义，不绑定冲突的那一维。

### 5.2 其它问题与处理

1. **第 1 次运行的失败项已消失**：`app.css` 缺 3 个新增类、`api.js` 无 rawBody（`/restore/upload` 返回 400「文件过小」）、`vault.js` 无 `neverSave`/`changeMasterPassword` 均因编码未完成；本次全部通过。
2. **服务就绪等待偶发误判超时**：第 2 次运行出现两次「30 秒内服务未就绪」，实际耗时仅 0.2–1.3 秒，日志为空。根因是等待循环用 `Date.now()` 计时，而本机（WSL）系统时间会被宿主校时向前跳，导致 `now > deadline` 立即成立。处理：`_s3_helpers.js` 与 `s4b_e2e.test.js` 的就绪等待改用单调时钟 `performance.now()`；改后连续多次运行（含全量 103 用例）不再复现。属测试基础设施问题，不是产品缺陷。
3. **auto 备份触发方式**：定时备份调度按分钟粒度执行，用例把 `time` 设为「1 分钟后」（Asia/Shanghai）并最多等 150 秒；本次在 1 分钟内触发，`DELETE` auto 条目稳定得到 409 `AUTO_PROTECTED`。若较慢时机会把 e2e 拉长到 2 分钟左右，仍在 900 秒超时内。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **D4b-01 归属**：恢复接口「签发新 token」以文档为准（则服务端与前端都需改），还是以既有 2d 实现为准（则 `stage4b_interfaces.md` 第 1 节该句需修正）？当前验收清单写「用该备份恢复后重新解锁」，与 2d 行为一致，请 AWS Quick 裁决。
2. **D4b-02 归属**：`fs/mkdir` 已存在的状态码取 400 还是 409、错误码取 `CONFLICT` 还是 `EXISTS`？前端已兼容，测试不绑定，但接口文档应统一。
3. **锁定下 `neverSave()` 的返回形态**：是否需要显式规定为「空数组」？当前实现抛 `LOCKED`，与 `items()`/`history()` 一致。
4. **启动补备份**：阶段 2d 未要求在服务重启后补做漏掉的自动备份。若产品需要「关机期间错过的备份在启动后补一次」，属新需求，请确认是否纳入后续阶段。
5. **`www.` 归并的显示值**：`addNeverSave('www.ads.example.com')` 后列表中的 `host` 显示为去 `www.` 的 `ads.example.com`（id 相同、不重复）。接口只规定 id 去 `www.`，未规定展示值，当前行为可接受，请确认。
6. **未覆盖项**：①「AAD 不符的永不保存密文应跳过并 console.warn」需直接改服务端库文件构造坏密文，未在 e2e 中覆盖；②`addNeverSave` 网络失败时「抛错且不保留本地变更」未构造断网场景（避免为单个断言重启服务），建议由编码方单测或验收手工覆盖。两项均未发现异常。
