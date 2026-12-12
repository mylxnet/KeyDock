# 阶段 2a：存储层全部表、配置与日志增强

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage2a_interfaces.md` 为准；表结构以 `doc/PROJECT.md` 第 4 节为准；冲突时以本文件为准。
> 基线：提交 `58effea`。预计 25 分钟。本阶段**只做存储层与配置/日志**，不写 HTTP 接口（登录、同步等在 2b/2c）。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C2a-1 | 遗留修复 | 按接口第 4 节修改 `scripts/gen_userscript.sh` 并重新生成 embed 副本 |
| C2a-2 | 迁移到 schema 2 | 按接口第 1 节；迁移单事务；用 schema 1 的数据库文件（先用阶段 1 代码建库的方式在测试中构造）验证可升级 |
| C2a-3 | settings / vault / NextServerAt | 含单元测试：游标严格递增（注入的时钟回拨、相同毫秒连续调用、重新 Open 后仍递增） |
| C2a-4 | items 与历史 | 含单元测试：历史裁剪到 10、ItemsSince 含已删除且升序、PurgeDeleted 90 天边界（89 天不删、90 天删）且连带删历史 |
| C2a-5 | devices / unlock_log / sessions | 含单元测试：TouchDevice 不覆盖已有名称、解锁记录裁剪到 100、DeleteDevice 连带删除记录和令牌、过期令牌 GetSession 返回 ErrNotFound |
| C2a-6 | config 增强 | 按接口第 3 节，含单元测试 |
| C2a-7 | logx 增强 | 按接口第 2 节，含单元测试（Redact 各种写法、跨天切换并清理） |
| C2a-8 | main 调整 | `cfg.TestPages`；启动时清理过期令牌和 90 天已删除条目，并写 INFO 日志 |
| C2a-9 | 整体校验 | 清测试缓存后 `go build ./...`、`go vet ./...`、`go test -race -count=1 ./...`、`gofmt -l` 为空；`scripts/build.sh` 构建 `keydock:dev-stage2a`，记录体积 |
| C2a-10 | 报告 | `stage2a_progress.md` 逐模块；最后写 `stage2a_report.md` |

## 测试任务（CodeBuddy）

依据 `stage2a_interfaces.md`，只写 `test_codebuddy/go/`，不看 `app/` 实现：

| 编号 | 用例 |
|---|---|
| S2a-T01 | 迁移：新库 SchemaVersion=2；10 张表与 4 个索引存在（查 `sqlite_master`）；schema 1 库（用阶段 0/1 的公开 `Open` 无法造，需直接用 `database/sql` + `modernc.org/sqlite` 建 schema 1 表并写 `schema_migrations` 版本 1）可升级；重复 Open 幂等 |
| S2a-T02 | NextServerAt：时钟回拨、同毫秒 1000 次、重开库后仍递增 |
| S2a-T03 | items/历史：首次写入无历史；连续写 15 次只留 10 条且是最新的；AddHistory 也裁剪；ItemsSince 边界（等于 since 不返回）；PurgeDeleted 边界与连带删除；ErrNotFound / ErrInvalid |
| S2a-T04 | devices/unlocks/sessions：按接口逐条验证，含 120 条解锁记录只剩最近 100、RenameDevice 长度 0/31 报 ErrInvalid、DeleteDevice 之后 GetSession 为 ErrNotFound |
| S2a-T05 | config：三个新变量的默认值与非法值 |
| S2a-T06 | logx：Redact 覆盖接口列出的 5 种形式 + 大小写变体；日志文件中不出现原始值；跨天文件切换；超过 14 天的文件被清理 |
| S2a-T07 | embed 副本首行注释与内容一致性 |

## 验收清单（AWS Quick 独立核对）

1. 清缓存后 build / vet / `go test -race` 全通过；`gofmt -l` 为空。
2. 测试 Agent 用例全部通过或缺陷已归属。
3. 我另写一段 SQL 检查：新库表结构与 PROJECT.md 第 4 节字段逐一对应。
4. 用阶段 1 提交的二进制建一个 schema 1 库，再用新二进制启动，确认自动升级且数据保留。
5. 规则：无提交、无违规文件、无系统改动；镜像体积仍 < 25 MB。
