# 阶段 2d 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）。依据：`doc/tasks/stage2d.md`、`doc/tasks/stage2d_interfaces.md`、
> `doc/tasks/RULES.md`、`doc/PROJECT.md` 第 4、5、6.5、6.6、7、14 节。未查看 `app/` 下实现与编码 Agent 的 `*_test.go`。
> 基线提交：`0b748fd`。本轮以 `doc/tasks/stage2d_report.md` 出现为启动信号。

## 1. 做了什么（按任务编号）

| 编号 | 本轮动作 |
|---|---|
| S2d-T01 | 重新编译并运行 SafeRel 全部非法/合法写法与符号链接越界用例，全部通过 |
| S2d-T02 | 重新编译并运行 NextAt 的 day/week/month/off/跨月跨年/Asia-Shanghai 换算，全部通过 |
| S2d-T03 | 重新编译并运行 Run/Prune/Tick、keep=3、失败写 last_error 后恢复清空，全部通过 |
| S2d-T04 | 修正「非法值不落库」的比较方式（只比较可写配置字段，避免 nextAt 随墙钟变化误判），其余用例全部通过 |
| S2d-T05 | 修正列表「首条必须是最新变量」的墙钟依赖断言；新增「改备份目录后旧文件保留且仍在列表」与「文件被删后 exists=false」用例 |
| S2d-T06 | 修正测试侧 6 位 id 违反 2c 接口 8–64 位约定导致的 `BAD_ID`；加强恢复后密文一致性与 pre_restore 内容校验；新增 pre_change 备份可恢复用例 |
| 全量 | `go vet`、`gofmt`、`go test -race -count=1 ./...` 全量运行（含阶段 0/1/2a/2b/2c 既有用例） |

## 2. 文件清单（新增 / 修改）

修改（均在 `test_codebuddy/` 内，未改动 `app/`）：

| 文件 | 修改内容 |
|---|---|
| `test_codebuddy/go/stage2d_restore_test.go` | 种子 id 前缀改为 ≥8 位；增加 id 长度自检；恢复后核对 cipher/rev 与第 3 条不存在；核对 pre_restore 含恢复前 3 条；新增 `TestS2dT06RestorePreChange` |
| `test_codebuddy/go/stage2d_settings_test.go` | 新增 `s2dSameConfig`，非法值落库判断改为比较 6 个可写字段 |
| `test_codebuddy/go/stage2d_fs_backups_test.go` | 列表排序断言改为「降序 + 按名称查找」；新增目录切换与 `exists=false` 用例 |

新增：本报告 `doc/tasks/stage2d_test_report.md`。第 1 次运行已建的其余 2d 测试文件未改动。

## 3. 命令与真实输出摘要

工作目录：`/mnt/e/app/password/test_codebuddy/go`，环境前缀：
`GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`

```text
$ gofmt -l .
（无输出）
$ go vet ./...
（无输出）
$ go test -run '^$' -count=1 ./...
ok  	keydock/test	0.003s [no tests to run]
ok  	keydock/test/backuppkg	0.003s [no tests to run]
COMPILE_OK
```

```text
$ go test -race -count=1 -timeout 40m ./...
ok  	keydock/test	241.487s
ok  	keydock/test/backuppkg	13.931s
```

阶段 2d 明细（非 race 的 `-v` 运行，用于逐条核对）：

```text
$ go test -count=1 -v ./backuppkg
--- PASS: TestS2dT01SafeRelInvalid (含 16 个子测试)
--- PASS: TestS2dT01SafeRelValid (含 10 个子测试)
--- PASS: TestS2dT01SafeRelNotExist
--- PASS: TestS2dT02NextAt (含 20 个子测试)
--- PASS: TestS2dT02NextAtUTCConversion
--- PASS: TestS2dT03RunAndPrune
--- PASS: TestS2dT03TickOncePerMinute
--- PASS: TestS2dT03KeepThree
--- PASS: TestS2dT03TickFailureAndRecovery
ok  	keydock/test/backuppkg	4.588s
```

```text
$ go test -count=1 -v -run 'TestS2dT0[456]' .
--- PASS: TestS2dT04SettingsDefaults
--- PASS: TestS2dT04SettingsInvalidFields (含 17 个子测试)
--- PASS: TestS2dT04SettingsPathDenied
--- PASS: TestS2dT04SettingsDirNotWritable
--- PASS: TestS2dT04SettingsRoundTrip
--- PASS: TestS2dT04SettingsAuth
--- PASS: TestS2dT05DirsListing
--- PASS: TestS2dT05DirsInvalidPath
--- PASS: TestS2dT05Mkdir
--- PASS: TestS2dT05BackupsListAndDelete
--- PASS: TestS2dT05BackupDirSwitch
--- PASS: TestS2dT06BadBackupsRejected (含 6 个子测试)
--- PASS: TestS2dT06RestoreFromList
--- PASS: TestS2dT06RestoreWhileRekey
--- PASS: TestS2dT06Restoring503
--- PASS: TestS2dT06RestorePreChange
ok  	keydock/test	40.303s
```

日志：`$HOME/build/keydock-test/logs/stage2d_pkg.log`、`stage2d_http3.log`、`stage2d_full_race_final.log`。

## 4. 统计

- 第 2 次运行首次编译：2/2 包通过（`keydock/test`、`keydock/test/backuppkg`）；修改用例后二次编译仍通过。
- 全量测试：**125/125** 个顶层 `Test` 函数通过（blackbox 116 + backuppkg 9），`-race -count=1` 无失败、无数据竞争报告。
- 阶段 2d：**89/89** 个叶子用例通过（25 个顶层函数 + 69 个子测试，其中 5 个顶层函数本身含子测试）。
- 恢复 503 用例本轮实际观测到 `RESTORING`（PASS，未走 Skip）。

## 5. 问题与缺陷单

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| D2d-01 | S2d-T06 全部恢复用例 | 初版种子 id 为 `bad-01`/`rst-01`/`rk-01`/`busy-01`（6–7 位），push 返回 `BAD_ID`，恢复流程未进入 | 测试应遵守 2c 接口 1.2 的 id 8–64 位约定 | **测试错**（已改为 `baditem-`/`restore-`/`rekey-`/`busyitem-` 前缀并加长度自检） |
| D2d-02 | S2d-T05 备份列表 | 初版以变量 `second` 假定为最新，环境时钟回跳约 60 秒时误报「首条不是最新」 | 只应校验 `createdAt` 降序与两条记录都在 | **测试错**（已改为降序检查 + 按文件名查找） |
| D2d-03 | S2d-T06 从列表恢复 | 从 `keydock-manual-…db` 成功恢复后，`GET /backups` 只有新补写的 `pre_restore`，恢复源自身的记录消失（文件仍在磁盘） | 接口第 5 节只要求返回 `{restoredFrom, preRestore}` 并生成 pre_restore，未规定恢复源记录是否保留 | **方案不清**（低风险；测试已不据此判失败，仅核对源文件仍在磁盘，等 AWS Quick 定性） |

未发现功能实现错误；其余 2d 用例全部通过。

### 5.2 已处理的问题

1. **恢复后列表缺少恢复源**：根因是恢复后的库来自备份快照，而该快照生成早于源备份记录写入，记录自然不在新库中。处理：从测试失败断言改为观察项 D2d-03，并保留「源文件仍在磁盘」校验。
2. **列表排序偶发失败**：根因是测试用变量名代替真实 `createdAt` 排序，遇系统时钟回跳误判。处理：仅断言 `createdAt` 非递增和名单齐全。
3. **设置非法值落库判断抖动**：原比较包含 `nextAt`，跨分钟/跨 03:00 边界时合法变化也会误判。处理：只比较 6 个可写配置字段。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **D2d-03 归属**：恢复后是否应保留恢复源的备份记录？若不保留，用户刚用过的备份会从列表消失（磁盘文件尚在）。按接口「列表按 backups 表」实现并无违反，请 AWS Quick 判定是补记录还是维持现状。
2. **NextAt「正好到点」**：用例取 03:00:30 并期望顺延次日（严格晚于 now）；当前实现与此一致。接口未写明该语义，建议补一句以免后续实现改动时误判。
3. **PUT `dir` 指向不存在目录**：接口未规定自动创建还是拒绝；用例只断言不得 5xx。当前行为未作为通过依据。
4. **pre_change 恢复的验证方式**：真实 `rekey/begin` 会进入 10 分钟互斥期，恢复被 423 拒绝，黑盒无法在期间完成恢复；`TestS2dT06RestorePreChange` 用同一份 SQLite 快照按 `pre_change` 命名并登记记录来验证 kind 不参与校验。若需验证 rekey 实际生成的 pre_change 文件，需等互斥过期或在包级直接调用 `Restore`，请确认是否补充。
