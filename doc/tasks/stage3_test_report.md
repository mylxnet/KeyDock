# 阶段 3 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）。依据：`doc/tasks/stage3_interfaces.md`、`doc/tasks/stage3.md`（测试任务表 S3-T01～S3-T05）、`doc/PROJECT.md` 第 2、14 节、`doc/tasks/stage2d_interfaces.md` 第 7 节。
> 约束：未查看 `app/web/js/`、`app/web/shared/api.js` 的实现，未查看编码 Agent 的测试；测试只写 `test_codebuddy/`，构建与临时数据均在 `$HOME/build/keydock-test/`。
> 启动信号：编码报告 `doc/tasks/stage3_report.md` 已出现，本次重新编译并全量运行。

## 1. 做了什么（按任务编号）

| 编号 | 用例文件 | 内容 |
|---|---|---|
| S3-T01 | `test_codebuddy/go/backuppkg/catchup_test.go` | C3-0 停机补备份：6 个注入时钟用例（跨 1 个计划点补 1 次；跨 3 个只补最近 1 次；当天计划点已备份不补；02:00 启动补前一日；keep=1 补后清理；freq=off 不补） |
| S3-T02 | `test_codebuddy/go/stage3_testassist_test.go` | `/test-assist.js`：`KD_TEST_PAGES=1` 返回脚本且含三个测试密码；未设置时 200 + `application/javascript` + 长度 0 |
| S3-T03 | `test_codebuddy/js/s3_api.test.js` | KDApi 假 fetch：请求头、`/api/v1` 前缀、2xx JSON、204→null、raw→ArrayBuffer、**POST body 序列化**、错误映射（status/code/message/retryAfter）、NETWORK、超时、onUnauthorized、静默续签至多一次 |
| S3-T04 | `test_codebuddy/js/s3_vault.test.js` | KDVault 对真实临时 HTTPS 服务：状态流转/锁定/错误主密码、条目/过滤/计数/分组/历史/删除、两实例冲突、recover；**本次补充分组长度边界（1、20）与 groups() 结构/排序、items() 字段、locked 状态读方法抛 LOCKED** |
| S3-T05 | `test_codebuddy/js/s3_static.test.js` | index.html 无内联 `<script>` 内容与 `on*=`；脚本引用顺序；全部 js `node --check`；页面本地 `src/href` 经真实服务 GET 全 200 |

本次仅在 `test_codebuddy/` 与 `doc/tasks/stage3_test_report.md` 内改动，未触碰 `app/`、`prototype/`、其他 `doc/` 文件，未执行任何 git 写操作。

## 2. 文件清单

新增（第 1 次运行已建，本次沿用）：
- `test_codebuddy/go/backuppkg/catchup_test.go`
- `test_codebuddy/go/stage3_testassist_test.go`
- `test_codebuddy/js/_s3_helpers.js`
- `test_codebuddy/js/s3_api.test.js`
- `test_codebuddy/js/s3_vault.test.js`
- `test_codebuddy/js/s3_static.test.js`
- `doc/tasks/stage3_test_report.md`（本文件）

修改（本次第 2 次运行补齐用例）：
- `test_codebuddy/js/s3_api.test.js`：新增「POST 请求体按 JSON 序列化、method 透传」用例（接口第 2 节 `body?`）。
- `test_codebuddy/js/s3_vault.test.js`：新增分组 1/20 字长度边界、`groups()` 结构与排序、`items()` 字段检查；新增「locked 读方法抛 LOCKED」用例。
- `test_codebuddy/js/index.js`：第 1 次运行已加入三个阶段 3 文件（本次未改）。

## 3. 命令与真实输出摘要

### 3.1 Go 编译与静态检查（`test_codebuddy/go`）

```
$ gofmt -l .
（无输出）

$ go vet ./...
（无输出）

$ go build ./...
（无输出）
```

### 3.2 Go 全量测试（`-race -count=1`，CGO_ENABLED=1）

```
$ go test -race -count=1 ./...
ok  	keydock/test	254.584s
ok  	keydock/test/backuppkg	21.124s
```

阶段 3 用例逐条（`-run 'TestS3T01'` / `'TestS3T02'`）：

```
--- PASS: TestS3T01CatchUpOneMissed (0.56s)
--- PASS: TestS3T01CatchUpOnlyLatest (0.76s)
--- PASS: TestS3T01StartupBeforeTodaysDue (0.57s)
--- PASS: TestS3T01NoCatchUpWhenBackedUp (0.31s)
--- PASS: TestS3T01CatchUpRespectsKeep (0.87s)
--- PASS: TestS3T01FreqOffNoCatchUp (0.28s)
ok  	keydock/test/backuppkg	4.371s

--- PASS: TestS3T02TestAssistEnabled (1.83s)
--- PASS: TestS3T02TestAssistDisabled (0.94s)
ok  	keydock/test	3.786s
```

### 3.3 Node 阶段 3 分文件

```
$ node --test test_codebuddy/js/s3_api.test.js
# tests 10  # pass 10  # fail 0
# 续签调用次数 = 0（接口未规定 KDApi 如何得知令牌剩余有效期）

$ node --test test_codebuddy/js/s3_vault.test.js
# tests 5  # pass 5  # fail 0
# 冲突错误：name=KDConflict code=CONFLICT

$ node --test test_codebuddy/js/s3_static.test.js
# tests 4  # pass 4  # fail 0
```

### 3.4 Node 全量（汇总入口，含阶段 1 回归）

```
$ node --test test_codebuddy/js/
1..62
# tests 62
# pass 62
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 8302.189235
```

### 3.5 回退/重跑说明

本次首轮把 `s3_api.test.js` 与 `s3_vault.test.js` 放在两条并发命令里同时执行时，`s3_vault` 第 1 个用例出现一次 `30 秒内服务未就绪：fetch failed`。单独重跑该文件即 `5/5` 通过，再跑汇总入口 `62/62` 通过。判定为两套件并发抢编译/端口导致的测试环境抖动，非产品缺陷；汇总入口为单进程顺序执行，结果稳定。

## 4. 统计

- Go 编译：`test_codebuddy/go` 两个包 `build` / `vet` / `gofmt` 全部通过。
- Go 全量测试：2/2 个包通过（`-race -count=1`）；其中阶段 3 `TestS3T01` 6/6、`TestS3T02` 2/2。
- Node 全量测试：62/62 通过；阶段 3 部分：S3-T03 10/10、S3-T04 5/5、S3-T05 4/4（共 19）。
- 阶段 3 用例合计：27 个（Go 8 + Node 19），全部通过。
- 缺陷：0（详见第 5 节「缺陷单」）。

## 5. 问题

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| — | — | 本次全量运行未发现有效缺陷 | — | — |

说明：无产品缺陷可开单。S3-T04「locked 读方法抛 LOCKED」实际通过，证实实现对 `items/deleted/groups/filter/counts` 在 locked 下均抛 `KDError code='LOCKED'`，与接口第 3 节「所有方法在 locked 状态调用抛 LOCKED」一致；编码报告疑问 4 据此可关闭。

### 5.2 需要在报告中说明的非缺陷项

1. **KDApi 静默续签不可触发（方案不清，非代码缺陷）**：接口第 2 节要求「令牌剩余有效期 < 24 小时时静默续签」，但 `create` 仅注入 `getToken/setToken`，令牌为无过期信息的随机串，实现无从得知剩余有效期。用例实测续签调用 0 次；测试采用兼容断言：只校验「同一时刻至多一次」且「若发生则 POST `/token/refresh`、写回新令牌、后续请求用新令牌」。详见第 7 节疑问 1。
2. **测试自身问题已在第 1 次运行修正**（沿用）：`BAD_URL` 用例改用 `http:// example.com`；写操作前推进注入时钟以避免同 `updatedAt` 被判 superseded；汇总入口按 `process.pid` 生成独立二进制避免并发互踩。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **KDApi 如何得知令牌剩余有效期**：若需真正实现 24 小时内静默续签，`create` 需额外注入到期时间来源（如 `getExpiresAt` 或令牌响应携带 `expiresAt` 并持久化）。当前接口未规定，建议 AWS Quick 明确；在此之前续签逻辑无法被有效验证。
2. **`GET /recover/prelogin` 新增 `wrappedVKRk`**（编码报告疑问 1）：属服务端响应字段增量变更，本次 recover 用例在真实服务下已跑通；是否接受该变更请 AWS Quick 确认。
3. **`restoreHistory` 返回值**：接口未规定，用例只校验调用后 `items()` 明文与 rev 变化。
4. **`deleteGroup` 后 `groupId` 表示**：接口写「置空」，用例接受空串/空值。
5. **`test-assist.js` 的 `Content-Type`**：用例接受 `application/javascript` 与带 `; charset=utf-8` 两种写法。
6. **`history` 中「解不开的条目 password=null」**：正常流程无法构造不可解密历史，本阶段未覆盖，建议在后续导入/密钥异常场景补充。
