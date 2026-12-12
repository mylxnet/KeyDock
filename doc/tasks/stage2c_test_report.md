# 阶段 2c 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash） · 基线：提交 `987970d` + 编码 Agent 工作区改动（编码报告 `doc/tasks/stage2c_report.md`，21:47:58）
> 依据：`doc/tasks/stage2c.md`（S2c-T01～T06）、`doc/tasks/stage2c_interfaces.md`、`doc/PROJECT.md` 第 4/5/6.1/6.4/14 节
> 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试；HTTP 用例全部通过真实二进制 + 自签 HTTPS 黑盒调用，库内断言只按 PROJECT.md 第 4 节的表结构直接查库
> 时间：2026-12-12 21:48 开始，21:58 完成

## 1. 做了什么（按任务编号）

1. **重新编译**：被测模块 `go build ./...` 一次通过；测试模块 `gofmt -l`、`go vet ./...` 均无输出。本阶段未出现编译错误。
2. **全量运行**：`go test -count=1 ./...` 跑完测试模块全部 **100 个顶层用例**（阶段 0～2c），全部通过、0 失败；阶段 2c 用例 `-count=2` 连跑两轮亦通过。
3. **补齐缺漏用例**（对照第 1 次运行记录的 9 项缺口逐条处理）：
   - **S2c-T03 64 KB 边界**：用 JSON 空白精确构造 **65536 字节（接受）** 与 **65537 字节（拒绝）**，替换原先只能构造 65535/65539 的近似边界。
   - **S2c-T03 id 字符集**：新增含空格、含 `@` 的 8 位 id，断言 `rejected`（接口限定 `[A-Za-z0-9_-]`）。
   - **S2c-T03 cipher 结构**：新增 `v=2`、`iv` 非 Base64 两类非法密文；并断言 push `cursor` 等于本次唯一 accepted 条目的 `serverAt`（被拒绝条目不参与）。
   - **S2c-T02 分页合计口径**：新增「三类合计恰好 5000 条 → `more=false`」与「items 4000 + groups 1000 + neverSave 1 = 5001 条 → 第一页 5000/`more=true`、第二页恰为剩余 1 条」两个用例，验证 5000 上限按**三类合计**而非每类各 5000。
   - **S2c-T04 restore rev**：由只测 `current+2` 扩展为 `current+2 / current / current-1` 三种错误 rev 均 409 `CONFLICT`，且失败后当前版本与历史不变。
   - **S2c-T05 完整性校验**：新增「items 数量相同但重复一条」「缺 1 条 history」「多 1 条 group」三种集合不一致 → 400 `REKEY_INCOMPLETE`；begin 下发 history 条数与库中 `item_history` 总数一致。
   - **S2c-T05 commit 事务结果**：新增断言 vault 全部字段替换（`kdf_salt`/`kdf_iter`/`wrapped_vk`/`rk_salt`/`wrapped_vk_rk` 等于 commit 输入）、`server_salt` 重新随机且为 16 字节、items 的 `rev`/`updatedAt` 保持不变、items/groups/neverSave/历史四类密文均被替换、rekey 前 `sessions=2`。
   - **S2c-T05 旧令牌断言修正**：旧令牌 401 的遍历原先对 A、B 都发 `sessA.Device` 头，改为各用自身设备头（测试自身缺陷，见第 5 节）。
4. **端到端脚本**：只读运行编码方 `test/test_api.sh` 与 `test/test_sync.sh`，均退出码 0（最终仍以 AWS Quick 亲自运行为准）。
5. **缺陷单**：本轮无未决代码缺陷（第 8 节）。

## 2. 文件清单

修改（均在测试 Agent 可写范围 `test_codebuddy/` 内，未新增文件）：

| 文件 | 改动 |
|---|---|
| `test_codebuddy/go/stage2c_sync_test.go` | 新增 `TestS2cT02SyncExactLimit`、`TestS2cT02SyncPaginationMixed` 与批量推送/取最大 serverAt 辅助 |
| `test_codebuddy/go/stage2c_push_test.go` | id 字符集、`v=2`、iv 非 Base64、精确 64 KB 边界、push cursor 断言 |
| `test_codebuddy/go/stage2c_history_test.go` | restore 三种错误 rev |
| `test_codebuddy/go/stage2c_rekey_test.go` | 集合不一致三种、vault 字段替换、server_salt 随机、密文替换、rev/updatedAt 保持、旧令牌设备头修正 |

未改动 `app/`、`test/test_api.sh`、`test/test_sync.sh`、`doc/tasks/` 下他人文件、`test_codebuddy/go/stage2c_helpers_test.go`；构建产物、临时库、证书、日志均在 `$HOME/build/keydock-test/`。

## 3. 命令与真实输出摘要

环境前缀（与 RULES 一致）：

```
GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache \
GOMODCACHE=$HOME/build/keydock/gopath/pkg/mod GOFLAGS= \
GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
```

被测模块编译（工作目录 `app/`）：

```
$ go build ./...
（无输出）
build-exit=0
```

测试模块静态检查（工作目录 `test_codebuddy/go`）：

```
$ gofmt -l stage2c_*_test.go
（无输出，exit=0）
$ go vet ./...
（无输出，exit=0）
```

阶段 2c 用例（补齐后，`-run TestS2c -count=1 -v`）：

```
--- PASS: TestS2cT04HistoryTrimAndRestore (2.61s)
--- PASS: TestS2cT04HistoryOwnership (1.70s)
--- PASS: TestS2cT03PushValidation (2.91s)
    stage2c_push_test.go:68: 构造的 cipher 长度：65535（应 ≤65536）、65536（应 =65536）、65537（应 >65536）
--- PASS: TestS2cT03PushClassLimits (1.48s)
--- PASS: TestS2cT03PushBodyLimits (1.20s)
--- PASS: TestS2cT05RekeyFlow (2.71s)
--- SKIP: TestS2cT06TransactionRollback (0.00s)
    stage2c_rekey_test.go:405: 黑盒无法注入数据库写入错误：接口未约定故障注入点，stage2c.md 允许构造不了时在报告中说明
--- PASS: TestS2cT01ConflictTable (1.86s)
--- PASS: TestS2cT01GroupsAndNeverSave (1.43s)
--- PASS: TestS2cT02SyncBasics (1.63s)
--- PASS: TestS2cT02SyncPagination (2.16s)
--- PASS: TestS2cT02SyncExactLimit (1.57s)
--- PASS: TestS2cT02SyncPaginationMixed (1.87s)
PASS
ok  	keydock/test	23.142s
test-exit=0
```

阶段 2c 连续两轮（`-run TestS2c -count=2`）：

```
ok  	keydock/test	51.953s
test-exit=0
```

全量（测试模块全部用例，两轮，第二轮为最终结果）：

```
ok  	keydock/test	164.695s
test-exit=0
ok  	keydock/test	178.901s
test-exit=0
```

端到端脚本（只读运行）：

```
$ bash test/test_api.sh
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all
api-exit=0

$ bash test/test_sync.sh
  ✓ 设备 A、B 登录
  ✓ A 推送 3 条
  ✓ B 同步 3 条并全部解密成功
  ✓ A、B 离线冲突：A 版本胜出，B 版本进入历史
  ✓ 连续修改 12 次，历史只剩 10 条
  ✓ rekey begin：pre_change 备份 keydock-pre_change-20261212-215235.db
  ✓ rekey commit 成功，vaultVersion=2
  ✓ 旧令牌 / 旧主密码失效，新主密码可登录
  ✓ 新主密码解开全部条目与历史
  ✓ 全流程通过
  ✓ pre_change 备份存在且可被 SQLite 打开（items=3）
  ✓ 主库 vault_version=2，sessions=2（仅 commit 新令牌与随后新主密码登录的令牌）
==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据
sync-exit=0
```

## 4. 统计

- 编译：被测模块 **1/1 通过**；测试模块 **1/1 首次通过**（`gofmt`、`go vet` 均无输出）。
- 测试模块顶层用例 **100/100 通过**，0 失败；总耗时 178.9s（最终轮）。
- 阶段 2c：**13 个顶层用例，12 通过 + 1 跳过（S2c-T06）**；`-count=2` 连续两轮无抖动。
- 覆盖对照：S2c-T01 冲突表 8 行全覆盖（另有 groups/neverSave）；S2c-T02 含精确 5000 与混合 5001 分页；S2c-T03 含 64 KB 精确边界与 20 MB+1；S2c-T04 含裁剪 10、三种错误 rev、跨条目 404；S2c-T05 含 begin/commit 全流程、423、令牌吊销、vault 字段替换、四类完整性；S2c-T06 未覆盖（原因见第 5、7 节）。
- 缺陷：**代码错 0 / 测试错 1（本轮自行发现并修正）/ 方案不清 0**。

## 5. 问题（现象 / 根因 / 处理）

1. **旧令牌遍历用了同一设备头**：第 1 次运行的 `TestS2cT05RekeyFlow` 对设备 A、B 的旧令牌都发送 `X-KD-Device: <A>`。现象上仍为 401，不会误判，但 B 的令牌并未在「B 的设备头」下验证。根因是测试笔误。处理：改为各用自身会话的设备头，重跑通过。
2. **64 KB 边界无法用 Base64 对齐**：`ct` 每增 3 字节，cipher 字符串长度跳 4；原先只能构造 65535 与 65539。处理：在 JSON 起始大括号后插入 1/2 个空格，精确得到 65536（接受）与 65537（拒绝），已实测通过。
3. **S2c-T06 无法黑盒构造**：push / rekey commit 的数据库错误需在事务中途注入；接口未约定故障注入点，黑盒只能通过关闭服务、磁盘只读等外部手段，无法证明「整体回滚」且会污染环境。按 `stage2c.md`「构造不了在报告中说明」处理，用例保留 `t.Skip`。
4. **rekey 10 分钟过期未覆盖**：`expiresAt` 由服务端时钟决定，接口未提供可注入时钟；等待 10 分钟违反本轮时限。仅验证 `expiresAt≈Now+10min`、重复 begin 使旧 rekeyId 立即 409 `REKEY_EXPIRED`、完成后复用 409。
5. **20 MB 恰好边界未覆盖**：只构造 20 MB+1 → 413 `TOO_LARGE`，以及约 1.2 MB 的正常 push → 200（证明本接口放宽）。恰好 20 MB 的合法请求未构造。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **rekey commit 中已删除条目的空密文**：接口 commit 输入只有 `{id,cipher}`，未说明 `deleted=true` 的条目是否允许空 `cipher`。测试对全部条目都提交了非空密文，未覆盖空串；编码报告疑问 3 称当前允许空串，请 AWS Quick 确认口径。
2. **restore 已删除条目**：接口未说明 restore 是否解除软删除。测试未覆盖该场景；编码报告疑问 4 称当前会恢复为 `deleted=false`，如需保持删除状态请明确。
3. **push 逐条 rejected 的 code**：接口只规定 `CLOCK_SKEW`；测试对 id/cipher/iv 类只断言 `status=rejected` 且 `code` 非空，不绑定 `BAD_ID`/`BAD_CIPHER`（编码报告疑问 1）。
4. **groups 冲突规则**：接口仅写「按规则覆盖或忽略」。测试只覆盖 groups 首次插入与 sync 回传，未覆盖 groups 的 updatedAt 冲突，避免猜测语义（编码报告疑问 2）。
5. **rekey 过期与 S2c-T06 的故障注入**：若要求测试方在有界时间内覆盖 10 分钟过期或事务中途回滚，需要编码方提供可注入时钟/故障开关；当前接口无此约定。

## 8. 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断（代码错 / 测试错 / 方案不清） |
|---|---|---|---|---|
| D2c-T-01 | `TestS2cT05RekeyFlow`（旧令牌段） | 设备 B 的旧令牌用设备 A 的头验证 | 各用自身设备头 | 测试错（本轮自行发现并修正，重跑通过） |
| — | 其余全部用例 | — | — | 无未决缺陷 |

> 最终归属由 AWS Quick 判定。本轮未发现需要编码 Agent 修改的缺陷。

## 9. 报告后约束

本文件为本次测试运行的最后写入动作。`app/` 与编码报告的最后修改时间为 21:42:18 / 21:47:58，均早于 STATUS.md「2c 测试第2次 已开始」的 21:48:13；测试期间未改动 `app/`、`test/`、`scripts/` 与 `doc/tasks/` 下他人文件。
