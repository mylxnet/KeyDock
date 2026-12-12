# 阶段 2d 接口约定（编码与测试共同依据）

> 依据：`doc/DESIGN.md` 第 8 节（备份）、`doc/PROJECT.md` 第 5、6.5、6.6、7 节；已有阶段接口不变。签名变更须经 AWS Quick 确认。
> 所有接口需 Bearer + `X-KD-Device`，沿用 2b 通用规则。时间：Unix 毫秒；调度按 `cfg.TZ`（默认 Asia/Shanghai）。

## 1. 设置（settings 表键名固定）

| 键 | 取值 | 默认 |
|---|---|---|
| `backup.freq` | `off` / `day` / `week` / `month` | `day` |
| `backup.weekday` | `1`–`7`（周一=1） | `1` |
| `backup.monthday` | `1`–`28` | `1` |
| `backup.time` | `HH:MM`（24 小时） | `03:00` |
| `backup.keep` | `1`–`365` | `30` |
| `backup.dir` | 相对 `KD_ROOT` 的子目录，见第 3 节 | `backup` |
| `backup.last_at` / `backup.last_error` | 只读，最近一次自动备份时间 / 错误信息（成功后清空） | — |

- GET `/api/v1/settings/backup` → 200 `{freq,weekday,monthday,time,keep,dir,lastAt,lastError,nextAt}`（`nextAt` 为按当前设置计算的下次执行时间，`off` 时为 0）。
- PUT `/api/v1/settings/backup` 同字段（只读字段忽略）→ 200 同 GET。任一字段非法 → 400 `BAD_SETTING`，message 含字段名；`dir` 非法 → 400 `PATH_DENIED`；`dir` 不可写 → 400 `DIR_NOT_WRITABLE`（保存前用探测文件检查）。全部校验通过才写入（单事务）。

## 2. `keydock/internal/backup`

```go
type Kind string // "auto" | "manual" | "pre_restore" | "pre_change"
type Service struct{ /* store、root、Now、logger */ }
func New(st *store.Store, root string, now func() time.Time, log Logger) *Service
// Run 生成一份备份：VACUUM INTO <root>/<dir>/keydock-<kind>-YYYYMMDD-HHMMSS.db（重名加 -1、-2）；写 backups 表；返回文件名（不含目录）。
func (s *Service) Run(kind Kind) (file string, err error)
// Prune 仅清理 kind=auto：按 created_at 降序保留 keep 份，其余删除文件与记录；返回删除数。
func (s *Service) Prune(keep int) (int, error)
// NextAt 根据设置与 now 计算下次执行时刻（freq=off 返回零值）。month 与 monthday 超过当月天数时不会发生（monthday ≤ 28）。
func NextAt(freq string, weekday, monthday int, hhmm string, now time.Time, loc *time.Location) time.Time
// Scheduler：每分钟检查一次；到点（当前分钟 >= nextAt 且 last_at < nextAt）执行 Run(auto) + Prune；
// 失败写 backup.last_error 并记 ERROR 日志，成功清空 last_error、更新 last_at。同时每天 03:30 执行 PurgeDeleted(90) 与 PurgeExpiredSessions。
func (s *Service) StartScheduler(ctx context.Context) // 阻塞，调用方 go
func (s *Service) Tick(now time.Time) error          // 供测试直接调用一次检查
```
- 备份文件只放在设置的目录；`backups` 表的 `file` 存相对 root 的路径（如 `backup/keydock-auto-….db`）。
- 改备份目录后，旧目录中的文件保留且仍在列表中（按表记录），新备份写到新目录。

## 3. 目录浏览（备份目录选择器）

| 方法 路径 | 说明 |
|---|---|
| GET `/api/v1/fs/dirs?path=<相对路径>` | `path` 缺省为根；返回 200 `{path, parent, dirs:[{name, path, writable}]}`，只列目录、按名称排序、隐藏以 `.` 开头的 |
| POST `/api/v1/fs/mkdir` `{path}` | 创建目录（可多级）；已存在 409 `EXISTS`；200 `{path}` |

路径规则（两个接口和 `backup.dir` 共用一个校验函数 `SafeRel(root, rel string) (abs string, err error)`）：
- 必须是相对路径；`filepath.Clean` 后不得以 `..` 开头、不得为绝对路径、不得含 `\`、`:`、NUL；单段 ≤ 64 字符；总长 ≤ 255。
- 解析符号链接（`EvalSymlinks` 对已存在部分）后仍须在 root 内，否则 `PATH_DENIED`。
- **禁止 `data` 目录及其子目录**（数据库所在）作为备份目录，`fs/dirs` 中 `data` 显示 `writable:false`。

## 4. 备份列表、手动备份、导出、删除

| 方法 路径 | 说明 |
|---|---|
| GET `/api/v1/backups` | 200 `[{file, name, kind, size, createdAt, exists}]` createdAt 降序；`exists` 为文件是否仍在磁盘 |
| POST `/api/v1/backups` | 立即备份（kind=manual）→ 201 `{file}` |
| DELETE `/api/v1/backups/{name}` | 只允许删除 kind≠auto；auto → 409 `AUTO_PROTECTED`；不存在 404；同时删文件 |
| GET `/api/v1/backups/{name}/download` | 200 `application/octet-stream`，`Content-Disposition: attachment; filename="<name>"`（ASCII） |

`{name}` 为不含目录的文件名，必须匹配 `^keydock-(auto|manual|pre_restore|pre_change)-\d{8}-\d{6}(-\d+)?\.db$`，否则 400。

## 5. 恢复

| 方法 路径 | 说明 |
|---|---|
| POST `/api/v1/backups/{name}/restore` | 从列表中的备份恢复 |
| POST `/api/v1/restore/upload` | 请求体为备份文件原始字节（`Content-Type: application/octet-stream`，≤ 20 MB） |

共同流程（`func (s *Service) Restore(src string) error`，单独加全局互斥）：
1. 校验：SQLite 文件头 `SQLite format 3\x00`；能打开；`PRAGMA integrity_check` = ok；有 `vault` 表且 1 行；`schema_migrations` 最大版本 ≤ 当前程序支持的版本。不通过 → 400 `BAD_BACKUP`，message 说明原因，**当前库不受影响**。
2. `Run(pre_restore)` 备份当前库。
3. 关闭 store → 把源文件复制到 `data/keydock.db.restoring` → fsync → 删除 `-wal`、`-shm` → `rename` 覆盖 `keydock.db` → 重新 `Open`（会按需迁移并 `VerifySchema`）。
4. 任一步失败：若已 rename，则用第 2 步的 pre_restore 文件按同样方式回滚；返回 500 `RESTORE_FAILED`。
5. 成功：删除全部 sessions；200 `{restoredFrom, preRestore}`。之后所有设备需用**该备份对应的主密码**重新登录。
- 恢复进行中，其他所有 `/api/v1/*` 请求返回 503 `RESTORING`。
- 与 rekey 互斥：rekey 进行中恢复返回 423 `REKEY_IN_PROGRESS`。

## 6. 证书热加载间隔

阶段 0 已有；本阶段在 `test/test_backup.sh` 里用 `KD_CERT_CHECK=2s` 覆盖 T23。

## 7. 验收补充（2026-12-12，用户决定）

停机期间错过的计划备份：**服务启动时补做最近一次**——启动后首次 Tick 时，若最近一个计划时刻 dueAt 早于启动时刻、且 `backup.last_at < dueAt`，立即执行一次 `Run(auto)` + `Prune`，日志写「补做错过的自动备份」；只补最近一次，不追补更早的。于阶段 3 第一项（C3-0）实现。
