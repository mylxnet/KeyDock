# 阶段 2a 编码报告

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash） · 基线：`58effea` · 完成时间：2026-12-12 19:52
> 依据：`doc/tasks/stage2a.md`、`doc/tasks/stage2a_interfaces.md`、`doc/PROJECT.md` 第 4 节

## 1. 做了什么（按任务编号）

- **C2a-1 遗留修复**：`scripts/gen_userscript.sh` 改为在生成副本首行写
  `// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js`，其后内容与
  `userscript/probe.user.js` 逐字节一致（原先的「元数据块之后插入标记」做法已删除）。已重新生成
  `app/internal/userscript/embed/probe.user.js`；`userscript` 包测试改为断言首行注释与其余内容一致。
- **C2a-2 迁移到 schema 2**：新增 `Options{Now func() time.Time}` 与 `OpenWith(path, Options)`；
  `Open(path)` 等价于 `Options{}`。迁移在单个事务内执行，`schema_migrations` 记录 1、2；
  新增 `items`、`item_history`、`groups`、`never_save`、`devices`、`sessions`、`unlock_log`、`backups`
  8 张表及 `idx_items_server_at`、`idx_history_item(item_id, replaced_at)`、
  `idx_unlock_device(device_id, at)`、`idx_sessions_device(device_id)` 4 个索引；失败整事务回滚。
  测试用手工 `database/sql` + `modernc.org/sqlite` 构造 schema 1 库（含 vault/settings 旧数据）验证升级且数据保留。
  迁移时检测 `schema_migrations` 是否含 `applied_at` 列，兼容仅有 `version` 列的旧库（本项目阶段 1 的库含 `applied_at`）。
- **C2a-3 settings / vault / NextServerAt**：`GetSetting`/`SetSetting`/`SetSettings`（单事务）；
  `GetVault`（不存在 `ErrNotFound`）/`PutVault`（整行 upsert）；`NextServerAt` 在事务内按
  `max(Now().UnixMilli(), 上次值+1)` 分配并持久化到 settings 键 `server_at_last`，内部使用
  `nextServerAt(tx)` 避免单连接数据库上的嵌套获取连接死锁。测试覆盖时钟回拨、同毫秒 1000 次调用、Close 后重新 Open 仍递增。
- **C2a-4 items 与历史**：`GetItem`、`PutItemWithHistory`（事务内写 old 历史 → upsert → 裁剪，
  `server_at` 由函数分配、忽略调用方传入值）、`AddHistory`、`ListHistory`（`replaced_at` 降序）、
  `ItemsSince`（`server_at > since`、升序、含已删除）、`PurgeDeleted`（`deleted_at <= Now()-days*24h`，
  连带删除历史）。测试覆盖首次无历史、15 次写入保留最近 10 条、AddHistory 裁剪、ItemsSince 等于边界、
  PurgeDeleted 89/90 天边界与历史连带删除、`ErrNotFound`/`ErrInvalid`。
- **C2a-5 devices / unlock_log / sessions**：`TouchDevice`（存在时只更新 LastAt/LastIP，Name 仅在原名为空时补写）、
  `GetDevice`、`ListDevices`（LastAt 降序）、`RenameDevice`（trim 后 1–30 字符，否则 `ErrInvalid`）、
  `DeleteDevice`（事务级联删除设备、解锁记录、令牌）；`AddUnlock`（裁剪到 100 条）、`ListUnlocks`、
  `DeleteUnlock`；`PutSession`、`GetSession`（过期 `ExpiresAt <= Now` 返回 `ErrNotFound`）、
  `DeleteSession`、`DeleteSessionsOfDevice`、`DeleteAllSessions`、`PurgeExpiredSessions`。
- **C2a-6 config 增强**：新增 `TestPages`（`KD_TEST_PAGES`，仅 `""`/`0`/`1`）、`TokenTTL`
  （`KD_TOKEN_TTL`，默认 168h，≥1m）、`TZ`（默认 `Asia/Shanghai`，`time.LoadLocation` 校验）；
  非法值错误信息均含变量名。
- **C2a-7 logx 增强**：新增 `Redact`（`Authorization: Bearer`、`authKey`、`cipher`、`token`、
  `wrappedVK` 五种形式，键名大小写不敏感）与 `KeepDays = 14`；所有 `*f` 输出前脱敏；`New` 时立即
  `Cleanup(14)`，跨天切换文件后再清理一次；`Cleanup` 重构为单次持锁 + `cleanupLocked`，避免 logf 内调用重入死锁。
- **C2a-8 main 调整**：`testPages` 改读 `cfg.TestPages`（替换阶段 1 的 `os.Getenv`）；
  `store.Open` 后调用 `PurgeExpiredSessions()` 与 `PurgeDeleted(store.DeletedKeepDays)`，
  成功写 INFO（含条数），失败写 WARN。
- **C2a-9 整体校验**：清测试缓存后 build / vet / `go test -race` / `gofmt -l` 全部通过；
  `scripts/build.sh` 镜像标签改为 `keydock:dev-stage2a`，构建成功（13.9 MB），并做容器冒烟。
- **C2a-10 报告**：逐模块记录 `doc/tasks/stage2a_progress.md`，最后写本报告。

## 2. 文件清单

新增：

| 文件 | 说明 |
|---|---|
| `app/internal/store/settings.go` | settings / vault / NextServerAt |
| `app/internal/store/settings_test.go` | 对应测试 |
| `app/internal/store/items.go` | items 与历史、PurgeDeleted |
| `app/internal/store/items_test.go` | 对应测试 |
| `app/internal/store/devices.go` | devices / unlock_log |
| `app/internal/store/devices_test.go` | 对应测试 |
| `app/internal/store/sessions.go` | sessions |
| `app/internal/store/sessions_test.go` | 对应测试 |
| `doc/tasks/stage2a_progress.md` | 逐模块进度 |
| `doc/tasks/stage2a_report.md` | 本报告 |

修改：

| 文件 | 说明 |
|---|---|
| `app/internal/store/store.go` | `Options`/`OpenWith`、schema 2 迁移、`ErrNotFound`/`ErrInvalid`、注入时钟 |
| `app/internal/store/store_test.go` | SchemaVersion 断言 2、11 张表与 4 索引、schema 1 升级测试 |
| `app/internal/config/config.go` / `config_test.go` | 三个新配置项与测试 |
| `app/internal/logx/logx.go` / `logx_test.go` | Redact、KeepDays、启动/跨天清理与测试 |
| `app/cmd/keydock/main.go` | `cfg.TestPages`、启动清理与 INFO 日志 |
| `app/internal/userscript/userscript_test.go` | 首行生成注释断言 |
| `app/internal/userscript/embed/probe.user.js` | 重新生成（首行为注释） |
| `scripts/gen_userscript.sh` | 首行注释 |
| `scripts/build.sh` | 镜像标签 `keydock:dev-stage2a`（可用 `KEYDOCK_IMAGE` 覆盖） |

注：工作区中 `scripts/agent_status.sh`、`doc/tasks/STATUS.md`、`test_codebuddy/*` 的改动由 AWS Quick 启动脚本与测试 Agent 产生，本次未触碰。

## 3. 命令与真实输出摘要

环境前缀：`GOPATH=$HOME/build/keydock/gopath GOCACHE=$HOME/build/keydock/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`。

```
$ go clean -testcache && go build ./... && go vet ./... && gofmt -l .
（三条命令均无输出，gofmt 无差异）

$ go test -race -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	7.008s
ok  	keydock/internal/config	1.025s
ok  	keydock/internal/logx	1.041s
ok  	keydock/internal/store	94.132s
ok  	keydock/internal/tlsreload	1.043s
ok  	keydock/internal/userscript	1.013s
?   	keydock/web	[no test files]
real	0m33.374s
```

`scripts/build.sh`（日志 `$HOME/build/keydock/logs/build-stage2a.log`，最后一次复跑）关键行：

```
==> go test ./...
ok  	keydock/internal/api	5.445s
ok  	keydock/internal/config	0.006s
ok  	keydock/internal/logx	0.009s
ok  	keydock/internal/store	119.351s
ok  	keydock/internal/tlsreload	0.018s
ok  	keydock/internal/userscript	0.008s
==> go build (linux/amd64, CGO_ENABLED=0)
==> docker build --platform linux/amd64 -t keydock:dev-stage2a .
==> 完成：/root/build/keydock/out/keydock，镜像 keydock:dev-stage2a
```

```
$ docker images --format '{{.Repository}}:{{.Tag}} {{.Size}}' | grep keydock
keydock:dev-stage2a 13.9MB
keydock:dev-stage1 13.8MB
```

容器冒烟（临时证书与数据目录在 `$HOME/build/keydock/tmp/`，用后已删除）：

```
$ curl -sk https://127.0.0.1:18443/api/v1/status
{"inited":false,"serverTime":1797076280413,"sess":"new","version":"1.0.0"}

$ docker logs kd-stage2a-smoke
2026-12-12T19:51:17+08:00 INFO  启动清理：过期令牌 0 条
2026-12-12T19:51:17+08:00 INFO  启动清理：删除满 90 天的条目 0 条
2026-12-12T19:51:17+08:00 INFO  油猴脚本已打包: 5804 字节
2026-12-12T19:51:17+08:00 INFO  密钥坞启动: version=1.0.0 listen=:10086 root=/kd
```

## 4. 统计

- 首次编译通过模块数：**8 / 8**（userscript、store 迁移、settings/vault、items、devices/sessions、
  config、logx、main；每模块完成即 `go build ./...` + `go vet ./...`，均首次通过）。
- 测试通过数：**58 / 58** 个 Go 测试函数（`go test -race -count=1 ./...` 全部包 ok；其中 store 24、
  config 8、logx 9、userscript 3、api 9、tlsreload 5）。本阶段新增测试函数 25 个（store 18、config 3、logx 4），
  另修改 userscript 测试 1 个。
- 镜像：`keydock:dev-stage2a` **13.9 MB**（< 25 MB）。

## 5. 问题

1. **store 测试耗时偏长（约 90 秒）**：现象为 `TestNextServerAtMonotonic` 的 1000 次同毫秒调用每次都是一次事务提交，
   在 `/mnt/e`（WSL DrvFS）上单次 fsync 约 60ms。根因是文件系统同步写开销，不是实现错误。
   处理：保持 WAL 默认 `synchronous=FULL`（数据安全优先），未通过降低同步级别换速度；测试如实保留。
2. **自测断言两次失败后修正测试**：`TestItemsSince` 原假设删除后的 i2 仍排在第 2 位、且 `ats[2]` 是最大 server_at；
   实际 i2 软删除是一次新写入，server_at 最大。根因是测试对顺序的假设错误，实现行为符合接口（upsert 重新分配 server_at）。
   处理：改为按 ID 查找删除项，并用返回结果中的最大 server_at 做「等于 since 不返回」边界断言。
3. **容器冒烟首次启动失败**：`open /certs/privkey.pem: permission denied`。根因是宿主 `openssl` 生成的私钥权限 600、
   属主 root，容器以 UID 10001 运行。处理：测试临时证书 `chmod 644` 后启动成功；仅测试环境问题，未改代码。
4. **迁移对 `schema_migrations` 结构的假设过强**：初版迁移记录时固定写入 `(version, applied_at)`，遇到只有
   `version` 列的 schema 1 库会失败。根因是 `schema_migrations` 的列未在接口中约定。处理：迁移事务内用
   `PRAGMA table_info` 检测 `applied_at` 是否存在，存在则写两列、否则只写 `version`；新增
   `TestOpenMigratesFromMinimalMigrations` 覆盖该形态。本项目阶段 1 的真实库含 `applied_at`，两种形态均已验证。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. `PutItemWithHistory` 在 `old == nil`（首次写入）时，接口第 1 节「所有 Reason 参数为空串返回 ErrInvalid」是否也应适用？
   目前按最保守的字面理解**始终校验** reason，首次写入也必须传 `edit`/`import` 等合法值。若希望首次写入允许空 reason，请确认后调整。
2. `vault.schema_version` 列的取值接口未说明。当前 `PutVault` 写入当前 schema 版本（2），`GetVault` 不返回该列。
   如需保留原值或另有语义，请确认。
3. `TZ` 已加入配置并校验，但本阶段接口只要求 main 读取 `TestPages` 与启动清理，未在 main 中设置 `time.Local`；
   默认依赖容器 `ENV TZ=Asia/Shanghai`。是否需要在启动时用 `cfg.TZ` 覆盖 `time.Local`，请确认（倾向留到备份调度阶段处理）。
