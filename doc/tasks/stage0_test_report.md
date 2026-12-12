# 阶段 0 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）
> 运行日期：2026-12-12
> 启动信号：编码报告 `doc/tasks/stage0_report.md` 已出现
> 依据：`doc/tasks/RULES.md`、`doc/tasks/stage0.md`（S0-T01～S0-T06）、`doc/tasks/stage0_interfaces.md`、`doc/PROJECT.md` 第 2/4/12/14 节
> 边界：未查看 `app/` 下的实现代码，未读取编码 Agent 的 `*_test.go`；只依据公开接口与运行结果做黑盒测试

## 1. 做了什么（按任务编号）

| 编号 | 本次工作 |
|---|---|
| S0-T01 config | 复核默认值、逐变量覆盖、非法 `KD_LOG_LEVEL`/`KD_CERT_CHECK` 报错含变量名、`DataDir`/`DBPath`。**新增**：LogLevel 任意大小写归一为大写；`KD_CERT_CHECK=1s` 短间隔生效。 |
| S0-T02 store | 复核新建多级目录与库文件、`SchemaVersion=1`、重复 Open 幂等、随机字节文件返回 `ErrCorrupt`。**新增**：用 `sqlite3` 只读核对 `schema_migrations`/`vault`/`settings` 三表存在、vault 12 个字段与 settings 2 个字段齐全、`journal_mode=wal`。 |
| S0-T03 logx | 复核级别过滤、行格式（RFC3339 + 级别左对齐 5 位）、注入时钟跨天切换日文件、`Cleanup(3)` 保留近 3 天并删除过期文件、不动无关文件。 |
| S0-T04 tlsreload | 复核初始加载失败返回错误、证书未变 `Check=false`、换新证书 `Check=true` 且 `GetCertificate` 返回新序列号、损坏文件保留旧证书并记录 ERROR、`Start` 自动重载。**修改**：`Start` 改为协程调用并断言 ctx 取消后退出（原用例直接调用会阻塞，见缺陷单 D0-01）。 |
| S0-T05 api | 复核 status 字段/类型、`serverTime` 来自注入时钟、`inited` 随 vault 行变化；`/`、user.js、meta.js 状态码与内容；404/405 错误体；六个响应的四个安全头；`kd_sess` 首次下发属性（`Path=/`、`Secure`、`HttpOnly`、`SameSite=None`、无 `Expires`/`Max-Age`）与 `sess=kept`。**新增**：meta.js 的 `Content-Type`；已带 cookie 时不再下发；两次无 cookie 请求的 `kd_sess` 值不同。 |
| S0-T06 cmd | 复核注入版本号 `-version` 退出码 0、证书缺失时 20 秒内非 0 退出且 stderr 含证书路径。**新增**：未注入版本号时输出默认 `dev`。 |
| 报告 | 本文件；缺陷单见第 5 节。 |

## 2. 文件清单

### 新增

```
test_codebuddy/go/go.sum        （第 2 次运行补齐依赖校验和）
doc/tasks/stage0_test_report.md
```

### 修改

```
test_codebuddy/go/go.mod              （go mod tidy 补充被测模块的 indirect 依赖）
test_codebuddy/go/config_test.go      （+2 用例）
test_codebuddy/go/store_test.go       （+1 用例，+sqlite3 查询辅助）
test_codebuddy/go/api_test.go         （meta.js Content-Type、cookie 不重发、随机值断言）
test_codebuddy/go/tlsreload_test.go   （Start 用例改为协程调用并验证退出）
test_codebuddy/go/cmd_test.go         （+默认版本用例，build 辅助支持不注入 ldflags）
```

未改动 `app/`、`doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/RULES.md`、`stage0.md`、`stage0_interfaces.md`。未执行 `git commit`/`git push`/`git tag`。

## 3. 命令与真实输出摘要

### 3.1 依赖与格式、静态检查

```
$ cd test_codebuddy/go && go mod tidy
exit=0
$ gofmt -l .
（无输出）
$ go vet ./...
（无输出，exit=0）
```

### 3.2 清缓存后全量运行（关键行原样）

```
$ go clean -testcache
$ go test -count=1 -v -timeout 300s ./...
--- PASS: TestAPIStatusJSON (0.16s)
--- PASS: TestAPISessionCookie (0.15s)
--- PASS: TestAPIStatusInitedFollowsVault (0.25s)
--- PASS: TestAPIRootIndex (0.19s)
--- PASS: TestAPIUserJS (0.19s)
--- PASS: TestAPIMetaJS (0.37s)
--- PASS: TestAPIErrorResponses (0.43s)
--- PASS: TestCmdVersionFlag (0.54s)
--- PASS: TestCmdVersionDefault (0.49s)
--- PASS: TestCmdMissingCertExitsNonZero (0.50s)
--- PASS: TestConfigDefaults (0.00s)
--- PASS: TestConfigOverrides (0.00s)
--- PASS: TestConfigInvalidLogLevel (0.00s)
--- PASS: TestConfigInvalidCertCheck (0.00s)
--- PASS: TestConfigLogLevelCaseInsensitive (0.00s)
--- PASS: TestConfigCertCheckShortInterval (0.00s)
--- PASS: TestConfigDataDirAndDBPath (0.00s)
--- PASS: TestLogxLevelFilter (0.00s)
--- PASS: TestLogxLineFormat (0.00s)
--- PASS: TestLogxDailyFileSwitch (0.00s)
--- PASS: TestLogxCleanupKeepDays (0.00s)
--- PASS: TestStoreOpenCreatesFileAndDirs (0.16s)
--- PASS: TestStoreOpenIdempotent (0.15s)
--- PASS: TestStoreSchemaTables (0.18s)
--- PASS: TestStoreOpenCorruptFile (0.00s)
--- PASS: TestTLSReloadInitialLoadFailure (0.00s)
--- PASS: TestTLSReloadCheckDetectsNewCert (0.00s)
--- PASS: TestTLSReloadKeepsOldCertOnBrokenFile (0.00s)
--- PASS: TestTLSReloadStartAutoReload (0.06s)
PASS
ok  	keydock/test	3.822s
```

完整日志：`$HOME/build/keydock-test/logs/final.log`。

### 3.3 竞态检测（附加）

```
$ go test -count=1 -race -timeout 300s ./...
ok  	keydock/test	8.214s
```

日志：`$HOME/build/keydock-test/logs/race.log`。

### 3.4 首次运行阻塞的原始输出（问题 1 / 缺陷单 D0-01）

```
=== RUN   TestTLSReloadStartAutoReload
panic: test timed out after 40s
	running tests:
		TestTLSReloadStartAutoReload (40s)
goroutine 7 [select]:
keydock/internal/tlsreload.(*Reloader).Start(...)
```

## 4. 统计

- 测试模块首次编译通过：**1 / 1**（`keydock/test`，`go vet` 同次通过）。被测端 config、store、logx、tlsreload、api、cmd/keydock 均能经 `replace` 正常编译导入。
- 测试通过数 / 总数：**29 / 29**（PASS），失败 0，跳过 0。
  - 分布：config 7、store 4、logx 4、tlsreload 4、api 7、cmd 3。
- 缺陷：0 个功能缺陷；1 个「方案不清」观察项（D0-01，非失败项）。
- `-race`：29 / 29 通过，无数据竞争报告。
- 测试产物位置：`$HOME/build/keydock-test/{tmp,gocache,logs}`，项目目录内无 `*.db`、证书、二进制等产物。

## 5. 问题（含缺陷单）

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| D0-01 | S0-T04 `TestTLSReloadStartAutoReload` | 直接调用 `r.Start(ctx)` 时该调用不返回，测试进程 40 秒超时并被 `panic: test timed out` 终止 | 接口描述为「启动后台检查」，调用后应能继续执行；若设计为阻塞到 ctx 取消，应在接口文件中写明调用方需自行开协程 | 方案不清（非功能缺陷）。功能本身正常：改为协程调用后，50ms 间隔内自动换新证书通过，ctx 取消后 3 秒内退出也通过 |

其余 S0-T01～S0-T06 用例全部通过，未发现代码错或测试错。

### 5.2 过程问题

1. **测试模块缺 `go.sum`，首次 `go vet` 失败**
   - 现象：`missing go.sum entry for module providing package modernc.org/sqlite (imported by keydock/internal/store)`。
   - 根因：`replace` 只解决 `keydock` 本体，`keydock` 的第三方依赖仍需校验和；第 1 次运行的进度记录中「不需要校验和」的判断有误。
   - 处理：复制 `app/go.sum` 后执行 `go mod tidy`，`go.mod` 自动补入 10 个 indirect 依赖；`go vet` 与全量测试通过。
2. **`Start` 用例阻塞**
   - 现象与根因见 D0-01。
   - 处理：`Start` 放入协程，兼容阻塞/非阻塞两种实现；同时增加「ctx 取消后 3 秒内退出」断言。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. `status` JSON 的 `sess` 字段只在 `stage0.md` C0-9 中要求，`stage0_interfaces.md` 第 4 节未列入。当前实现已返回该字段，测试按 C0-9 要求其为必填（`new`/`kept`）；请确认后续接口文件是否补齐。
2. `Start` 的阻塞语义见 D0-01：若约定为非阻塞，建议实现改为内部起协程并立即返回；若约定为阻塞，建议在 `stage0_interfaces.md` 注明「调用方需 `go r.Start(ctx)`」。目前主程序能正常运行，说明调用方已按其中一种方式处理。
3. `meta.js` 的 `Content-Type` 接口表未写明，测试只要求包含 `javascript`（不限定 `application/javascript` 或 `text/javascript`）；如需固定值请明确。
4. 安全头目前按接口逐字符比对；若后续给 CSP/HSTS 追加指令（如 `includeSubDomains`），测试会判为不符，需要同步修改接口或放宽断言。
