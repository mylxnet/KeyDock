# 阶段 2c 编码报告

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash） · 基线：提交 `987970d` · 完成时间：2026-12-12 22:00
> 依据：`doc/tasks/stage2c.md`、`doc/tasks/stage2c_interfaces.md`、`doc/PROJECT.md` 第 4/5/6.1/6.4/14 节

## 1. 做了什么（按任务编号）

- **C2c-1 sync 包**：新增 `keydock/internal/sync`。`Incoming{ID,Cipher,Rev,UpdatedAt,Deleted}`、`Status`（accepted / superseded / unchanged / rejected）与纯函数 `Decide(current *store.Item, in Incoming) (Status, historyReason string)`。严格按接口 1.2 的表格实现：无记录 → accepted；cipher/deleted/updatedAt 全同 → unchanged；updatedAt 更新 → accepted，旧版本进历史，reason 为 `edit`（来稿 rev=current.rev+1）、`conflict`（其他）或 `delete`（删除）；updatedAt 不更新 → superseded，来稿进历史 reason=`conflict`，删除来稿不写历史；删除恢复由「deleted=false 且 updatedAt 胜出」自然覆盖并清空 `deleted_at`。表驱动测试覆盖表中每一行及删除恢复、删除来稿不写历史，共 12 个子用例。
- **C2c-2 GET `/sync`**：`since` 缺省 0；非整数 / 负数 → 400 `BAD_REQUEST`。items/groups/neverSave 三类均返回 `server_at > since`（含已删除），按 server_at 升序；三类合并后单次最多 5000 条，超出返回 `"more":true`，cursor 为本页最大 server_at；无变化 cursor=since；`serverTime` 为服务端当前毫秒。
- **C2c-3 POST `/sync/push`**：
  - 请求体单独放宽到 20 MB（其余接口仍 1 MB），单类最多 1000 条。
  - 逐条校验：id 8–64 位 `[A-Za-z0-9_-]`、密文为合法 JSON（v=1、iv 12 字节、ct 非空）且 ≤64 KB、`updatedAt` 不晚于 Now+5min；删除时密文可为空。校验失败仅该条 `rejected`（code `BAD_ID` / `BAD_CIPHER` / `CLOCK_SKEW`），不影响其他条。
  - 全部写入在 `Store.Update` 的**单个事务**中完成：items 按 `Decide` 处理并裁剪历史，groups 按 updatedAt 胜出/忽略，neverSave 直接覆盖；任一条数据库错误整体回滚并返回 500 `INTERNAL`。响应含 `cursor` 与逐条 `{kind,id,status,serverAt,current?,code?}`。
- **C2c-4 历史接口**：`GET /api/v1/items/{id}/history`（不存在 404，replacedAt 降序）；`POST /api/v1/items/{id}/restore` 校验 historyId 属于该条目（否则 404）与 `rev == current.rev+1`（否则 409 `CONFLICT`），当前版本写入历史 reason=`restore`，新密文写入当前版本并返回 `{serverAt}`；所有写入路径继续执行 10 条历史裁剪。
- **C2c-5 rekey**：
  - `POST /rekey/begin`：用 authKey 走 2b 的 `CheckLogin`（401/429 语义一致）；在 `<KD_ROOT>/backup/` 下 `VACUUM INTO` 生成 `keydock-pre_change-YYYYMMDD-HHMMSS.db`（重名追加 `-1`、`-2`），写 `backups` 表 kind=`pre_change`；返回 22 位 rekeyId、Now+10min、备份名、vaultVersion 与全部 items/history/groups/neverSave（含已删除）。内存中只保留一个未过期 rekeyId，再次 begin 使旧的作废。
  - `POST /rekey/commit`：rekeyId 不存在/过期 409 `REKEY_EXPIRED`，vaultVersion 不符 409 `CONFLICT`；四类 id 集合与 begin 完全一致（重复计入多余），否则 400 `REKEY_INCOMPLETE`（message 含缺失/多余数量）。单事务完成：替换 vault 全部字段（server_salt 重新随机、vault_version+1）、逐条替换密文（items 保留 rev/updatedAt/deleted，server_at 用 NextServerAt 刷新）、删除全部 sessions、为当前设备签发新令牌，并记录备份；任何错误整体回滚。
  - begin 到 commit/过期之间 `POST /sync/push` 返回 423 `REKEY_IN_PROGRESS`，`GET /sync` 不受影响；restore 同时被阻断以避免 rekey 期间改动数据。
- **C2c-6 端到端脚本**：新增 `test/test_sync.sh`（`set -eo pipefail`）。bash 负责临时证书、临时 `KD_ROOT`、构建与启停服务；内嵌 Node 调用真实 `crypto.js` 完成：A/B 登录 → A 推送 3 条 → B 同步并逐条解密 → A/B 离线修改同一条（A 的 updatedAt 更新，B 先 push、A 后 push）→ 两端同步都是 A 版本且 B 版本在历史 → 连续修改 12 次历史只剩 10 → rekey begin/commit（生成新 VK、新主密码、新恢复密钥并重新加密全部条目与历史）→ 旧令牌 401、旧主密码 401、新主密码登录并解开全部条目与历史；最后用 `sqlite3` 校验 pre_change 备份可打开、包含 3 条 items、主库 vault_version=2、sessions 仅剩新令牌。
- **C2c-7 整体校验**：清缓存后 build / vet / gofmt / `go test -race -count=1 ./...` 全通过；`scripts/build.sh` 默认镜像标签改为 `keydock:dev-stage2c` 并构建成功；`test/test_api.sh` 与 `test/test_sync.sh` 均退出码 0。
- **C2c-8 报告**：逐模块写 `doc/tasks/stage2c_progress.md`，最后写本报告。

## 2. 文件清单

新增：

| 文件 | 说明 |
|---|---|
| `app/internal/sync/sync.go` | 冲突判定纯函数 `Decide` 与 `Incoming`/`Status` |
| `app/internal/sync/sync_test.go` | 12 个表驱动子用例 |
| `app/internal/store/tx.go` | `Store.Update`/`Tx` 事务句柄、groups/never_save、VACUUM INTO 备份、rekey 单事务 |
| `app/internal/store/tx_test.go` | 备份可打开、rekey 事务替换与令牌吊销测试 |
| `app/internal/api/sync_api.go` | GET /sync、POST /sync/push、历史/restore、rekey begin/commit |
| `app/internal/api/sync_api_test.go` | 同步、冲突、历史裁剪、push 校验、rekey 全流程测试 |
| `test/test_sync.sh` | 阶段 2c 端到端脚本 |
| `doc/tasks/stage2c_progress.md` | 逐模块进度 |
| `doc/tasks/stage2c_report.md` | 本报告 |

修改：

| 文件 | 说明 |
|---|---|
| `app/internal/store/items.go` | `PutItemWithHistory` 改为复用 `Store.Update`，抽出事务内实现；不改变既有签名与语义 |
| `app/internal/api/api.go` | `Deps` 增加 `Root`；handler 增加 rekey 内存状态与互斥锁 |
| `app/internal/api/api_v1.go` | 注册阶段 2c 路由；`decodeJSON` 抽出可指定上限的 `decodeJSONLimit` |
| `app/internal/auth/auth.go` | 新增 `Service.Rekey`（单事务替换 + 签发新令牌） |
| `app/cmd/keydock/main.go` | 注入 `Root: cfg.Root` 供 pre_change 备份使用 |
| `scripts/build.sh` | 默认镜像标签改为 `keydock:dev-stage2c` |

未触碰 `doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/` 下他人文件、`test_codebuddy/`。

## 3. 命令与真实输出摘要

环境前缀：`GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`，工作目录 `/mnt/e/app/password/app`。日志：`$HOME/build/keydock/logs/stage2c-check-final.log`、`build-stage2c-final.log`、`test_api-stage2c-final.log`、`test_sync-stage2c-final.log`。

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
ok  	keydock/internal/api	22.392s
ok  	keydock/internal/auth	9.910s
ok  	keydock/internal/config	1.019s
ok  	keydock/internal/logx	1.040s
ok  	keydock/internal/store	89.398s
ok  	keydock/internal/sync	1.020s
ok  	keydock/internal/tlsreload	1.075s
ok  	keydock/internal/userscript	1.034s
?   	keydock/web	[no test files]
real	1m53.489s
EXIT=0
```

`scripts/build.sh`：

```
==> 生成油猴脚本打包副本
==> go test ./...
ok  	keydock/internal/api	21.617s
ok  	keydock/internal/auth	8.572s
ok  	keydock/internal/config	0.006s
ok  	keydock/internal/logx	0.014s
ok  	keydock/internal/store	91.162s
ok  	keydock/internal/sync	0.007s
ok  	keydock/internal/tlsreload	0.027s
ok  	keydock/internal/userscript	0.013s
==> go build (linux/amd64, CGO_ENABLED=0)
==> docker build --platform linux/amd64 -t keydock:dev-stage2c .
==> 完成：/root/build/keydock/out/keydock，镜像 keydock:dev-stage2c
keydock:dev-stage2c 14.4MB
EXIT=0
```

`test/test_api.sh`（阶段 2b 回归）：

```
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all
EXIT=0
```

`test/test_sync.sh`：

```
  ✓ 设备 A、B 登录
  ✓ A 推送 3 条
  ✓ B 同步 3 条并全部解密成功
  ✓ A、B 离线冲突：A 版本胜出，B 版本进入历史
  ✓ 连续修改 12 次，历史只剩 10 条
  ✓ rekey begin：pre_change 备份 keydock-pre_change-20261212-213959.db
  ✓ rekey commit 成功，vaultVersion=2
  ✓ 旧令牌 / 旧主密码失效，新主密码可登录
  ✓ 新主密码解开全部条目与历史
  ✓ 全流程通过
  ✓ pre_change 备份存在且可被 SQLite 打开（items=3）
  ✓ 主库 vault_version=2，sessions=2（仅 commit 新令牌与随后新主密码登录的令牌）
==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据
EXIT=0
```

测试方阶段 2c 黑盒用例（编码完成后试跑，真实二进制 + HTTPS）：

```
=== RUN   TestS2cT04HistoryTrimAndRestore
--- PASS: TestS2cT04HistoryTrimAndRestore (2.30s)
--- PASS: TestS2cT04HistoryOwnership (1.69s)
--- PASS: TestS2cT03PushValidation (1.59s)
--- PASS: TestS2cT03PushClassLimits (1.18s)
--- PASS: TestS2cT03PushBodyLimits (1.04s)
--- PASS: TestS2cT05RekeyFlow (2.53s)
--- PASS: TestS2cT01ConflictTable (2.13s)
--- PASS: TestS2cT01GroupsAndNeverSave (0.92s)
--- PASS: TestS2cT02SyncBasics (1.20s)
--- PASS: TestS2cT02SyncPagination (1.86s)
--- SKIP: TestS2cT06TransactionRollback (0.00s)
ok  	keydock/test	15.931s
```

## 4. 统计

- 生产模块首次编译：**2 / 3** 一次通过（store、sync）；api 首轮因 `api_v1.go` 新抽出的 `decodeJSONLimit` 漏 `fmt` 导入失败，补齐后通过。此后每模块均执行 `go build ./...` + `go vet ./...`。
- Go 测试函数：**83 / 83 通过**（api 19、store 29、auth 9、config 8、logx 9、tlsreload 5、userscript 3、sync 1）。本阶段新增 6 个测试函数，其中 `TestDecide` 含 12 个表驱动子用例。
- `go test -race -count=1 ./...`：全部包 ok，无 FAIL。
- 端到端：`test/test_api.sh`、`test/test_sync.sh` 均退出码 0。
- 测试方 stage2c 黑盒用例：10 个通过，1 个按任务约定 skip（T06 无法注入数据库错误）。
- 镜像：`keydock:dev-stage2c` **14.4 MB**。

## 5. 问题

1. **新插入条目与空 reason**：初版将「old 为 nil 时 reason 可为空」写入 store，导致既有 `TestItemValidation` 失败。根因是 store 契约要求 reason 始终合法。处理：恢复始终校验 reason，push 在 `current == nil` 时传占位 `edit`（不写历史）。
2. **superseded 来稿的历史顺序**：初版 `AddHistory` 的 `replacedAt` 用 `Now()`，同一毫秒内连续推送时可能小于此前 `NextServerAt` 生成的值，导致历史排序把旧条目排到最前（测试方 S2c-T01 发现）。处理：superseded 写入前先取事务内 `NextServerAt` 作为 `replacedAt`，保证严格递增；复跑测试方用例通过。
3. **pre_change 备份内不含自身 backups 记录**：端到端脚本最初在备份文件里查 `backups` 表，实际 `VACUUM INTO` 发生在写记录之前。这是脚本断言位置错误，处理为改查主库 `backups` 表；实现本身符合「先快照后登记」。
4. **T06 事务回滚无法黑盒构造**：按任务说明未新增故障注入点；push 与 rekey commit 都通过 `Store.Update` / `Begin` 单事务实现，任一步返回错误即整体 Rollback，已在 `store/tx_test.go` 覆盖正常替换路径。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **push 逐条 rejected 的 code**：接口只明确 `CLOCK_SKEW`，其余校验未规定 code。当前使用 `BAD_ID`、`BAD_CIPHER`；如需统一为 `BAD_REQUEST` 请确认。
2. **groups / neverSave 的冲突规则**：接口只写「直接按规则覆盖或忽略」。当前 groups 按 `updatedAt` 新者胜、相同则 unchanged；neverSave 无时间字段，按内容直接覆盖（相同则 unchanged）。如需其他语义请确认。
3. **rekey commit 的空密文**：commit 输入只有 `{id,cipher}`，没有 deleted 标志，已删除条目的密文合法为空。当前 rekey commit 允许 items/groups/neverSave 的密文为空串（历史仍要求合法密文），以便完整覆盖已删除条目。
4. **restore 已删除条目**：接口未说明恢复历史版本时是否解除软删除。当前 restore 写入的新版本 `deleted=false, deletedAt=0`（视为把该条目恢复出来）；若应保留删除状态请确认。
5. **新增内部接口**：为完成单事务 push / rekey 与备份，新增 `store.Update`/`Tx` 系列、`Store.Group`/`NeverSave`、`Store.BackupTo`、`Store.RekeyCommit`、`auth.Service.Rekey` 与 `api.Deps.Root`。均为新增，未改动 `stage2c_interfaces.md` 或既有阶段签名。

## 8. 报告后约束

本报告为阶段 2c 最后一个写入动作；写完本文件后未再修改任何文件。
