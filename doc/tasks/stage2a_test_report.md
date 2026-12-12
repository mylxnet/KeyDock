# 阶段 2a 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash） · 基线：提交 `58effea` · 运行时间：2026-12-12
> 依据：`doc/tasks/stage2a.md`（S2a-T01～T07、验收清单）、`doc/tasks/stage2a_interfaces.md`、`doc/PROJECT.md` 第 4 节
> 边界：未查看 `app/` 下任何实现代码与编码 Agent 的单元测试；全部断言来自接口与 PROJECT.md。
> 测试构建输出：`$HOME/build/keydock-test/`；完整日志：`$HOME/build/keydock-test/logs/test-final.log`。

## 1. 做了什么（按任务编号）

| 编号 | 本次工作 |
|---|---|
| S2a-T01 | 复跑新库表结构（10 张业务表 + 4 个索引 + 逐列核对）、schema 1 升级、重复 Open 幂等；三项全部通过。 |
| S2a-T02 | 复跑 NextServerAt（回拨、同毫秒 1000 次、重开库继续递增）；**新增**断言 settings 键 `server_at_last` 持久化。**补齐** settings 读写/批量/覆盖与 vault 插入、整行替换、单行约束（第 1 次运行遗漏）。 |
| S2a-T03 | 复跑历史裁剪（15 次写留 10、AddHistory 裁剪）、ItemsSince 边界与含已删除、PurgeDeleted 89/90 天与历史连带删除、ErrNotFound/ErrInvalid。**补齐**「忽略调用方 ServerAt、返回实际分配值」「reason 空/非法 → ErrInvalid」「五种合法 reason 均可用」。 |
| S2a-T04 | 复跑设备名称不覆盖、LastAt 降序、Rename 边界（0/31/纯空白）、120 条解锁留 100、过期令牌 ErrNotFound、DeleteDevice 级联。**补齐**空 ID 统一返回 ErrInvalid（TouchDevice/GetDevice/RenameDevice/DeleteDevice/ListUnlocks/DeleteSessionsOfDevice）。 |
| S2a-T05 | 复跑三个新配置项默认值、合法值与非法值（错误信息含变量名）；全部通过。 |
| S2a-T06 | 复跑 Redact 五类键 + 大小写、输出脱敏、跨天切换、New 时清理；**补齐** 14 天边界（15 天前的文件删除、13 天前的保留）。 |
| S2a-T07 | 复跑 embed 首行注释、其余内容逐字节一致、`Raw()` 一致；通过。 |
| C2a-8（接口第 3 节） | **新增**启动清理端到端用例：预置过期令牌、91 天前软删除条目及其历史，启动二进制后验证被清除、正常数据保留、日志出现 INFO「启动清理」。 |
| 回归 | 修正两个因阶段 2a 行为变化而失效的旧断言（见缺陷单 D-2a-01/02），并全量重跑阶段 0/1/2a 用例。 |

## 2. 文件清单

新增：

| 文件 | 说明 |
|---|---|
| `test_codebuddy/go/stage2a_settings_vault_test.go` | 常量、settings、vault、ServerAt/reason、空 ID 校验（5 个用例函数） |
| `test_codebuddy/go/stage2a_main_test.go` | 启动清理与 INFO 日志端到端（1 个用例函数） |

修改（均为测试代码，未触碰 `app/`）：

| 文件 | 修改内容 |
|---|---|
| `test_codebuddy/go/stage2a_store_test.go` | T02 增加 `server_at_last` 持久化断言（补 `strconv` 导入） |
| `test_codebuddy/go/stage2a_logx_test.go` | 增加 14 天清理边界（15 天删、13 天留） |
| `test_codebuddy/go/store_test.go` | 阶段 0 的两个用例版本断言 1 → 2（D-2a-01） |
| `test_codebuddy/go/stage1_test.go` | 兼容 embed 首行生成注释（D-2a-02） |

第 1 次运行已建立、本次未改动的文件：`stage2a_config_test.go`、`stage2a_embed_test.go`，以及 `go.mod`（第 1 次运行把 `modernc.org/sqlite` 提升为直接依赖，仅测试模块）。

## 3. 命令与真实输出摘要

统一前缀：`GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`，工作目录 `test_codebuddy/go`。

```
$ go vet ./...
（无输出，退出码 0）

$ gofmt -l .
（无输出）

$ go clean -testcache && go test -race -count=1 -v ./...
...
--- PASS: TestS2aT02NextServerAt (125.60s)
--- PASS: TestS2aT03HistoryTrim (7.05s)
--- PASS: TestS2aT04Unlocks (5.47s)
...
PASS
ok  	keydock/test	86.788s
（最终一轮：EXIT=0，PASS=66，FAIL=0，SKIP=0）
```

首次运行（修正旧断言前）的真实失败行，作为缺陷单依据：

```
--- FAIL: TestStoreOpenCreatesFileAndDirs
    store_test.go:40: SchemaVersion = 2，期望 1
--- FAIL: TestStoreOpenIdempotent
    store_test.go:61: 第 1 次 SchemaVersion = 2，期望 1
--- FAIL: TestStage1UserJSWithoutUserscriptDir
    stage1_test.go:434: user.js 正文应以元数据块开头，实际前 40 字节: "// 由 scripts/gen_userscript.sh 生成\xef"
--- FAIL: TestStage1EmbeddedScriptMatchesSource
    stage1_test.go:504: 入库副本去掉生成标记后与源脚本不一致（源 5669 字节，副本 5758 字节）
```

修正后全量：`PASS=66 FAIL=0 SKIP=0`，`ok keydock/test 86.788s`（另一轮为 152.929s，差异来自 WSL DrvFS 的 fsync 抖动）。

## 4. 统计

- 测试包编译：**1 / 1** 首次 `go vet` 通过；`gofmt -l` 为空。
- 测试通过数：**66 / 66**，失败 0，跳过 0（阶段 0/1/2a 全部用例）。
- 其中阶段 2a 用例函数 **26** 个：T01 3、T02 1、T03 4、T04 5、T05 3、T06 3、T07 1、T08 1，另补接口第 1 节常量 1、settings 1、vault 1、ServerAt/reason 1、空 ID 1。
- 本次新增用例函数 6 个（settings、vault、ServerAt/reason、空 ID、常量、启动清理）。

## 5. 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| D-2a-01 | `TestStoreOpenCreatesFileAndDirs`、`TestStoreOpenIdempotent` | 断言 `SchemaVersion=1`，实际新库为 2，用例失败 | 阶段 2a 新库与升级后均为 2 | 测试错（阶段 0 断言未跟进 schema 2），已改为 2 并通过 |
| D-2a-02 | `TestStage1UserJSWithoutUserscriptDir`、`TestStage1EmbeddedScriptMatchesSource` | 假定 embed 副本无首行注释：前者要求正文以 `// ==UserScript==` 开头，后者按旧标记文本剥离失败（5669 vs 5758 字节） | 首行为约定注释，其余内容与源文件一致（接口第 4 节） | 测试错（阶段 1 断言基于旧格式），已改为按首行注释剥离并通过 |

代码缺陷：**无**。全部 2a 接口断言（迁移、游标、settings/vault、items/历史、devices/unlocks/sessions、config、logx、embed、启动清理）在最终一轮均通过。

## 6. 问题（现象 / 根因 / 处理）

1. **首轮 4 个旧用例失败**：现象见上表；根因是阶段 2a 有意变更（schema 版本 2、embed 首行注释）而旧断言未跟进；处理为更新测试期望，未改动 `app/`。
2. **`TestS2aT02NextServerAt` 耗时 125 秒**：1000 次同毫秒调用每次都提交事务，`/mnt/e`（DrvFS）单次 fsync 约 100 ms；根因是测试规模与文件系统同步开销，不是实现错误。接口要求「同毫秒 1000 次」，保留该规模。
3. **整体耗时波动（86.8s / 152.9s）**：同一用例集两次运行差异来自 fsync 抖动；均为单包串行执行，无并发干扰。
4. **启动清理可观测性**：端到端用例以「预置库 → 启动二进制 → 查库 + 查日志」验证，未依赖实现内部日志文本以外的细节。

## 7. 需要确认的系统改动

无。

## 8. 疑问（待 AWS Quick 判定）

1. `PurgeDeleted` 边界按接口原文 `deleted_at <= Now()-days*24h` 断言「恰好 90 天即删除」，当前实现通过；若后续改为严格小于会差 1 ms。
2. `PutItemWithHistory(old == nil)` 时是否仍需校验 `reason`：接口「所有 Reason 参数为空串返回 ErrInvalid」可两解；测试始终传合法 reason，规避歧义（编码报告疑问 1 仍未定）。
3. `vault.schema_version` 列语义接口未定义（编码报告疑问 2）；黑盒只验证 `Vault` 结构体字段回读，不校验该列取值。
4. 迁移「失败回滚并保持 schema 1」无法黑盒触发：接口未提供故障注入点，未写用例（第 1 次运行已记录，本次维持）。
5. `cfg.TZ` 仅校验可加载，未在 `main` 中设置 `time.Local`（编码报告疑问 3）；本阶段无涉及，留待备份调度阶段确认。
6. 说明：启动清理用例断言日志含「启动清理」与 `INFO`，未绑定具体文案与条数，避免与实现措辞耦合。
