# 阶段 0 接口约定（编码与测试共同依据）

> Go 模块路径：`keydock`（`app/go.mod` 中 `module keydock`），Go 版本：`go 1.22`（环境实际为 1.27.0，代码不得使用 1.22 之后的新语法/新标准库 API）。
> 测试 Agent 只依据本文件写测试。签名变更须经 AWS Quick 确认。

## 1. `keydock/internal/config`

```go
type Config struct {
    Root      string        // KD_ROOT，默认 "/kd"
    Listen    string        // KD_LISTEN，默认 ":10086"
    CertFile  string        // KD_CERT，默认 "/certs/fullchain.pem"
    KeyFile   string        // KD_KEY，默认 "/certs/privkey.pem"
    PublicURL string        // KD_PUBLIC_URL，默认 "https://nas.example.com:10086"
    LogLevel  string        // KD_LOG_LEVEL，默认 "INFO"，只允许 DEBUG/INFO/WARN/ERROR（不区分大小写，输出统一大写）
    CertCheck time.Duration // KD_CERT_CHECK，默认 6h，Go duration 格式；测试可设 "1s"
}
// Load 从 getenv 读取（可注入，便于测试）；非法值返回错误，错误信息含变量名。
func Load(getenv func(string) string) (Config, error)
func (c Config) DataDir() string // filepath.Join(Root, "data")
func (c Config) DBPath() string  // filepath.Join(Root, "data", "keydock.db")
```

## 2. `keydock/internal/store`

```go
type Store struct{ /* 内部 */ }
// Open 打开（不存在则创建）SQLite 文件，目录不存在时创建；启用 WAL 与 foreign_keys；
// 执行迁移到当前 schema；执行 PRAGMA integrity_check，失败返回 ErrCorrupt。
func Open(path string) (*Store, error)
func (s *Store) Close() error
func (s *Store) SchemaVersion() (int, error) // 阶段 0 为 1
func (s *Store) Ping() error
var ErrCorrupt = errors.New("store: database corrupt")
```
阶段 0 只建 PROJECT.md 第 4 节的 `vault` 与 `settings` 两张表，以及内部 `schema_migrations` 表；其余表后续阶段加。

## 3. `keydock/internal/tlsreload`

```go
type Reloader struct{ /* 内部 */ }
// New 立即加载一次证书，失败返回错误（启动应失败，不得降级 HTTP）。
func New(certFile, keyFile string, interval time.Duration, logf func(format string, a ...any)) (*Reloader, error)
// GetCertificate 供 tls.Config 使用，返回当前证书。
func (r *Reloader) GetCertificate(*tls.ClientHelloInfo) (*tls.Certificate, error)
// Start 启动后台检查：按 interval 比较证书与私钥文件的修改时间与大小，变化则重新加载；
// 重新加载失败时保留旧证书并调用 logf 记录 ERROR。ctx 取消后退出。
func (r *Reloader) Start(ctx context.Context) // 阻塞直到 ctx 取消；调用方须 go r.Start(ctx)（2026-12-12 验收补充）
// Check 立即检查一次（测试用），返回是否发生了重新加载。
func (r *Reloader) Check() (reloaded bool, err error)
```

## 4. `keydock/internal/api`

```go
type Deps struct {
    Version string
    Store   *store.Store
    Now     func() time.Time      // 可注入时钟
    Web     fs.FS                 // 后台静态文件（生产为 embed，测试可传 fstest.MapFS）
    UserJS  func() ([]byte, error) // 生成油猴脚本内容
}
func New(d Deps) http.Handler
```

阶段 0 路由与行为：

| 请求 | 响应 |
|---|---|
| `GET /api/v1/status` | 200，`Content-Type: application/json`，体 `{"inited":false,"version":"<Version>","serverTime":<Now().UnixMilli()>,"sess":"new"|"kept"}`；`inited` 为 vault 表有行时 true；请求不带 `kd_sess` cookie 时下发 `Set-Cookie: kd_sess=<随机>; Path=/; Secure; HttpOnly; SameSite=None`（无 Expires），`sess`=new，带 cookie 时 `sess`=kept（2026-12-12 验收补充） |
| `GET /` | 200，返回 `Web` 中的 `index.html` |
| `GET /app.css`、`/app.js`、`/icon.svg` | 200，`Web` 中的同名静态文件（CSP 禁止内联，故拆分；2026-12-12 验收补充） |
| `GET /keydock.user.js` | 200，`Content-Type: application/javascript; charset=utf-8`，体为 `UserJS()` |
| `GET /keydock.meta.js` | 200，只含 `// ==UserScript==` 到 `// ==/UserScript==` 的元数据块 |
| 其他 `/api/` 路径 | 404，体 `{"error":{"code":"NOT_FOUND","message":"..."}}` |
| `/api/v1/status` 用非 GET 方法 | 405，体 `{"error":{"code":"METHOD_NOT_ALLOWED","message":"..."}}` |

所有响应带安全头：`Content-Security-Policy: default-src 'self'; frame-ancestors 'none'`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Strict-Transport-Security: max-age=31536000`。

## 5. `keydock/internal/logx`

```go
// New 输出到 w（stdout）以及 dir 下按天的 keydock-YYYY-MM-DD.log；now 可注入；level 为最低级别。
func New(w io.Writer, dir string, level string, now func() time.Time) (*Logger, error)
func (l *Logger) Debugf/Infof/Warnf/Errorf(format string, a ...any)
func (l *Logger) Cleanup(keepDays int) error // 删除 dir 中早于 keepDays 天的 keydock-*.log
func (l *Logger) Close() error
```
行格式：`2026-12-12T17:35:00+08:00 INFO  <消息>`（级别左对齐占 5 位）。

## 6. 可执行程序 `keydock/cmd/keydock`

- 版本号由 `-ldflags "-X main.version=<VERSION>"` 注入，未注入时为 `dev`。
- `keydock -version` 打印版本后退出码 0。
- 证书加载失败时退出码非 0，stderr 含证书路径。
