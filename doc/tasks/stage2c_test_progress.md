# 阶段 2c 测试进度（第 1 次运行）

- 时间：2026-12-12
- Agent：测试 Agent（CodeBuddy / deepseek-v4.1-flash）
- 依据：`doc/tasks/stage2c_interfaces.md`、`doc/tasks/stage2c.md`（S2c-T01～S2c-T06）、`doc/PROJECT.md` 第 4、5、6.1、6.4、14 节
- 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试；全部断言来自接口文档与 PROJECT.md
- 方式：只写测试、尝试编译；不运行用例、不等待、不轮询

## 文件清单（新增）

| 文件 | 说明 |
|---|---|
| `test_codebuddy/go/stage2c_helpers_test.go` | 2c 公共装配：会话头、push/sync/history 调用、密文构造、响应结构 |
| `test_codebuddy/go/stage2c_sync_test.go` | S2c-T01 冲突表逐行 + groups/neverSave；S2c-T02 sync 增量/游标/分页 |
| `test_codebuddy/go/stage2c_push_test.go` | S2c-T03 push 逐条校验、每类 1001 条 400、20 MB 上限 |
| `test_codebuddy/go/stage2c_history_test.go` | S2c-T04 历史裁剪 10、restore rev 校验、historyId 归属与 reason=restore |
| `test_codebuddy/go/stage2c_rekey_test.go` | S2c-T05 rekey 全流程与 423；S2c-T06 事务回滚（跳过，说明见下） |

未修改既有测试文件与 `go.mod`；全部经真实二进制 + 自签 HTTPS 调用，不导入 `keydock/internal/sync`。

## 用例清单

| 编号 | 用例函数 | 覆盖点 |
|---|---|---|
| S2c-T01 | `TestS2cT01ConflictTable` | 接口 1.2 表逐行：①新 id 插入 accepted 无历史；②updatedAt 胜出且 rev=current.rev+1 → 旧版本历史 reason=edit；③updatedAt 胜出但 rev 非 +1 → reason=conflict；④较旧来稿 superseded、返回 current、来稿进历史 reason=conflict；⑤cipher/deleted/updatedAt 全同 → unchanged（rev 不同不影响）；⑥删除胜出 accepted、deleted_at>0、历史 reason=delete；⑦较旧删除来稿 superseded 且不写历史；⑧从删除恢复胜出 → deleted=false、deletedAt=0、旧版本历史 reason=edit |
| S2c-T01 | `TestS2cT01GroupsAndNeverSave` | groups/neverSave 插入 accepted，sync 回传 id/cipher/sort |
| S2c-T02 | `TestS2cT02SyncBasics` | since 缺省=0、空库 cursor=0、serverTime>0；since=abc/-1/1.5 → 400 BAD_REQUEST；3 条按 serverAt 升序、cursor=最大 serverAt；无变化 cursor=since；增量只返回 server_at>since 且含已删除 |
| S2c-T02 | `TestS2cT02SyncPagination` | 6 批推送共 5001 条；首次 5000 条且 more=true、cursor=本页最大 serverAt；续拉 1 条且 more=false |
| S2c-T03 | `TestS2cT03PushValidation` | id 8/64 接受、7/65 rejected；cipher 非 JSON、iv 0/11/13 字节、缺 ct → rejected；cipher 65535 字节接受、65539 拒绝；deleted=true 空 cipher 接受并入库；updatedAt=Now+10min rejected 且 code=CLOCK_SKEW，Now+4min 接受；同请求坏条 rejected 不影响好条 accepted |
| S2c-T03 | `TestS2cT03PushClassLimits` | items/groups/neverSave 各 1001 条 → 400；恰好 1000 条 items → 200 且 1000 条结果 |
| S2c-T03 | `TestS2cT03PushBodyLimits` | 约 1.2 MB 的 push 不被 1 MB 普通上限拒绝（200）；20 MB+1 → 413 TOO_LARGE |
| S2c-T04 | `TestS2cT04HistoryTrimAndRestore` | 连续修改 12 次后历史 10 条（rev 12..3、replacedAt 降序、reason=edit）；restore rev=current+2 → 409 CONFLICT 且不改数据；rev=14 → 200 {serverAt}，当前版本入历史 reason=restore（rev=13）、新密文 rev=14 生效、历史仍 10 条 |
| S2c-T04 | `TestS2cT04HistoryOwnership` | 跨条目 historyId → 404；不存在 item 的 history → 404；不存在 historyId → 404；失败后条目 A 不变 |
| S2c-T05 | `TestS2cT05RekeyFlow` | 错误 authKey → 401 AUTH_FAILED；begin 200：rekeyId 22 位、expiresAt≈Now+10min、vaultVersion=当前、items（含已删除）/history/groups/neverSave 齐备；pre_change 文件存在且可 SQLite 打开、backups 有 pre_change 记录；二次 begin 换新 rekeyId、旧 id commit → 409 REKEY_EXPIRED；begin 期间 push 423、GET /sync 200；vaultVersion 不符 → 409 CONFLICT；缺 1 条/多 1 条 → 400 REKEY_INCOMPLETE；成功后 token 返回、vault_version+1、sessions 仅 1 条且属当前设备、旧 A/B 令牌 401、新令牌 200、旧主密码 401、新主密码 200；commit 前 cursor 能拉到全部 items（server_at 刷新）且 deleted 保留；历史可读；复用 rekeyId → 409 REKEY_EXPIRED |
| S2c-T06 | `TestS2cT06TransactionRollback` | `t.Skip`：黑盒无故障注入点，未覆盖（说明见下） |

合计 11 个测试函数（1 个按说明跳过），其中 S2c-T01 通过 push + history 黑盒覆盖冲突表 8 行。

## 编译与自检（真实输出）

工作目录 `test_codebuddy/go`，统一前缀：

```
GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache \
GOMODCACHE=$HOME/build/keydock/gopath/pkg/mod GOFLAGS= \
GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
```

1. `gofmt -w stage2c_*_test.go && gofmt -l stage2c_*_test.go`：

```
（无输出，exit=0）
```

2. `go vet ./...`（共三次，间隔未等待；第三次在修正测试文件后）：

```
第一次/第二次：
# keydock/internal/store
../../app/internal/store/items.go:76:11: s.Update undefined (type *Store has no field or method Update)
../../app/internal/store/items.go:76:27: undefined: Tx
../../app/internal/store/items.go:85:10: undefined: Tx
vet-exit=1

第三次：
# keydock/internal/api
../../app/internal/api/api.go:56:11: undefined: rekeyState
vet-exit=1
```

说明：失败点均在编码 Agent 正在改写的 `app/` 内（先 `store` 缺 `Update`/`Tx`，后 `api` 缺 `rekeyState`），属被测代码尚未完成，不是本测试文件错误；依赖链导致测试包无法链接，本轮未能生成测试二进制。实现推进后错误位置变化，未见测试文件报错。

3. 为在 `app` 未编译通过时仍能验证本阶段测试代码，另建一次性目录 `$HOME/build/keydock-test/typecheck2c`（不进入项目目录），只放入 2c 测试、阶段 2b HTTP 辅助与标准库版启动辅助（不 import `keydock/*`），执行 `go vet .`：

```
（无输出）
typecheck-exit=0
```

该检查发现并修正了 1 处类型错误（`s2bLogin` 需要 `*s2bServer`，不能直接传嵌入 `*s2bServer` 的 `*s2cServer`）。全量测试二进制仍需等 `app` 编译通过后由第 2 次运行生成。

## 设计说明与未覆盖项

1. **S2c-T01 未直接调用** `sync.Decide`：接口只给出 `Decide(current *store.Item, in Incoming) (Status, historyReason string)`，未定义 `Incoming` 字段名与 `Status` 常量名；为避免猜测签名，改由 `POST /sync/push` 的 accepted/superseded/unchanged 与 `GET /history` 的 reason 逐行覆盖同一张表。
2. **rejected 的 code**：接口只规定 `CLOCK_SKEW`；id/cipher/iv 长度等校验类只断言 `status=rejected` 且 `code` 非空，不绑定具体值。
3. **64 KB 边界**：按整个 `cipher` 字符串字节数理解；构造 65535（接受）与 65539（拒绝），未精确构造 65536。
4. **20 MB 边界**：只测 20 MB+1 → 413；未构造恰好 20 MB 的合法请求。
5. **分页组合**：5000 条为三类合计，用例只构造 items 5001 条覆盖分页；groups/neverSave 未参与合计边界。
6. **rekey 过期 409 未覆盖**：需等待 Now+10min，按「不等待」约定跳过。
7. **S2c-T06 未覆盖**：接口未约定时钟/存储故障注入点，黑盒无法在 push 中途制造数据库错误；`TestS2cT06TransactionRollback` 以 `t.Skip` 标注，待第 2 次确认是否可由编码方提供注入开关。
8. **rekey 后解密**：测试使用占位密文，无法验证明文；「新主密码能解开全部条目与历史」由端到端脚本 `test/test_sync.sh` 覆盖，测试方只核对 id 集合、cipher 替换、令牌与登录状态。
9. begin 响应中 `groups`/`neverSave` 的字段接口只写 `[…]`，按 `{id,cipher,deleted}`（group 另含 sort/updatedAt）解析。

## 疑问（待 AWS Quick 判定）

1. 是否接受 S2c-T01 通过 HTTP 黑盒而非 `Decide` 纯函数来覆盖冲突表（接口未给出 `Incoming`/`Status` 具体定义）。
2. `cipher ≤ 64 KB` 的口径：整个 cipher 字符串、还是解码后的 iv+ct 字节数。
3. rekey 的 10 分钟过期、S2c-T06 的事务故障是否需要编码方提供可注入时钟/故障开关；否则测试方无法在有界时间内覆盖。
4. 每类 1001 条返回 400 的 `error.code` 未规定，测试只断言状态码 400。
