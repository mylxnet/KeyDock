# 阶段 2b 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash） · 基线：提交 `ff0e6f3` + 编码 Agent 工作区改动
> 依据：`doc/tasks/stage2b.md`、`doc/tasks/stage2b_interfaces.md`、`doc/PROJECT.md` 第 3/4/5/7/14 节
> 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试；HTTP 用例全部通过真实二进制黑盒调用，库内断言只按 PROJECT.md 第 4 节的表结构直接查库
> 时间：2026-12-12 20:40 开始，20:53 完成

## 1. 做了什么（按任务编号）

1. **重新编译**：`test_codebuddy/go` 独立模块（`replace keydock => ../../app`）在本次运行中 `gofmt -l`、`go vet ./...` 首次即通过，无编译错误。
2. **全量运行**：`go test -count=1 -timeout 30m -v .` 跑完阶段 0～2b 全部 87 个顶层用例（含 7 个子用例），首轮暴露 3 个失败，逐一判定后全部归属测试侧（见第 5 节与缺陷单），修正后复跑 **全部通过**。
3. **补齐缺漏用例**（对照 S2b-T01～T07 与接口逐条排查后新增）：
   - S2b-T01：全新空库但预置同名 `vault` 表 → `Open` 必须 `ErrMigrate` 且不留 `schema_migrations`/任何新表（验证 schema 1 建表同样不用 `IF NOT EXISTS`）。
   - S2b-T02：`/api/v1/status` 的 `inited` 在初始化前后为 false/true；设备 ID 长度边界 22 位与 64 位可用；`init` 空 `deviceName` 落库为「未命名设备」；初始化后 `login`、`recover` 缺 `X-KD-Device` 均为 400 `BAD_DEVICE`；字段校验补 `authKey`/`rkAuth` 33 字节、`rkSalt` 17 字节、`kdfIter=0`、`wrappedVKRk` 缺字段。
   - S2b-T04：`revoke-all` 只吊销令牌、设备保留（重新登录 200，列表仍含原设备）。
   - S2b-T05：失败的恢复写 `unlock_log(fail)`，设备 `failCount` 递增。
   - S2b-T06：改名长度按「字符」计——30 个汉字接受、31 个拒绝；解锁记录每设备裁剪到最近 100 条（T09）；离线补传 `Now+4min` 接受、`Now+10min` 拒绝。
   - S2b-T07：按 `SHA256(server_salt‖authKey)` 重算 `auth_hash`，断言设备列表响应与日志文件中均无其 Base64/十六进制形式。
4. **缺陷单**：本轮最终无未决代码缺陷；首轮 3 项失败均为测试自身问题，已修正并记录（第 5 节、缺陷单）。

## 2. 文件清单

修改（均在测试 Agent 可写范围内，未新增文件）：

| 文件 | 改动 |
|---|---|
| `test_codebuddy/go/stage2b_api_test.go` | 新增 T02 设备头边界/status、T06 汉字改名与解锁裁剪用例；补 T04 设备保留、T05 failCount、T07 auth_hash、离线 +4min；修正 RATE_LIMITED 断言与客户端超时 |
| `test_codebuddy/go/stage2b_auth_test.go` | 令牌测试环境预置设备行（修复续签用例前置缺失） |
| `test_codebuddy/go/stage2b_migrate_test.go` | 新增「空库预置同名表」迁移用例与容错查询辅助 |

未改动 `app/`、`test/test_api.sh`、`doc/tasks/` 下他人文件与任何脚本；构建产物、临时库、日志均在 `$HOME/build/keydock-test/`。

## 3. 命令与真实输出摘要

环境前缀（与 RULES 一致，工作目录 `test_codebuddy/go`）：

```
GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache \
GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
go version go1.27.0 linux/amd64
```

静态检查与编译：

```
$ gofmt -l stage2b_*.go
（无输出）
$ go vet ./...
（无输出，exit=0）
```

第 1 轮全量（日志 `$HOME/build/keydock-test/logs/run2-full.log`）：

```
--- FAIL: TestS2bT03GlobalRateLimit (4.22s)
    stage2b_api_test.go:483: RATE_LIMITED 响应缺少 Retry-After 头
--- FAIL: TestS2bT07ResponsesAndLogsRedacted (7.60s)
    stage2b_api_test.go:962: POST /api/v1/login 请求失败: Post "https://127.0.0.1:<port>/api/v1/login": context deadline exceeded (Client.Timeout exceeded while awaiting headers)
--- FAIL: TestS2bT04AuthTokenLifecycle (1.79s)
    --- FAIL: TestS2bT04AuthTokenLifecycle/续签 (0.46s)
        stage2b_auth_test.go:235: 续签后新令牌 Verify = auth: unauthorized，期望 nil
FAIL	keydock/test	137.938s
```

修正后最终全量（日志 `$HOME/build/keydock-test/logs/run2-final.log`）：

```
ok  	keydock/test	197.100s
```

阶段 2b 各用例真实耗时：

```
--- PASS: TestS2bT02InitAndValidation (1.04s)
--- PASS: TestS2bT02DeviceHeaderBoundaries (13.01s)
--- PASS: TestS2bT03LoginAndLock (1.11s)
--- PASS: TestS2bT03GlobalRateLimit (3.63s)
--- PASS: TestS2bT03RecoverSharesLimit (1.32s)
--- PASS: TestS2bT04Tokens (1.93s)
--- PASS: TestS2bT05Recover (9.65s)
--- PASS: TestS2bT06Devices (2.54s)
--- PASS: TestS2bT06DeleteCurrentDevice (1.16s)
--- PASS: TestS2bT06Unlocks (22.74s)
--- PASS: TestS2bT06UnlockTrim (12.41s)
--- PASS: TestS2bT07ResponsesAndLogsRedacted (0.92s)
--- PASS: TestS2bT07BodyTooLarge (0.76s)
--- PASS: TestS2bT03AuthLockResetAndClock (0.22s)
--- PASS: TestS2bT03AuthGlobalRateLimit (0.22s)
--- PASS: TestS2bT04AuthTokenLifecycle (1.49s)
--- PASS: TestS2bT01DirtyTableMigrationFails (0.85s)
--- PASS: TestS2bT01NormalUpgradeAndVerify (1.05s)
--- PASS: TestS2bT01SchemaMismatch (0.38s)
--- PASS: TestS2bT01FreshDBPreoccupiedTableFails (0.16s)
--- PASS: TestS2bT01VerifySchemaDirect (0.26s)
```

## 4. 统计

- 编译：测试模块 **1/1 首次通过**（`gofmt`、`go vet` 均无输出）。
- 测试：顶层用例 **87/87 通过**、子用例 **7/7 通过**，**0 失败、0 跳过**；总耗时 197.1s。
- 阶段 2b：**21 个顶层用例 + 7 个子用例全部通过**（上一轮 18 个，本轮补 3 个并扩展现有用例）。
- 缺陷：首轮 3 项失败，归属 **测试错 3 / 代码错 0 / 方案不清 0**；修正后复跑全绿。

## 5. 问题（现象 / 根因 / 处理）

1. **RATE_LIMITED 断言 Retry-After 失败**：接口第 2 节只写「`LOCKED` 另带 `retryAfter` 并设响应头 `Retry-After`」，全局限流的 429 未要求该头；原断言超出接口。根因是测试把 LOCKED 的约定套到了 RATE_LIMITED。处理：改为「若携带则必须为正整数秒」，不强制存在。
2. **续签后新令牌 Verify 报 unauthorized**：用例在未创建 `devices` 行的情况下 `Issue` 令牌，刷新后校验必然失败；探针确认设备先存在时 `Issue → Verify` 与 `Refresh → Verify` 均正常（HTTP 层 `TestS2bT04Tokens` 一直通过亦佐证）。根因是测试前置缺失。处理：`s2bTokenEnv` 预置设备行。
3. **T07 登录请求 5s 超时（偶发）**：仅在全量运行时出现一次，单独运行 3 次均通过；同时观察到本机 WSL 下个别 SQLite 写操作偶发秒级抖动（同类用例单次耗时波动到 7s+）。根因是测试客户端超时过紧（helper 固定 5s）。处理：阶段 2b 的 `s2bStartServer` 复制原 Transport 后将超时放宽到 30s，未改共享 helper 以免影响其他阶段。
4. **补测过程中的一次误断言**：初版裁剪用例断言「首条 at 恰为最新补传时间」，实际首条是 init 写入的 ok 记录（时间更晚）；改为「100 条上限 + 最新补传记录仍在 + 最旧批次已被裁掉」后通过。属测试错，已修正。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **令牌所属设备不存在时 `Verify` 的语义未定义**：接口只说「有效则返回设备 ID 并更新 LastAt」。观察：设备不存在时 `Verify` 返回 `ErrUnauthorized`，且该次失败后补建同名设备再审同一令牌仍为 `ErrUnauthorized`（首次失败似乎使会话不可再用）。正常流程（login/recover 都先有设备）不受影响，测试已按「先有设备」构造，未据此判缺陷；如需明确「失败是否应销毁会话」请确认。
2. **RATE_LIMITED 是否也应带 `Retry-After`**：当前实现不带，接口未要求，故测试不断言。若希望客户端据此退避，建议在接口文档补一句。
3. **`/init` 字段非法的错误码**：接口表只写 400，未写 code；测试仍按通用规则断言 `BAD_REQUEST`（第 1 次运行的疑问沿用）。
4. **离线补传 5 分钟边界**：测试覆盖 `Now+4min` 接受、`Now+10min` 拒绝，未打 `Now+5min` 的毫秒边界（服务器时钟不可注入，边界附近存在抖动风险）。
5. **改名长度单位**：实测 30 个汉字接受、31 个拒绝，说明实现按字符（rune）计数，与接口「1–30 字符」一致；此处仅作确认，无异议。

## 8. 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断（代码错 / 测试错 / 方案不清） |
|---|---|---|---|---|
| D2b-T-01 | `TestS2bT03GlobalRateLimit` | 第 21 次登录 429 `RATE_LIMITED` 无 `Retry-After` 头，用例失败 | 接口仅对 `LOCKED` 要求该头，`RATE_LIMITED` 未要求；用例不应强制 | 测试错（断言超出接口），已修正并通过 |
| D2b-T-02 | `TestS2bT04AuthTokenLifecycle/续签` | 刷新后新令牌 `Verify` 返回 `unauthorized` | 令牌所属设备需先存在；补建设备行后正常 | 测试错（前置缺失），已修正并通过 |
| D2b-T-03 | `TestS2bT07ResponsesAndLogsRedacted` | 全量运行时 `POST /api/v1/login` 触发 5s 客户端超时 | 同用例单独运行 3 次均通过，属超时过紧/环境抖动 | 测试错（超时设置），已放宽至 30s 并通过 |
| — | 其余全部用例 | — | — | 无未决缺陷 |

> 最终归属由 AWS Quick 判定。本轮未发现需要编码 Agent 修改的缺陷。

## 9. 报告后约束

本文件为本次测试运行的最后写入动作；`app/` 下文件最后修改时间为 20:34，早于 STATUS.md「测试第2次 已开始」的 20:40:37，测试期间未改动任何代码。
