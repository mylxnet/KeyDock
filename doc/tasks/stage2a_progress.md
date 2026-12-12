# 阶段 2a 编码进度

> 格式：时间 | 模块 | 编译结果 | 备注

| 时间 | 模块 | 编译结果 | 备注 |
|---|---|---|---|
| 2026-12-12 19:30 | C2a-1 脚本打包遗留 | OK | `scripts/gen_userscript.sh` 改为首行写生成注释（去掉原先「元数据块之后」的做法）；重新生成 embed 副本；`userscript` 包测试改为断言首行注释且其余逐字节等于源文件。`go build/vet ./...`、`go test ./internal/userscript`、`gofmt -l` 通过 |
| 2026-12-12 19:32 | C2a-2 schema 2 迁移 | OK | `store.OpenWith(path, Options{Now})`；`Open` 等价于 `Options{}`；单事务迁移 v1→v2，新增 items/item_history/groups/never_save/devices/sessions/unlock_log/backups 与 4 个索引；测试覆盖新库 SchemaVersion=2、11 张表（含 schema_migrations）与 4 索引、手工构造 schema 1 库升级且旧数据保留、重复 Open 幂等。`go build/vet ./...`、`go test ./internal/store`、`gofmt -l` 通过 |
| 2026-12-12 19:35 | C2a-3 settings/vault/NextServerAt | OK | settings 读写与 `SetSettings` 单事务（空键返回 `ErrInvalid` 且回滚）；vault 单行读写整行替换；`NextServerAt` 用 settings 键 `server_at_last` 持久化，事务内分配，时钟回拨/同毫秒 1000 次/重开库均严格递增。`go build/vet ./...`、`go test ./internal/store`（61.4s，WSL 上每次提交 fsync 较慢）、`gofmt -l` 通过 |
| 2026-12-12 19:40 | C2a-4 items 与历史 | OK | `GetItem`/`PutItemWithHistory`（事务内分配 server_at、写 old 历史、upsert、裁剪）/`AddHistory`/`ListHistory`/`ItemsSince`/`PurgeDeleted`；测试覆盖首次无历史、15 次写入保留最近 10 条、AddHistory 裁剪、ItemsSince 边界（等于不返回、含已删除、升序）、PurgeDeleted 89/90 天边界与历史连带删除、ErrNotFound/ErrInvalid。`go build/vet ./...`、相关测试、`gofmt -l` 通过 |
| 2026-12-12 19:40 | C2a-5 devices/unlock_log/sessions | OK | `TouchDevice`（不改已有名称、原名空时补写）、`GetDevice`/`ListDevices`/`RenameDevice`（trim 后 1–30 字符）/`DeleteDevice`（事务级联删除记录与令牌）；`AddUnlock` 裁剪到 100 条、`ListUnlocks`/`DeleteUnlock`；`PutSession`/`GetSession`（过期返回 ErrNotFound）/`DeleteSession`/`DeleteSessionsOfDevice`/`DeleteAllSessions`/`PurgeExpiredSessions`。测试覆盖 120→100、改名 0/31 报 ErrInvalid、删设备后 GetSession 为 ErrNotFound 等。`go build/vet ./...`、相关测试、`gofmt -l` 通过 |
| 2026-12-12 19:41 | C2a-6 config 增强 | OK | 新增 `TestPages`（KD_TEST_PAGES，仅 ""/0/1）、`TokenTTL`（KD_TOKEN_TTL 默认 168h，≥1m）、`TZ`（默认 Asia/Shanghai，`time.LoadLocation` 校验）；错误信息含变量名。单元测试覆盖默认值、覆盖值、非法值。`go build/vet ./...`、`go test ./internal/config`、`gofmt -l` 通过 |
| 2026-12-12 19:42 | C2a-7 logx 增强 | OK | 新增 `Redact`（Authorization Bearer、authKey/cipher/token/wrappedVK，大小写不敏感）、`KeepDays=14`；所有 `*f` 输出前脱敏；`New` 立即 `Cleanup(14)`，跨天切换文件后再清理一次；`Cleanup` 改为单次持锁保证 logf 内调用不重入死锁。测试覆盖 5 种脱敏写法与大小写、文件内无原始值、New 与跨天清理。`go build/vet ./...`、`go test ./internal/logx`、`gofmt -l` 通过 |
| 2026-12-12 19:43 | C2a-8 main 调整 | OK | `testPages` 改为读 `cfg.TestPages`（替换 `os.Getenv`）；`store.Open` 后调用 `PurgeExpiredSessions()` 与 `PurgeDeleted(store.DeletedKeepDays)`，成功写 INFO（含条数）、失败写 WARN。`go build/vet ./...`、`gofmt -l` 通过 |
| 2026-12-12 19:43 | C2a-9 整体校验与镜像 | OK | 清测试缓存后 `go build ./...`、`go vet ./...`、`go test -race -count=1 ./...` 全部通过（store 89.3s，总计 112s），`gofmt -l .` 无输出；`scripts/build.sh` 更新镜像标签为 `keydock:dev-stage2a`，构建成功，镜像 13.9 MB（<25 MB），二进制 11,153,568 字节；容器冒烟：/api/v1/status 返回 200，日志出现两行「启动清理」INFO |
| 2026-12-12 19:43 | C2a-10 报告 | OK | 本文件与 `doc/tasks/stage2a_report.md` |
| 2026-12-12 19:52 | C2a-9 整体校验（复跑） | OK | 迁移增加「schema_migrations 仅有 version 列」兼容（检测 applied_at 后条件写入）并补测试；再次清缓存执行 build/vet/`go test -race -count=1 ./...` 全部通过（store 94.132s），`gofmt -l .` 为空；重跑 `scripts/build.sh` 成功，镜像仍 13.9 MB，二进制 11,157,664 字节；新镜像容器冒烟 status 200 且两行启动清理 INFO 正常 |
