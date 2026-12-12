# 阶段 2b 接口约定（编码与测试共同依据）

> 依据：`doc/PROJECT.md` 第 3 节（加密）、第 5 节（接口）、第 7 节（安全）；`stage2a_interfaces.md`（store）。签名变更须经 AWS Quick 确认。
> 时间：Unix 毫秒。所有二进制字段在 JSON 中用标准 Base64。可注入点：`Now func() time.Time`、`Rand io.Reader`。

## 0. 迁移缺陷修复（D-2a-AQ1，最先做）

- schema 2 迁移中的建表 / 建索引语句**去掉 `IF NOT EXISTS`**：已存在同名对象即失败 → 整个迁移事务回滚，数据库保持原 schema，`Open` 返回包装 `ErrMigrate` 的错误。
- schema 1 的初次建表（全新库）同样不用 `IF NOT EXISTS`，以 `schema_migrations` 为准判断是否需要执行。
- 新增 `func (s *Store) VerifySchema() error`：按期望列名逐表核对（`PRAGMA table_info`，列名集合须完全一致），不符返回包装 `ErrSchemaMismatch` 的错误，信息含表名与差异。`Open` 迁移后自动调用。
- `main`：`Open` 返回上述两种错误时退出码非 0，stderr 含「数据库结构异常，请从备份恢复」。
```go
var ErrMigrate = errors.New("store: migration failed")
var ErrSchemaMismatch = errors.New("store: schema mismatch")
```

## 1. `keydock/internal/auth`

```go
type Config struct {
    Now        func() time.Time
    Rand       io.Reader      // 默认 crypto/rand.Reader
    TokenTTL   time.Duration  // 默认 168h
    FailLimit  int            // 默认 5：同一 IP 连续失败次数
    LockFor    time.Duration  // 默认 15m
    GlobalPerMin int          // 默认 20：全局每分钟登录尝试（成功 + 失败）
}
type Service struct{ /* store、配置、内存计数 */ }
func New(st *store.Store, c Config) *Service

// 令牌：32 字节随机，返回给客户端 Base64URL（无填充）；库中存 SHA-256。
func (s *Service) Issue(deviceID string) (token string, expiresAt int64, err error)
// Verify：令牌有效则返回设备 ID，并把该设备 LastAt 更新为 Now；无效 / 过期 ErrUnauthorized。
func (s *Service) Verify(token string, ip string) (deviceID string, err error)
func (s *Service) Refresh(token string) (newToken string, expiresAt int64, err error) // 旧令牌立即作废
func (s *Service) Revoke(token string) error

// 登录凭证：authHash = SHA256(server_salt ‖ authKey)，常数时间比较。
// CheckLogin 先做限流：IP 锁定中 → ErrLocked（RetryAfter 为剩余时间）；全局超限 → ErrRateLimited。
// 失败计数在成功后清零；限流与锁定为内存状态，重启清零。
func (s *Service) CheckLogin(ip string, authKey []byte) error   // 成功 nil；错误 ErrAuthFailed
func (s *Service) CheckRecovery(ip string, rkAuth []byte) error  // 同上，对比 rk_auth_hash，共用限流计数
type LockedError struct{ RetryAfter time.Duration }               // errors.As 可取
var ( ErrUnauthorized, ErrAuthFailed, ErrLocked, ErrRateLimited, ErrNotInited, ErrAlreadyInited error )
```

## 2. HTTP 接口（`keydock/internal/api`，前缀 `/api/v1`）

通用：
- 请求头 `X-KD-Device`：设备 ID，22–64 位 `[A-Za-z0-9_-]`；登录、恢复、初始化必须带，缺失或非法 → 400 `BAD_DEVICE`。
- 请求体 `Content-Type: application/json`，最大 1 MB（超出 413 `TOO_LARGE`），未知字段忽略，必填缺失 → 400 `BAD_REQUEST`。
- 认证接口：`Authorization: Bearer <token>`，无效 → 401 `UNAUTHORIZED`。
- 客户端 IP：取 `RemoteAddr` 的主机部分（不信任 `X-Forwarded-For`）。
- 错误体沿用 `{"error":{"code","message"}}`；`LOCKED` 另带 `"retryAfter":<秒>` 并设响应头 `Retry-After`。

| 方法 路径 | 认证 | 请求体 | 成功响应 | 主要错误 |
|---|---|---|---|---|
| POST `/init` | 否 | `{kdfSalt, kdfIter, authKey, wrappedVK, rkSalt, rkAuth, wrappedVKRk, deviceName}` | 201 `{token, expiresAt}`；写 vault（server_salt 随机 16 字节）、设备、unlock_log(ok) | 409 `ALREADY_INITED`；400（salt 非 16 字节、iter < 100000、authKey/rkAuth 非 32 字节、wrappedVK 非合法密文 JSON） |
| GET `/prelogin` | 否 | — | 200 `{kdfSalt, kdfIter}` | 404 `NOT_INITED` |
| POST `/login` | 否 | `{authKey, deviceName}` | 200 `{token, expiresAt, wrappedVK}`；TouchDevice + unlock_log(ok) | 401 `AUTH_FAILED`（写 unlock_log(fail)）；429 `LOCKED` / `RATE_LIMITED`；404 `NOT_INITED` |
| GET `/recover/prelogin` | 否 | — | 200 `{rkSalt, kdfIter}` | 404 `NOT_INITED` |
| POST `/recover` | 否 | `{rkAuth, kdfSalt, authKey, wrappedVK, rkSalt, rkAuthNew, wrappedVKRk, deviceName}` | 200 `{token, expiresAt}`；校验旧 rkAuth 后**单事务**替换主密码与恢复密钥相关字段、`vault_version+1`、**吊销全部令牌**后为本设备签发新令牌、unlock_log(ok) | 401 `AUTH_FAILED`（unlock_log(fail)）；429 |
| POST `/token/refresh` | 是 | — | 200 `{token, expiresAt}` | 401 |
| POST `/logout` | 是 | — | 204 | 401 |
| POST `/sessions/revoke-all` | 是 | — | 200 `{revoked:<n>}`（含当前令牌） | 401 |
| GET `/devices` | 是 | — | 200 `[{id,name,kind,firstAt,lastAt,lastIp,loggedIn,failCount}]`（`loggedIn`=有未过期令牌；`failCount`=该设备 unlock_log 中 fail 条数） | 401 |
| PATCH `/devices/{id}` | 是 | `{name}` | 200 设备对象 | 400 `BAD_NAME`（1–30 字符）；404 |
| DELETE `/devices/{id}` | 是 | — | 204；删除设备、记录、令牌（可删当前设备，之后当前令牌失效） | 404 |
| GET `/devices/{id}/unlocks` | 是 | — | 200 `[{id,at,ip,result}]` at 降序 | 404 |
| DELETE `/unlocks/{id}` | 是 | — | 204 | 404 |
| POST `/unlocks/offline` | 是 | `{items:[{at}]}`（≤ 100 条，at 不得晚于 Now+5min） | 200 `{added:<n>}`；以当前设备、ip=`—`、result=offline 写入 | 400 |

`deviceName` 为空时默认 `"未命名设备"`；`kind` 由 `User-Agent` 粗判：含 `Edg/`→`Edge`、`Firefox/`→`Firefox`、`Chrome/`→`Chrome`，否则 `Other`（仅新设备时写入）。

`/api/v1/status` 增加 `"inited"` 随 vault 真实变化（阶段 0 已有）。

## 3. 安全要求（测试会断言）

- 任何响应、日志中不得出现 authKey、rkAuth、token 原文、auth_hash。
- 认证失败与「设备 / 令牌不存在」返回同样的 401，不区分原因。
- 锁定判断在密码比较**之前**：锁定期间即使凭证正确也返回 429。
