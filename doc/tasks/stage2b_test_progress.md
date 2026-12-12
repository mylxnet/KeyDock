# 阶段 2b 测试进度（第 1 次运行）

- 时间：2026-12-12
- Agent：测试 Agent（CodeBuddy / deepseek-v4.1-flash）
- 依据：`doc/tasks/stage2b_interfaces.md`、`doc/tasks/stage2b.md`（S2b-T01～S2b-T07）、`doc/PROJECT.md` 第 3、4、5、7、14 节
- 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试；全部断言来自接口文档与 PROJECT.md
- 基线：提交 `ff0e6f3`
- 方式：只写测试、只编译，不运行用例、不等待、不轮询

## 文件清单（新增）

| 文件 | 说明 |
|---|---|
| `test_codebuddy/go/stage2b_migrate_test.go` | S2b-T01（同名错误表迁移失败、正常新库/升级、VerifySchema 与 ErrSchemaMismatch） |
| `test_codebuddy/go/stage2b_auth_test.go` | S2b-T03 注入时钟锁定/解锁/清零、全局限流；S2b-T04 令牌签发/过期/续签/吊销 |
| `test_codebuddy/go/stage2b_api_test.go` | S2b-T02～T07 的 HTTP 接口、设备/解锁记录、安全与日志脱敏 |

未修改任何既有测试文件与 `go.mod`（`modernc.org/sqlite` 已是直接依赖）。

## 用例清单

| 编号 | 用例函数 | 覆盖点 |
|---|---|---|
| S2b-T01 | `TestS2bT01DirtyTableMigrationFails` | schema 1 库预置同名错误结构 `items` → Open 失败且 `errors.Is(ErrMigrate)`；`schema_migrations` 仍为 1；8 张新表均未出现；`items` 列结构未被改动 |
| S2b-T01 | `TestS2bT01NormalUpgradeAndVerify` | 新库 `VerifySchema` 通过；schema 1 升级到 2、旧 settings 保留、8 张新表出现、`VerifySchema` 通过 |
| S2b-T01 | `TestS2bT01SchemaMismatch` | 改名 `vault.created_at` 后 Open 返回 `ErrSchemaMismatch`，信息含 `vault` 与 `created_at` |
| S2b-T01 | `TestS2bT01VerifySchemaDirect` | 结构正常时 `VerifySchema()==nil`；改名 `devices.last_ip` 后直接调用返回 `ErrSchemaMismatch` 且含表名 |
| S2b-T02 | `TestS2bT02InitAndValidation` | 未初始化 prelogin/login/recover-prelogin 均 404 `NOT_INITED`；缺/短/非法字符/65 位设备头 400 `BAD_DEVICE`；kdfSalt 15/17/缺失、iter 99999、authKey 31、rkAuth 31、rkSalt 15、wrappedVK 非 JSON/缺字段、wrappedVKRk 非 JSON 均 400；未知字段忽略后 201；重复 init 409 `ALREADY_INITED`；库中 vault 单行、server_salt 16 字节、auth_hash 非 authKey 原文且 32 字节、unlock_log(ok)、设备行；初始化后 prelogin 返回 16 字节 salt 与 iter=100000 |
| S2b-T03 | `TestS2bT03AuthLockResetAndClock` | auth 层：正确凭证通过；连续失败后第 6 次即使正确也 `ErrLocked`、`errors.As(*LockedError)`、RetryAfter≈15m；注入时钟 +15m1s 后恢复；成功后计数清零；可再次锁定 |
| S2b-T03 | `TestS2bT03AuthGlobalRateLimit` | auth 层：20 个不同 IP 各失败 1 次后，第 21 次 `ErrRateLimited`；超限后正确凭证同样被拒 |
| S2b-T03 | `TestS2bT03LoginAndLock` | HTTP：正确登录 200 且 wrappedVK 与 init 一致；错误登录 401 `AUTH_FAILED`；设备 `failCount>=1`、`loggedIn=true`；5 次错误后第 6 次正确凭证 429 `LOCKED`，带 `Retry-After` 与正数 `retryAfter` |
| S2b-T03 | `TestS2bT03GlobalRateLimit` | HTTP：同 IP 连续 20 次成功登录后第 21 次 429 `RATE_LIMITED`，带 `Retry-After` |
| S2b-T03 | `TestS2bT03RecoverSharesLimit` | HTTP：5 次错误 rkAuth 后第 6 次正确 rkAuth 的 recover 返回 429 `LOCKED`（与登录共用计数） |
| S2b-T04 | `TestS2bT04AuthTokenLifecycle` | auth 层：令牌 43 字符 Base64URL 无填充、expiresAt=+168h；库中按 SHA-256 查到会话、原文作键查不到；Verify 返回设备并更新 LastAt；169h 后 401；Refresh 后旧令牌 401、新令牌可用且 TTL 重置；Revoke 后 401；无效/格式合法但不存在统一 `ErrUnauthorized` |
| S2b-T04 | `TestS2bT04Tokens` | HTTP：无 Authorization、垃圾令牌、43 位不存在令牌均 401 `UNAUTHORIZED`；refresh 后旧令牌 401、新令牌 200；logout 204 后 401；两台设备 revoke-all 200 且 `revoked>=2`，全部 401 |
| S2b-T05 | `TestS2bT05Recover` | 成功后 vault_version+1、wrapped_vk 替换；旧主密码 401、旧令牌全部 401、新令牌 200、新主密码 200 且返回新 wrappedVK；旧 rkAuth 再次恢复 401 `AUTH_FAILED`；新 rkAuth 可再次恢复 200 |
| S2b-T06 | `TestS2bT06Devices` | init 设备 kind 非空；Edge/Firefox/Other 判定；已有设备二次登录 kind 不变；空 deviceName → `未命名设备`；全部 `loggedIn=true`；改名 0/31 字符 400 `BAD_NAME`、1/30 字符 200、不存在 404；错误登录后 `failCount=1`；logout 后 `loggedIn=false`；删除设备 204 后该设备令牌 401、列表中消失、sessions 与 unlock_log 清零、重复删除 404 |
| S2b-T06 | `TestS2bT06DeleteCurrentDevice` | 删除当前设备 204，随后当前令牌 401 |
| S2b-T06 | `TestS2bT06Unlocks` | 3 条 ok + 3 条 offline 补传；`added=3`；记录按 at 降序；offline 的 ip=`—`、result=`offline`；删除记录 204、重复删除 404、不存在设备 404；100 条接受且 `added=100`；101 条 400；晚于 Now+10min 400 |
| S2b-T07 | `TestS2bT07ResponsesAndLogsRedacted` | 设备列表响应不含 authKey/rkAuth/token 原文（base64、hex、token）；错误 init 响应不回显 authKey；日志文件含 `/login` 记录，且不含上述敏感原文与 `Bearer <token>` |
| S2b-T07 | `TestS2bT07BodyTooLarge` | 恰好 1 MB 不被 413；1 MB+1 字节 → 413 `TOO_LARGE` |

合计 18 个测试函数（另含 7 个子测试）。

## 编译与自检（真实输出）

工作目录 `test_codebuddy/go`，统一前缀：

```
GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache \
GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
```

1. `gofmt -l stage2b_*.go`：无输出。
2. `go vet ./...`：

```
（无输出）
exit=0
```

3. 编译测试二进制（不运行用例）：

```
$ go test -c -o $HOME/build/keydock-test/keydock-test-stage2b .
exit=0
-rwxr-xr-x 1 root root 18379730 Dec 12 20:28 /root/build/keydock-test/keydock-test-stage2b
```

说明：首次 `go vet` 曾因编码 Agent 正在实现的 `app/internal/auth` 缺少 `store` 方法而报依赖错误；随后一次即通过，上述为最终结果。未运行任何用例逻辑，运行与缺陷单留待第 2 次。

## 设计说明与未覆盖项

1. HTTP 用例采用**真实二进制 + 自签 HTTPS**，而非 `api.New`：`stage2b_interfaces.md` 未定义 `api.Deps` 新增的 auth/时钟注入字段，为避免猜测签名，改用端到端调用；注入时钟的锁定恢复改在 `auth.Service` 层验证，HTTP 层只断言 429 与 `Retry-After`。
2. `rk_auth_hash` 的计算方式接口只写「对比 rk_auth_hash」，未给出公式；因此未直接调用 `CheckRecovery` 构造 vault，改为经 `/init` 建立真实数据后走 HTTP 验证。
3. 离线补传只断言「明显过去的时间被接受、Now+10min 被拒绝」，未断言 `Now+5min` 这一毫秒边界。
4. 请求体只断言「恰好 1 MB 不被 413」，未断言恰好 1 MB 时业务状态码（通常为 400）。
5. 设备 kind 对 init 创建的设备只断言非空，未强制具体值。
6. 全局限流用例依赖 21 次请求落在同一自然分钟；本机执行耗时远小于 1 分钟。

## 疑问（待 AWS Quick 判定）

1. `/init` 字段非法的错误码：接口表只写 400，未写 code；测试按通用规则断言 `BAD_REQUEST`。
2. 第 5 次错误是否已「锁定」：接口同时有「5 次后锁定」与「第 6 次返回 LOCKED」两种表述；测试对第 5 次只要求 401 或 429 均可，第 6 次必须 429。
3. `Retry-After` 与 `retryAfter` 的取整方式（向上/向下）未规定，测试只要求正数且约 15 分钟。
4. 「任何响应不得出现 token 原文」与 init/login/refresh 正常返回 token 存在字面冲突；测试将这三个签发接口排除，仅检查其他响应与日志。
5. `VerifySchema` 的错误信息要求「含表名与差异」，测试只断言含表名与列名子串，未绑定具体文案。
