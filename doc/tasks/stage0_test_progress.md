# 阶段 0 测试进度（第 1 次运行）

- 时间：2026-12-12
- Agent：测试 Agent（CodeBuddy / deepseek-v4.1-flash）
- 依据：`doc/tasks/stage0_interfaces.md`、`doc/tasks/stage0.md`（S0-T01～S0-T06）、`doc/PROJECT.md` 第 2、4、12 节
- 边界：未查看 `app/` 下任何实现与编码 Agent 的单元测试，只按接口签名写黑盒测试

## 文件清单（新增）

| 文件 | 说明 |
|---|---|
| `test_codebuddy/go/go.mod` | 独立模块 `keydock/test`，`replace keydock => ../../app`（模块路径须在 `keydock/` 下才能导入 internal 包） |
| `test_codebuddy/go/helpers_test.go` | 临时目录（默认 `$HOME/build/keydock-test/tmp`）、写文件、并发安全 logf 捕获 |
| `test_codebuddy/go/config_test.go` | S0-T01 |
| `test_codebuddy/go/store_test.go` | S0-T02 |
| `test_codebuddy/go/logx_test.go` | S0-T03 |
| `test_codebuddy/go/tlsreload_test.go` | S0-T04（证书由测试内 Go 代码生成到临时目录） |
| `test_codebuddy/go/api_test.go` | S0-T05 |
| `test_codebuddy/go/cmd_test.go` | S0-T06（编译被测程序并执行） |

未新增 `go.sum`：本地模块只依赖被 `replace` 的 `keydock`，不需要校验和。

## 用例清单

| 编号 | 用例函数 | 覆盖点 |
|---|---|---|
| S0-T01 | `TestConfigDefaults` | 七个变量默认值（含 CertCheck=6h） |
| S0-T01 | `TestConfigOverrides` | 逐个变量覆盖生效；LogLevel 小写归一为大写 |
| S0-T01 | `TestConfigInvalidLogLevel` | 非法级别报错且信息含 `KD_LOG_LEVEL` |
| S0-T01 | `TestConfigInvalidCertCheck` | 非法 duration 报错且信息含 `KD_CERT_CHECK` |
| S0-T01 | `TestConfigDataDirAndDBPath` | `DataDir()`/`DBPath()` 拼接，含默认 Root |
| S0-T02 | `TestStoreOpenCreatesFileAndDirs` | 多级目录与库文件创建、Ping、SchemaVersion=1 |
| S0-T02 | `TestStoreOpenIdempotent` | 同一路径连续 3 次 Open/Close，版本恒为 1 |
| S0-T02 | `TestStoreOpenCorruptFile` | 随机字节文件 → `errors.Is(err, store.ErrCorrupt)` |
| S0-T03 | `TestLogxLevelFilter` | 级别过滤：WARN 时 DEBUG/INFO 不输出 |
| S0-T03 | `TestLogxLineFormat` | 行格式：RFC3339 + 级别左对齐 5 位 + 消息 |
| S0-T03 | `TestLogxDailyFileSwitch` | 注入时钟跨天切换到 `keydock-YYYY-MM-DD.log` |
| S0-T03 | `TestLogxCleanupKeepDays` | Cleanup(3) 删除过期 `keydock-*.log`，保留近日期与无关文件 |
| S0-T04 | `TestTLSReloadInitialLoadFailure` | 证书缺失 → `New` 返回错误、Reloader 为 nil |
| S0-T04 | `TestTLSReloadCheckDetectsNewCert` | 未变 → Check=false；换证书 → Check=true 且 GetCertificate 返回新序列号 |
| S0-T04 | `TestTLSReloadKeepsOldCertOnBrokenFile` | 损坏文件 → Check 报错、保留旧证书、logf 含 ERROR |
| S0-T04 | `TestTLSReloadStartAutoReload` | Start 后台检查在 interval 内自动换新证书（5s 上限） |
| S0-T05 | `TestAPIStatusJSON` | status 200/JSON 类型（inited 布尔、serverTime 为注入时钟毫秒）、首访 sess=new、安全头 |
| S0-T05 | `TestAPISessionCookie` | kd_sess 首次下发；Path=/、Secure、HttpOnly、SameSite=None、无 Expires/Max-Age；带 cookie 时 sess=kept |
| S0-T05 | `TestAPIStatusInitedFollowsVault` | vault 无行 false；用 `sqlite3` 命令插入行后为 true |
| S0-T05 | `TestAPIRootIndex` | `GET /` 200、text/html、返回 index.html 内容、安全头 |
| S0-T05 | `TestAPIUserJS` | `/keydock.user.js` 200、`application/javascript; charset=utf-8`、体等于注入的 UserJS() |
| S0-T05 | `TestAPIMetaJS` | `/keydock.meta.js` 200、只含元数据块、不含脚本主体标记 |
| S0-T05 | `TestAPIErrorResponses` | 未知 `/api/` → 404 `NOT_FOUND`；POST status → 405 `METHOD_NOT_ALLOWED`；错误体与安全头 |
| S0-T06 | `TestCmdVersionFlag` | `-ldflags -X main.version=9.9.9-test` 编译后 `-version` 退出码 0、输出含版本号 |
| S0-T06 | `TestCmdMissingCertExitsNonZero` | 证书路径不存在 → 20s 内退出、退出码非 0、stderr 含证书路径 |

## 编译状态（如实记录）

- `app/` 目录尚未出现（编码 Agent 并行进行中），`replace ../../app` 目标不存在。
- 写完后 `app/go.mod` 已出现，但 `app/internal/*`、`app/cmd/keydock` 尚未生成，编译输出不变。
- 在 `test_codebuddy/go` 执行 `go vet ./...` 的真实输出：

```
api_test.go:17:2: package keydock/internal/api is not in std (/usr/local/go/src/keydock/internal/api)
exit=1
```

- 为验证测试代码本身可通过类型检查，在 `$HOME/build/keydock-test/tmp/` 用**签名相同的桩包**（非项目文件、非 app 实现）做了等价编译检查：
  `go test -run=^$ -count=1 ./...` → `ok keydock/test [no tests to run]`，`gofmt -l .` 无输出。
- 结论：用例代码本身可编译；正式编译与运行留待第 2 次运行（编码报告出现后）。

## 说明与偏离

1. `inited` 变化需要往 `vault` 写一行，而 `store` 只暴露 `SchemaVersion/Ping`，故 S0-T05 用系统 `sqlite3` 命令直接写库文件构造「已初始化」状态；环境无 `sqlite3` 时该用例 `t.Skip`。
2. `tlsreload` 的测试证书由测试内 `crypto/x509` 生成到临时目录，不落项目目录。
3. `time` 相关断言接受注入时钟的三种常见渲染（保留时区/UTC/本机时区），避免依赖机器时区；但仍强制 RFC3339 与级别对齐格式。
4. 未覆盖项（本阶段接口未规定，按 RULES 不猜测）：WAL/foreign_keys 的 PRAGMA 校验、`Start` 取消后的 goroutine 退出、`405` 的 `Allow` 头。

## 疑问（待 AWS Quick 确认）

1. status JSON 的 `sess` 字段只在 `stage0.md` C0-9 出现，`stage0_interfaces.md` 第 4 节未列出；测试按 C0-9 要求其为必填（值 `new`/`kept`）。
2. `Content-Security-Policy` 与 `Strict-Transport-Security` 按接口逐字符比对，若实现附加指令（如 `includeSubDomains`）会被判为不符。
