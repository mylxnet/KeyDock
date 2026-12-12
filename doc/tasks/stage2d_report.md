# 阶段 2d 编码报告

> 依据：`doc/tasks/stage2d.md`、`doc/tasks/stage2d_interfaces.md`、`doc/tasks/RULES.md`。
> 基线提交：`0b748fd`。本报告写完后不再修改任何文件。

## 1. 做了什么（按任务编号）

- **C2d-1 SafeRel**：在 `internal/backup` 实现 `SafeRel(root, rel)`。校验相对路径、`filepath.Clean` 后不以 `..` 开头、非绝对路径、不含 `\`/`:`/NUL、单段 ≤64、总长 ≤255；对已存在部分 `EvalSymlinks`，解析后仍须在 root 内；禁止 `data` 及其子目录（含大小写与符号链接指向 `data`）。错误包装 `ErrPathDenied`。
- **C2d-2 backup.Run/Prune/NextAt**：`Run` 用 `VACUUM INTO` 在设置的目录生成 `keydock-<kind>-YYYYMMDD-HHMMSS.db`，重名追加 `-1`/`-2`，`backups.file` 写相对 root 的路径，返回不含目录的文件名；`Prune` 仅清理 `auto`，按 `created_at` 降序保留 keep 份；`NextAt` 支持 off/day/week/month、跨月跨年、Asia/Shanghai 时区换算，严格晚于 now。新增存储方法 `ListBackups/GetBackup/DeleteBackup`。
- **C2d-3 调度器 Tick**：每分钟检查；以最近一次计划点判断到点，`last_at < 计划点` 才执行；同一分钟不重复；`Run(auto)+Prune` 失败写 `backup.last_error` 并记 ERROR，成功清空；每天本地 03:30 后执行一次 `PurgeDeleted(90)` 与 `PurgeExpiredSessions`。`StartScheduler(ctx)` 启动即检查一次后按分钟循环。
- **C2d-4 备份设置接口**：`GET/PUT /api/v1/settings/backup`，默认值 day/1/1/03:00/30/backup；字段非法 400 `BAD_SETTING`（message 含 `backup.<字段>`）；dir 非法 400 `PATH_DENIED`；dir 用探测文件检查，不可写 400 `DIR_NOT_WRITABLE`；全部字段校验通过后 `SetSettings` 单事务写入；返回包含 `nextAt`（off 为 0）。
- **C2d-5 目录浏览接口**：`GET /api/v1/fs/dirs` 返回 `{path,parent,dirs:[{name,path,writable}]}`，隐藏 `.` 开头目录、按名称排序、`data` 显示 `writable:false`；`POST /api/v1/fs/mkdir` 支持多级，已存在 409 `EXISTS`，空/根路径 400 `PATH_DENIED`。
- **C2d-6 备份列表 / 手动 / 删除 / 下载**：`GET /api/v1/backups` 按 `createdAt` 降序返回 `{file,name,kind,size,createdAt,exists}`；`POST` 生成 manual 并返回 201；`DELETE` 校验文件名，auto 409 `AUTO_PROTECTED`，不存在 404，同时删文件与记录；`download` 返回 `application/octet-stream` 与 `attachment; filename="<name>"`。含 `/` 的编码路径统一按非法文件名返回 400。
- **C2d-7 恢复**：`backup.Restore(src)` 校验 SQLite 头、可打开、`integrity_check=ok`、`vault` 恰 1 行、`schema_migrations` 最大版本 ≤ 当前 2；不通过返回 400 `BAD_BACKUP` 且不改当前库。通过后先生成 `pre_restore`，关闭 store → 复制到 `.restoring` → fsync → 删除 `-wal/-shm` → rename → 重新打开（迁移 + `VerifySchema`）；rename 后失败用 pre_restore 回滚；成功清空 sessions、补写 pre_restore 记录（快照本身不含该记录），回滚后也补写。恢复中其他 `/api/v1/*` 返回 503 `RESTORING`；rekey 进行中返回 423 `REKEY_IN_PROGRESS`。上传接口限 20 MB。
- **C2d-8 main 与 rekey**：main 创建 `backup.Service`、按 `cfg.TZ` 设置调度时区并 `go StartScheduler(ctx)`；rekey begin 改为 `backup.Run(pre_change)`，删除 2c 中自带的 `VACUUM`/`AddBackup`/`uniqueBackupPath` 代码，commit 不再重复写备份记录（行为与文件位置保持兼容，`test_sync.sh` 通过）。
- **C2d-9 端到端脚本**：新增 `test/test_backup.sh`，覆盖任务列出的全部步骤，并以 `KD_CERT_CHECK=2s` 验证证书热加载。
- **C2d-10 整体校验**：gofmt / 清缓存 build / vet / `-race -count=1` / 镜像 / 三个脚本，结果见第 3 节。

## 2. 文件清单

新增：

| 文件 | 说明 |
|---|---|
| `app/internal/backup/safe_rel.go` | SafeRel 与路径规则 |
| `app/internal/backup/backup.go` | Kind、Settings、Run、Prune、NextAt、PathFor |
| `app/internal/backup/scheduler.go` | StartScheduler、Tick、每日清理 |
| `app/internal/backup/restore.go` | 备份校验、恢复、回滚、pre_restore 记录 |
| `app/internal/backup/safe_rel_test.go` | SafeRel 表驱动测试 |
| `app/internal/backup/backup_test.go` | NextAt、Run、Prune 测试 |
| `app/internal/backup/scheduler_test.go` | Tick、失败/恢复、03:30 清理测试 |
| `app/internal/backup/restore_test.go` | 恢复成功、pre_change 恢复、坏备份、回滚测试 |
| `app/internal/store/backups.go` | 备份表 List/Get/Delete |
| `app/internal/store/reopen.go` | Reopen、ReplaceFrom、copyFileSync |
| `app/internal/api/backup_api.go` | 设置、目录、备份、恢复接口 |
| `app/internal/api/backup_api_test.go` | 接口层单元测试 |
| `test/test_backup.sh` | 阶段 2d 端到端脚本 |
| `doc/tasks/stage2d_progress.md` | 逐模块进度 |

修改：

| 文件 | 说明 |
|---|---|
| `app/internal/api/api.go` | Deps.Backup、restoring 标志、自动创建备份服务 |
| `app/internal/api/api_v1.go` | 新路由、恢复中 503、backups 子路径分发 |
| `app/internal/api/sync_api.go` | rekey 改用 backup.Run、删除旧 VACUUM 辅助、认证顺序调整 |
| `app/internal/store/store.go` | `CurrentSchemaVersion`、抽出 `openRaw` |
| `app/cmd/keydock/main.go` | 创建备份服务、注入 cfg.TZ、启动调度器 |

## 3. 命令与真实输出摘要

```text
$ cd app && gofmt -l .
（无输出）
$ go clean -cache
$ go build ./...
（无输出）
$ go vet ./...
（无输出）
CLEAN_BUILD_VET_OK
```

```text
$ go test -race -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	29.267s
ok  	keydock/internal/auth	8.064s
ok  	keydock/internal/backup	17.671s
ok  	keydock/internal/config	1.020s
ok  	keydock/internal/logx	1.028s
ok  	keydock/internal/store	155.712s
ok  	keydock/internal/sync	1.023s
ok  	keydock/internal/tlsreload	1.051s
ok  	keydock/internal/userscript	1.023s
?   	keydock/web	[no test files]
```

```text
$ docker build --platform linux/amd64 --build-arg GOPROXY=... -t keydock:dev-stage2d .
#16 naming to docker.io/library/keydock:dev-stage2d ... done
$ docker image inspect keydock:dev-stage2d --format 'image={{.Id}} size={{.Size}}'
image=sha256:726167fef8c42839f78879ecb52208d5739fedcce7282e49ca2ac9109a29f1bf size=14565319
```

三个脚本最后一行（完整日志在 `$HOME/build/keydock/logs/stage2d_test_*.log`）：

```text
test_api.sh:
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all

test_sync.sh:
  ✓ pre_change 备份存在且可被 SQLite 打开（items=3）
  ✓ 主库 vault_version=2，sessions=2（仅 commit 新令牌与随后新主密码登录的令牌）
==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据

test_backup.sh:
==> 证书热加载（KD_CERT_CHECK=2s）
  ✓ 证书指纹已变化（sha256 Fingerprint=2F:F4:...:D7:A2）
==> 全部通过：手动备份 → 恢复回滚数据 → 旧令牌 401 → 上传坏文件 → 目录越界 → bk2 备份 → auto 保护 → 证书热加载
```

另：测试 Agent 的 `test_codebuddy/go/backuppkg`（S2d-T01/T02/T03）全部通过；`TestS2dT04/T05` 通过。`TestS2dT06*` 4 个用例因测试侧使用 6 位 id（如 `bad-01`）被 push 以 `BAD_ID` 拒绝，详见第 5、7 节。

## 4. 统计

- 编码模块 5 个（C2d-1、C2d-2、C2d-3、C2d-4..7、C2d-8）：首次 `go build` 通过 3 个；C2d-2 因未使用变量、C2d-8 因未使用 import 首次失败，均为编译期小问题，修正后通过，无逻辑返工。
- 单元测试：`app` 模块 98 个 `Test` 函数在 `-race -count=1` 下全部通过（98/98）。
- 端到端脚本：`test_api.sh`、`test_sync.sh`、`test_backup.sh` 均通过（3/3）。

## 5. 问题

1. **恢复成功后 pre_restore 记录丢失风险**：恢复前快照由 `VACUUM INTO` 生成，早于 `pre_restore` 记录写入，替换数据库后该记录不在新库中。处理：恢复成功后与回滚成功后均调用 `recordPreRestore` 补写记录，保证列表可见。
2. **回滚路径**：`ReplaceFrom` 返回 `renamed`；rename 后重新打开失败时用 pre_restore 文件再走一次同样的复制/rename/reopen，并补写 pre_restore 记录。新增单测 `TestRestoreRollbackOnSchemaMismatch`（删除 items 表，能过恢复前校验但过不了 `VerifySchema`），验证数据不丢。
3. **rekey 备份改造**：`backup.Run(pre_change)` 已在 begin 阶段写记录，commit 不再重复写（原 commit 的 upsert 会把 size 覆盖为 0）。`test_sync.sh` 校验 pre_change 文件、记录与 SQLite 可打开，通过。
4. **调度补跑策略**：Tick 将早于服务启动时刻的计划点视为停机期间错过，不补跑（避免每次启动立即生成备份）。到点判断使用“最近一次计划点”，同一分钟只执行一次。
5. **测试用例 id 长度冲突（测试侧）**：`TestS2dT06*` 推入 `bad-01`、`rst-01` 等 6 位 id，被 `sync/push` 以 `BAD_ID` 拒绝，导致恢复流程未进入。2c 接口第 23 行明确 id 为 8–64 位，编码侧未放宽限制；`app` 自带测试与端到端脚本使用合规 id，恢复路径正常。
6. **一次全量运行中 `TestS2dT05BackupsListAndDelete` 的顺序断言失败**：两次备份的实际墙钟时间相差约 60 秒（环境时钟回跳），列表按 `createdAt DESC` 返回，测试却以变量 `second` 为“最新”；单独重跑与后续全量运行均通过。排序实现符合接口。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. 调度器对停机期间错过的计划点不补跑（保守实现）。若希望启动后补做最近一次错过的备份，请确认，我再调整。
2. 测试 Agent 的 S2d-T06 使用 6 位 id 与 2c 接口“8–64 位”冲突；编码侧按接口保留限制，最终归属请 AWS Quick 判定。
