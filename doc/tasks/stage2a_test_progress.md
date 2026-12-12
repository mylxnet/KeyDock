# 阶段 2a 测试进度（第 1 次运行）

- 时间：2026-12-12
- Agent：测试 Agent（CodeBuddy / deepseek-v4.1-flash）
- 依据：`doc/tasks/stage2a_interfaces.md`、`doc/tasks/stage2a.md`（S2a-T01～S2a-T07）、`doc/PROJECT.md` 第 4 节
- 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试；只按接口签名写黑盒测试
- 基线：提交 `58effea`

## 文件清单（新增）

| 文件 | 说明 |
|---|---|
| `test_codebuddy/go/stage2a_store_test.go` | S2a-T01～T04（迁移、游标、items/历史、devices/unlock/sessions） |
| `test_codebuddy/go/stage2a_config_test.go` | S2a-T05（TestPages、TokenTTL、TZ） |
| `test_codebuddy/go/stage2a_logx_test.go` | S2a-T06（Redact、脱敏输出、跨天与 14 天清理） |
| `test_codebuddy/go/stage2a_embed_test.go` | S2a-T07（embed 首行注释与内容一致） |

复用已有 `helpers_test.go`（`testTempDir`、`writeFile`）与 `config_test.go` 的 `getenvFrom`；未修改任何既有文件。
唯一修改的既有文件是 `test_codebuddy/go/go.mod`：新用例直接导入 `modernc.org/sqlite` 构造 schema 1 夹具，Go 工具把它从 `// indirect` 提升为直接依赖（仅测试模块，不影响 `app/`）。

## 用例清单

| 编号 | 用例函数 | 覆盖点 |
|---|---|---|
| S2a-T01 | `TestS2aT01NewSchema` | 新库 `SchemaVersion=2`；`sqlite_master` 中 10 张表 + 4 个索引；逐表 `PRAGMA table_info` 对照 PROJECT.md 第 4 节字段 |
| S2a-T01 | `TestS2aT01MigrationFromSchema1` | 用 `database/sql` + `modernc.org/sqlite` 直接建 schema 1 的 vault/settings/schema_migrations(version=1)；Open 后升到 2、旧 settings 数据保留、8 张新表出现 |
| S2a-T01 | `TestS2aT01ReopenIdempotent` | 同路径连续 3 次 Open/Close，版本恒为 2，用户数据保留 |
| S2a-T02 | `TestS2aT02NextServerAt` | 首次等于当前毫秒；时钟回拨后仍上次+1；同毫秒连续 1000 次严格递增；关闭重开后继续递增 |
| S2a-T03 | `TestS2aT03HistoryTrim` | 首次写入无历史；15 次写入只留最近 10 条（rev 14..5，replaced_at 降序）；AddHistory 12 条同样裁剪到 10 且保留最新 |
| S2a-T03 | `TestS2aT03ItemsSince` | 等于 since 不返回；结果按 server_at 升序；软删除条目仍返回且 `Deleted=true` |
| S2a-T03 | `TestS2aT03PurgeDeleted` | 89 天不删、90 天删；连带删除历史；未删除条目不受伤；时钟前进一天后 89 天那条被清除 |
| S2a-T03 | `TestS2aT03ItemErrors` | `GetItem` 不存在 → ErrNotFound、空 id → ErrInvalid；Put/AddHistory 空 id、空/非法 reason → ErrInvalid |
| S2a-T04 | `TestS2aT04Devices` | TouchDevice 首次插入、再次只更新 LastAt/LastIP 不改名、原名称为空时补名；ListDevices 按 LastAt 降序；RenameDevice 不存在/空名/31 字符/纯空白 → ErrInvalid，首尾空白裁剪，30 字符可接受 |
| S2a-T04 | `TestS2aT04Unlocks` | 120 条只剩最近 100 条（at 20..119）、at 降序；DeleteUnlock 成功与不存在 → ErrNotFound；空 device_id、非法 result → ErrInvalid |
| S2a-T04 | `TestS2aT04Sessions` | Put/Get 会话；`ExpiresAt=Now` 即 ErrNotFound；时间推进后过期；DeleteSession 后 ErrNotFound；不存在令牌 → ErrNotFound |
| S2a-T04 | `TestS2aT04SessionBulkDelete` | DeleteSessionsOfDevice 只删指定设备并返回数量；PurgeExpiredSessions 只清过期；DeleteAllSessions 清空并返回数量 |
| S2a-T04 | `TestS2aT04DeleteDevice` | 单事务删除设备、3 条解锁记录、2 个会话；设备与令牌均不可见；重复删除 → ErrNotFound |
| S2a-T05 | `TestS2aT05ConfigTestPages` | `""`/`0` → false、`1` → true；`2`/`true`/`yes`/`on` 报错且含 `KD_TEST_PAGES` |
| S2a-T05 | `TestS2aT05ConfigTokenTTL` | 默认 `168h`；`1m`/`24h` 生效；`59s`/`0s`/`-1h`/`abc` 报错且含 `KD_TOKEN_TTL` |
| S2a-T05 | `TestS2aT05ConfigTZ` | 默认 `Asia/Shanghai`；`UTC` 可加载；`No/Such_Zone_KD`、`Mars/Olympus` 报错且含 `TZ` |
| S2a-T06 | `TestS2aT06Redact` | 5 种键（Authorization Bearer、authKey、cipher、token、wrappedVK）× 大小写变体，原始值消失且出现 `***`；普通文本不变；`KeepDays=14` |
| S2a-T06 | `TestS2aT06LogOutputRedacted` | `Infof/Warnf/Errorf` 写出的 stdout 与当日日志文件均不含原始敏感值，含 `***` |
| S2a-T06 | `TestS2aT06DailySwitchAndCleanup` | New 时清理 14 天前文件、保留近期与无关文件；跨天切换到新文件；跨天时再次清理过期文件；两天内容不串档 |
| S2a-T07 | `TestS2aT07EmbedCopy` | embed 首行为约定注释；首行之后与 `userscript/probe.user.js` 逐字节一致；`userscript.Raw()` 与 embed 文件一致且首行为注释 |

## 编译与自检（如实记录）

1. `gofmt -l .`：无输出（四个新文件均已格式化）。
2. 在 `test_codebuddy/go` 执行 `go vet ./...`，当前基线（提交 `58effea`，编码 Agent 尚未提交 2a 实现）真实输出：

```
# keydock/test
# [keydock/test]
vet: ./stage2a_config_test.go:27:10: cfg.TestPages undefined (type config.Config has no field or method TestPages)
exit=1
```

   这是缺少阶段 2a 符号导致的预期失败，不是测试代码语法问题。
3. 为确认测试代码本身可编译，在项目外 `$HOME/build/keydock-test/tmp/stubcheck/` 用**签名相同的桩包**（非项目文件、非 app 实现）做类型检查：

```
ok  	keydock/test	0.003s [no tests to run]
exit=0
```

4. 正式全量运行留待第 2 次运行（编码报告出现后）。本次未运行任何用例逻辑。

## 未覆盖 / 说明

1. 迁移「失败回滚并保持 schema 1」无法黑盒触发：接口未提供故障注入点，按 RULES 不猜测，留给 AWS Quick 或后续注入点确认。
2. `Vault` 的 `GetVault/PutVault`、`SetSettings` 单事务等属于接口第 1 节，但测试任务表（S2a-T01～T07）未列专项用例，本次未写；如需要可补。
3. schema 1 夹具的 `schema_migrations` 采用 `(version INTEGER NOT NULL)` 单列并写入 1，依据 `stage0_interfaces.md` 的「内部 schema_migrations 表」与 T01 的描述构造；若实现使用其它表形状，属于方案不清，需 AWS Quick 判定。
4. 清理判定按文件名日期（与阶段 0 已有用例一致），未断言基于 mtime 的行为。

## 疑问（待 AWS Quick 确认）

1. `PurgeDeleted` 的 90 天边界按接口原文 `deleted_at <= Now()-days*24h` 断言为「恰好 90 天即删除」；若实现用严格小于会差一毫秒。
2. `PutItemWithHistory` 在 `old == nil` 时是否仍校验 `reason`：测试统一传合法值 `edit`，规避该歧义。
3. `Redact` 对 `Authorization: Bearer` 的匹配是否要求大小写不敏感（测试按接口「键名大小写不敏感」覆盖小写与混合写法）。
