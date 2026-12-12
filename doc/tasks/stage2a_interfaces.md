# 阶段 2a 接口约定（编码与测试共同依据）

> 表结构以 `doc/PROJECT.md` 第 4 节为准；本文件给出精确签名。阶段 0/1 已有接口保持不变（`stage0_interfaces.md`、`stage1_interfaces.md`）。签名变更须经 AWS Quick 确认。
> 时间统一为 Unix 毫秒（int64）。所有「可注入时钟」参数类型为 `func() time.Time`。

## 1. `keydock/internal/store`：迁移到 schema 2

- `Open` 自动从 schema 1 迁移到 2（在 `schema_migrations` 记录），已是 2 时幂等；`SchemaVersion()` 返回 2。
- schema 2 新增 PROJECT.md 第 4 节其余 8 张表：`items`、`item_history`、`groups`、`never_save`、`devices`、`sessions`、`unlock_log`、`backups`，以及索引 `idx_items_server_at`；另加索引 `idx_history_item(item_id, replaced_at)`、`idx_unlock_device(device_id, at)`、`idx_sessions_device(device_id)`。
- 迁移在单个事务内完成；失败时回滚并返回错误，数据库保持 schema 1。

```go
type Options struct {
    Now func() time.Time // 默认 time.Now
}
func OpenWith(path string, opt Options) (*Store, error) // Open(path) 等价于 OpenWith(path, Options{})

// ---- 服务端单调游标 ----
// NextServerAt 返回严格递增的 server_at：max(Now().UnixMilli(), 上次值+1)；跨重启保持递增（存 settings 键 "server_at_last"）。
func (s *Store) NextServerAt() (int64, error)

// ---- settings ----
func (s *Store) GetSetting(key string) (value string, ok bool, err error)
func (s *Store) SetSetting(key, value string) error
func (s *Store) SetSettings(kv map[string]string) error // 单事务

// ---- vault（单行） ----
type Vault struct {
    KdfSalt []byte; KdfIter int; ServerSalt []byte; AuthHash []byte; WrappedVK string
    RkSalt []byte; RkAuthHash []byte; WrappedVKRk string
    VaultVersion int; CreatedAt int64
}
func (s *Store) GetVault() (*Vault, error)   // 不存在返回 (nil, ErrNotFound)
func (s *Store) PutVault(v *Vault) error     // 不存在则插入，存在则整行替换
var ErrNotFound = errors.New("store: not found")

// ---- items 与历史 ----
type Item struct {
    ID string; Cipher string; Rev int64; UpdatedAt int64; ServerAt int64
    Deleted bool; DeletedAt int64 // 未删除为 0
}
type HistoryEntry struct {
    ID int64; ItemID string; Cipher string; Rev int64; UpdatedAt int64; ReplacedAt int64
    Reason string // edit / conflict / import / restore / delete
}
const HistoryKeep = 10
func (s *Store) GetItem(id string) (*Item, error)          // 不存在 ErrNotFound
// PutItemWithHistory 单事务：若 old 非 nil，先把 old 写入历史（reason），再 upsert item；
// 写入后裁剪该 item 的历史到最近 HistoryKeep 条（按 replaced_at 降序、id 降序保留）。
// item.ServerAt 由本函数用 NextServerAt 赋值（调用方传入的值被忽略），返回写入后的 server_at。
func (s *Store) PutItemWithHistory(item Item, old *Item, reason string) (serverAt int64, err error)
// AddHistory 单独写一条历史（用于「来稿较旧」时保存来稿），同样裁剪到 10 条。
func (s *Store) AddHistory(h HistoryEntry) error
func (s *Store) ListHistory(itemID string) ([]HistoryEntry, error) // replaced_at 降序
func (s *Store) ItemsSince(since int64) ([]Item, error)           // server_at > since，升序，包含已删除
// PurgeDeleted 彻底删除 deleted=1 且 deleted_at <= Now()-days*24h 的条目及其历史，返回删除条目数。
func (s *Store) PurgeDeleted(days int) (int, error)
const DeletedKeepDays = 90

// ---- devices / unlock_log / sessions ----
type Device struct { ID, Name, Kind string; FirstAt, LastAt int64; LastIP string }
type UnlockLog struct { ID int64; DeviceID string; At int64; IP string; Result string } // ok / fail / offline
const UnlockKeep = 100
// TouchDevice：不存在则插入（FirstAt=LastAt=at），存在则只更新 LastAt、LastIP（Name 不变，除非原 Name 为空）。
func (s *Store) TouchDevice(d Device, at int64) error
func (s *Store) GetDevice(id string) (*Device, error)
func (s *Store) ListDevices() ([]Device, error)               // LastAt 降序
func (s *Store) RenameDevice(id, name string) error           // 不存在 ErrNotFound；name 去首尾空白后 1–30 字符，否则 ErrInvalid
// DeleteDevice 单事务删除设备、其全部 unlock_log 与 sessions。不存在 ErrNotFound。
func (s *Store) DeleteDevice(id string) error
// AddUnlock 写入后裁剪该设备记录到最近 UnlockKeep 条（按 at 降序、id 降序保留）。
func (s *Store) AddUnlock(l UnlockLog) (int64, error)
func (s *Store) ListUnlocks(deviceID string) ([]UnlockLog, error) // at 降序
func (s *Store) DeleteUnlock(id int64) error                   // 不存在 ErrNotFound
type Session struct { TokenHash []byte; DeviceID string; CreatedAt, ExpiresAt int64 }
func (s *Store) PutSession(x Session) error
func (s *Store) GetSession(tokenHash []byte) (*Session, error)  // 不存在或已过期（ExpiresAt <= Now）均 ErrNotFound
func (s *Store) DeleteSession(tokenHash []byte) error
func (s *Store) DeleteSessionsOfDevice(deviceID string) (int, error)
func (s *Store) DeleteAllSessions() (int, error)
func (s *Store) PurgeExpiredSessions() (int, error)
var ErrInvalid = errors.New("store: invalid argument")
```

约束：所有 ID、Reason、Result 参数为空串或不在允许取值内返回 `ErrInvalid`；所有 SQL 参数化；错误用 `fmt.Errorf("...: %w", err)` 包装，便于 `errors.Is`。

## 2. `keydock/internal/logx` 增强

- `New` 时立即执行一次 `Cleanup(14)`；跨天写入时自动切换文件并再执行一次 `Cleanup(14)`。
- 新增 `func Redact(s string) string`：把形如 `Authorization: Bearer xxx`、`"authKey":"xxx"`、`"cipher":"xxx"`、`"token":"xxx"`、`"wrappedVK":"xxx"` 的值替换为 `***`（键名大小写不敏感）；所有 `*f` 方法输出前都经过 `Redact`。
- 常量 `const KeepDays = 14`。

## 3. `keydock/internal/config` 增强

新增字段（均有默认值，非法值报错含变量名）：

| 字段 | 环境变量 | 默认 | 规则 |
|---|---|---|---|
| `TestPages bool` | `KD_TEST_PAGES` | false | 只接受 `""`、`0`、`1` |
| `TokenTTL time.Duration` | `KD_TOKEN_TTL` | `168h` | ≥ 1m |
| `TZ string` | `TZ` | `Asia/Shanghai` | `time.LoadLocation` 可加载 |

`main` 改为从 `cfg.TestPages` 读取（替换阶段 1 的 `os.Getenv`），并在启动时调用一次 `PurgeExpiredSessions` 与 `PurgeDeleted(DeletedKeepDays)`。

## 4. 阶段 1 遗留

`scripts/gen_userscript.sh` 生成的 `app/internal/userscript/embed/probe.user.js` 首行之前加两行：
```
// 由 scripts/gen_userscript.sh 生成，勿手改；源文件 userscript/probe.user.js
```
（一行注释即可）。`userscript.Raw()` 不受影响；测试断言首行为该注释、其余内容与源文件一致。
