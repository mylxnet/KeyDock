# 阶段 2b 编码报告

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash） · 基线：提交 `ff0e6f3` · 完成时间：2026-12-12 20:39
> 依据：`doc/tasks/stage2b.md`、`doc/tasks/stage2b_interfaces.md`、`doc/PROJECT.md` 第 3/5/7 节

## 1. 做了什么（按任务编号）

- **C2b-1 修复迁移缺陷 D-2a-AQ1**：schema 1/2 的建表、建索引语句去掉 `IF NOT EXISTS`（仅 `schema_migrations` 保留幂等创建）；任一语句失败即整个迁移事务回滚，返回包装 `ErrMigrate` 的错误。新增 `Store.VerifySchema()`：用 `PRAGMA table_info` 逐表核对列名集合，缺表/多列/少列返回包装 `ErrSchemaMismatch` 的错误（含表名与差异），`Open` 迁移后自动调用。`main` 遇到这两类错误时退出码 1，stderr 含「数据库结构异常，请从备份恢复」。新增 3 个单元测试：预置同名错误结构表 → Open 失败且迁移创建的表全部回滚、预置表保持原结构；多列 → `ErrSchemaMismatch`；缺表 → `ErrSchemaMismatch`。
- **C2b-2 auth 包**：新增 `internal/auth`。令牌 32 字节随机、返回 Base64URL（无填充）、库中存 SHA-256；`Issue/Verify/Refresh/Revoke`，`Verify` 更新设备 `LastAt/LastIP`，`Refresh` 立即作废旧令牌。`CheckLogin/CheckRecovery` 在比较密码之前先判断 IP 锁定与全局每分钟限流（滑动窗口，成功与失败都计数），凭证用 SHA-256(server_salt‖secret) 常数时间比较；失败计数成功后清零；第 `FailLimit` 次失败设置锁，之后即使凭证正确也返回 `*LockedError`；`errors.Is(err, ErrLocked)` 同样成立。补充 `Init/Recover` 事务辅助。配套 store 新增 `InitVault`、`RecoverVault`、`DeviceHasActiveSession`、`CountUnlocks`。9 个单元测试覆盖令牌过期、续签旧令牌作废、第 6 次失败锁定、15 分钟解锁、成功清零、全局第 21 次 `RATE_LIMITED`、锁定期间正确凭证仍锁定、登录与恢复共用计数、令牌唯一且只存哈希、随机源失败。
- **C2b-3 init / prelogin / login**：`POST /init` 校验 kdfSalt/rkSalt 16 字节、kdfIter ≥ 100000、authKey/rkAuth 32 字节、wrappedVK/wrappedVKRk 为合法密文 JSON，生成 16 字节 server_salt，单事务写 vault/设备/unlock_log(ok) 并签发令牌，重复初始化 409；`GET /prelogin` 返回 kdfSalt/kdfIter，未初始化 404；`POST /login` 成功返回 `{token,expiresAt,wrappedVK}` 并 TouchDevice + unlock_log(ok)，失败 401 且写 unlock_log(fail)，锁定/全局限流 429，未初始化 404。
- **C2b-4 recover**：`GET /recover/prelogin` 返回 rkSalt/kdfIter；`POST /recover` 校验旧 rkAuth 后，在**单个事务**内替换 vault 主密码与恢复密钥字段、`vault_version+1`、吊销全部令牌、写设备与 unlock_log(ok)、为本设备签发新令牌；失败凭证写 unlock_log(fail) 并 401。
- **C2b-5 token / logout / revoke-all**：`POST /token/refresh` 续签并立即作废旧令牌；`POST /logout` 204；`POST /sessions/revoke-all` 返回 `{revoked:n}`（包含当前令牌）。
- **C2b-6 devices / unlocks**：`GET /devices` 返回 `id,name,kind,firstAt,lastAt,lastIp,loggedIn,failCount`；`PATCH /devices/{id}`（1–30 字符，否则 400 `BAD_NAME`）；`DELETE /devices/{id}` 204 并连带记录与令牌（可删当前设备，之后当前令牌 401）；`GET /devices/{id}/unlocks` 按 at 降序；`DELETE /unlocks/{id}` 204/404；`POST /unlocks/offline` ≤100 条、at 不晚于 Now+5min，以当前设备、ip=`—`、result=offline 写入并返回 `{added:n}`。设备 `kind` 按 UA 判断 `Edg/→Edge`、`Firefox/→Firefox`、`Chrome/→Chrome`、否则 `Other`，仅新设备写入；`deviceName` 为空默认「未命名设备」。
- **C2b-7 安全检查**：所有 `/api/` 请求经统一入口；Bearer 认证失败与设备/令牌不存在均为同样的 401；登录/恢复/初始化强制校验 `X-KD-Device`（22–64 位 `[A-Za-z0-9_-]`），鉴权接口在携带该头时同样校验格式并与令牌设备一致；JSON 请求体 1 MB 上限（413 `TOO_LARGE`）；`LOCKED` 设 `Retry-After` 响应头并带 `retryAfter`（秒）；访问日志只含方法/路径/状态/耗时/IP/设备前 4 位，不含请求体、Authorization 或任何凭证，日志器输出前仍经 `logx.Redact`。测试断言超限 413、错误响应不回显 authKey、日志文件无令牌/authKey 原文、`auth_hash` 不是 authKey 原文且包含 server_salt。
- **C2b-8 端到端冒烟脚本**：新增 `test/test_api.sh`（`set -eo pipefail`）。在 `$HOME/build/keydock/tmp` 下创建临时证书与临时 `KD_ROOT`，Node 调用 `app/web/shared/crypto.js` 以 `iter=100000` 生成真实 authKey/wrappedVK/恢复密钥及新凭证（请求体由 `JSON.stringify` 生成，避免嵌套引号问题），curl 依次完成 init → prelogin → login → devices → 5 次错误密码 → 第 6 次 429 LOCKED（校验 Retry-After）→ refresh（旧令牌 401）→ recover（旧令牌 401、旧主密码 401、新主密码 200）→ revoke-all（当前与其他令牌均 401），并检查日志无敏感原文。全程无需人工输入，`trap` 结束停服务并删临时目录。
- **C2b-9 整体校验**：清 Go 缓存后 build / vet / gofmt / `go test -race -count=1 ./...` 全部通过；`scripts/build.sh` 镜像默认标签改为 `keydock:dev-stage2b` 并构建成功；实跑 `test/test_api.sh` 退出码 0；另用预置错误结构表实测二进制拒绝启动并回滚。
- **C2b-10 报告**：逐模块写 `doc/tasks/stage2b_progress.md`，最后写本报告。

## 2. 文件清单

新增：

| 文件 | 说明 |
|---|---|
| `app/internal/auth/auth.go` | 认证服务：令牌、登录/恢复校验、IP 锁定、全局限流、init/recover 事务辅助 |
| `app/internal/auth/auth_test.go` | 注入时钟与 Rand 的 9 个单元测试 |
| `app/internal/store/auth_tx.go` | `InitVault`/`RecoverVault`/`DeviceHasActiveSession`/`CountUnlocks` |
| `app/internal/api/api_v1.go` | 阶段 2b 全部 `/api/v1` 路由、校验、设备与解锁接口 |
| `app/internal/api/api_v1_test.go` | 7 个接口测试（init/login/限流/令牌/设备/recover/安全） |
| `test/test_api.sh` | 端到端冒烟脚本 |
| `doc/tasks/stage2b_progress.md` | 逐模块进度 |
| `doc/tasks/stage2b_report.md` | 本报告 |

修改：

| 文件 | 说明 |
|---|---|
| `app/internal/store/store.go` | 迁移去掉 `IF NOT EXISTS`、`ErrMigrate`/`ErrSchemaMismatch`、`VerifySchema` |
| `app/internal/store/store_test.go` | 3 个迁移/结构校验测试 |
| `app/internal/api/api.go` | `Deps` 增加可选 `Auth`/`Logger`（Auth 为空时自动创建）；`/api/` 路由走统一入口 |
| `app/cmd/keydock/main.go` | 注入认证服务与日志器；迁移/结构错误时提示从备份恢复 |
| `scripts/build.sh` | 默认镜像标签改为 `keydock:dev-stage2b` |

未触碰 `doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/` 下他人文件；`test_codebuddy/` 为测试 Agent 产物，未改动。

## 3. 命令与真实输出摘要

环境前缀：`GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`，工作目录 `/mnt/e/app/password/app`。

```
$ go clean -cache -testcache
$ go build ./...
（无输出）
$ go vet ./...
（无输出）
$ gofmt -l .
（无输出）

$ go test -race -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	22.255s
ok  	keydock/internal/auth	12.999s
ok  	keydock/internal/config	1.019s
ok  	keydock/internal/logx	1.029s
ok  	keydock/internal/store	109.730s
ok  	keydock/internal/tlsreload	1.156s
ok  	keydock/internal/userscript	1.019s
?   	keydock/web	[no test files]
real	2m11.632s
```

`scripts/build.sh`（日志 `$HOME/build/keydock/logs/build-stage2b.log`）：

```
==> 生成油猴脚本打包副本
==> go test ./...
ok  	keydock/internal/api	27.090s
ok  	keydock/internal/auth	20.793s
ok  	keydock/internal/config	0.004s
ok  	keydock/internal/logx	0.025s
ok  	keydock/internal/store	103.016s
ok  	keydock/internal/tlsreload	0.024s
ok  	keydock/internal/userscript	0.006s
==> go build (linux/amd64, CGO_ENABLED=0)
==> docker build --platform linux/amd64 -t keydock:dev-stage2b .
==> 完成：/root/build/keydock/out/keydock，镜像 keydock:dev-stage2b
```

```
$ docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep keydock
keydock:dev-stage2b 14.2MB
keydock:dev-stage2a 13.9MB
```

`test/test_api.sh` 实跑（日志 `$HOME/build/keydock/logs/test_api-stage2b.log`）：

```
==> 准备临时证书与随机设备 ID
==> 用 Node 调用 crypto.js 生成真实凭证（iter=100000）
==> 构建二进制
==> 启动临时 HTTPS 服务（端口 18445，KD_ROOT=/root/build/keydock/tmp/stage2b.GvWzMt/root）
==> 1. init（201）
==> 2. prelogin（200，salt 一致）
==> 3. login（200，返回 wrappedVK）
==> 4. devices（200，含当前设备）
==> 5. 连续 5 次错误密码（401），第 6 次正确密码也应 429 LOCKED
==> 6. 重启服务清空内存锁定（数据库与令牌保留）
==> 7. token/refresh（200，旧令牌立即失效）
==> 8. recover（200，单事务替换凭证并吊销全部令牌）
==> 9. 旧主密码失效（401），新主密码可登录（200）
==> 10. sessions/revoke-all（200，含当前令牌）
==> 11. 日志中不得出现 authKey 或令牌原文
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all
EXIT=0
```

D-2a-AQ1 手工复现（预置 `devices(x INT)` 的库，直接用构建出的二进制启动）：

```
EXIT=1
--- stderr ---
密钥坞启动失败: store: migration failed: 执行 v2 迁移失败: SQL logic error: table devices already exists (1)；数据库结构异常，请从备份恢复
--- schema check ---
tables= ['devices']
devices cols= ['x']
```

## 4. 统计

- 首次编译通过模块数：**4 / 4**（store、auth、api、main；每个模块完成后立即 `go build ./...` + `go vet ./...`，均首次通过）。自测期间修正过 1 个测试辅助代码（`seqReader` 每 256 字节回绕导致令牌重复）和 1 个脚本请求体拼接问题，均非生产代码编译错误。
- Go 测试函数：**77 / 77 通过**（store 27、api 16、auth 9、config 8、logx 9、tlsreload 5、userscript 3）；本阶段新增 **19** 个（store 3、auth 9、api 7）。
- `go test -race -count=1 ./...`：全部包 ok，无 FAIL/SKIP。
- 端到端冒烟：`test/test_api.sh` 退出码 0。
- 镜像：`keydock:dev-stage2b` **14.2 MB**（< 25 MB）。

## 5. 问题

1. **auth 测试令牌重复（自测阶段）**：`TestIssueTokensUnique` 初期失败，根因是测试用 `seqReader` 只按单字节递增、每 256 字节回绕，20 个令牌出现重复；改为每 8 字节递增计数后通过。实现本身使用注入的 `io.Reader` 生成 32 字节随机，无问题。
2. **冒烟脚本 400（自测阶段）**：首版用 `printf` 手工拼接 init 请求体，`wrappedVK`/`wrappedVKRk` 本身是 JSON 字符串，嵌入外层 JSON 时引号未转义，服务端按非法 JSON 返回 400。改为在 Node 生成凭证时用 `JSON.stringify` 一并输出各请求体，脚本不再手工拼 JSON；复跑全流程通过。
3. **限流与恢复共用导致 e2e 顺序冲突**：接口规定 `CheckRecovery` 与登录共用失败计数/锁定，而任务要求脚本顺序为「5 次错误密码 → LOCKED → refresh → recover」。按接口实现后，同一 IP 在锁定期间调用 recover 必然 429。处理：脚本在确认 LOCKED 后重启一次服务，利用接口明确的「限流与锁定为内存状态，重启清零」继续后续流程；数据库与令牌保留，已在脚本头部注释说明。未修改限流语义。
4. **`VerifySchema` 对 `schema_migrations` 的兼容**：阶段 2a 已允许旧库只有 `version` 列，因此该表不做「列集合完全一致」的强制，只要求含 `version`、除可选 `applied_at` 外无其他列；其余 10 张业务表严格逐列核对。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **`retryAfter` 的位置**：接口只写「`LOCKED` 另带 `"retryAfter":<秒>`」，未说明在 `error` 对象内还是顶层。当前响应同时包含 `error.retryAfter` 与顶层 `retryAfter`，并设置 `Retry-After` 响应头；如只允许其一请确认。
2. **「响应中不得出现 token 原文」与登录/续签响应**：接口第 3 节要求任何响应不得出现 token 原文，但第 2 节又规定 login/refresh/recover 成功响应必须返回 `token`。当前仅在签发令牌的成功响应中返回原文，其余响应与日志均不出现；测试若对整个响应集合做 grep 会与接口本身冲突，请确认预期。
3. **鉴权接口的 `X-KD-Device`**：接口明确「登录、恢复、初始化必须带」，PROJECT.md 第 5 节又说「所有请求带」。当前鉴权接口在未携带时按令牌设备继续，携带时校验格式且必须与令牌设备一致（不合法 400、不一致 401）。若要求鉴权接口缺失该头也返回 400，请确认。
4. **recover 的 server_salt 与 kdfIter**：recover 请求体没有 kdfIter，当前保留旧迭代次数；server_salt 重新随机生成 16 字节，使新 authKey/rkAuth 使用新盐。接口未规定盐是否轮换，如需保留原 server_salt 请确认。
5. **新增的内部辅助方法**：为完成单事务 init/recover 与设备状态查询，新增 `auth.Service.Init/Recover/HashCredential` 与 `store.InitVault/RecoverVault/DeviceHasActiveSession/CountUnlocks`。这些是新增方法，未改动 `stage2b_interfaces.md` 中任何既有签名，特此说明。

## 8. 报告后约束

本报告为阶段 2b 最后一个写入动作；写完本文件后未再修改任何文件。
