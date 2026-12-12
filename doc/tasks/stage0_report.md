# 阶段 0 完成报告

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash）  
> 完成日期：2026-12-12  
> 依据：`doc/tasks/RULES.md`、`doc/tasks/stage0.md`、`doc/tasks/stage0_interfaces.md`、`doc/PROJECT.md` 第 2/4/12 节  
> 进度记录：`doc/tasks/stage0_progress.md`

## 1. 做了什么（按任务编号）

| 编号 | 完成情况 |
|---|---|
| C0-1 | 记录 `go version`、`docker version`、`openssl version`；已创建 `$HOME/build/keydock/{gopath,gocache,out,tmp,logs}`。 |
| C0-2 | `app/go.mod`：`module keydock`、`go 1.22`；直接依赖仅 `modernc.org/sqlite v1.35.0`。说明见第 5 节问题 2。 |
| C0-3 | 实现 `internal/config`：默认值、环境变量覆盖、`KD_LOG_LEVEL` 与 `KD_CERT_CHECK` 校验（错误含变量名）、`DataDir`/`DBPath`；含单元测试。 |
| C0-4 | 实现 `internal/store`：自动建目录与 SQLite 文件、WAL、`foreign_keys`、`integrity_check`、`schema_migrations`/`vault`/`settings` 三表、迁移到 v1、`SchemaVersion`/`Ping`/`Close`/`ErrCorrupt`；另加 `Inited()` 供 status 使用。含单元测试（含随机字节损坏文件）。 |
| C0-5 | 实现 `internal/logx`：stdout + `keydock-YYYY-MM-DD.log` 双写、级别过滤、跨天滚动、`Cleanup(keepDays)`、`Close`；含单元测试（注入时钟跨天）。 |
| C0-6 | 实现 `internal/tlsreload`：启动立即加载、按修改时间+大小检查、热加载成功替换、失败保留旧证书并记录 ERROR、ctx 取消退出。测试证书由 Go 代码生成在 `t.TempDir()`。 |
| C0-7 | 实现 `internal/api`：status、首页、user.js/meta.js、404/405 JSON 错误、安全头、`kd_sess` 下发与 `sess` 字段；`Deps.Now`/`Store`/`Web`/`UserJS` 均可注入。含 `httptest` 单元测试。 |
| C0-8 | `app/web/index.html` 标题「密钥坞 KeyDock」，通过 `/api/v1/status` 显示「v1.0.0 by Mr lin」，CSS 跟随系统浅色/深色；`icon.svg` 取自 demo；`go:embed` 打包。为保证 CSP 下可用，样式与脚本拆为同源 `app.css`/`app.js`。 |
| C0-9 | 新增 `userscript/probe.user.js` 模板：菜单「探针：测试连接」「探针：会话标识测试」；`GM_cookie.set` 写无过期时间 `kd_boot` + `GM_setValue('kd.boot')`；页面加载时检查并显示 3 秒小条；`GM_cookie` 不可用时降级请求 status 下发的 `kd_sess`。服务端 `/keydock.user.js` 注入 PublicURL、主机名与版本号，`/keydock.meta.js` 只输出元数据块。 |
| C0-10 | `cmd/keydock/main.go`：`-version`、加载配置、证书校验优先、日志、数据库、tlsreload、HTTPS 服务（TLS 1.2+、`GetCertificate`）、SIGTERM/SIGINT 优雅退出。 |
| C0-11 | 本机冒烟全部通过，含证书热更新与 SIGTERM；原始输出见第 3 节，日志：`$HOME/build/keydock/logs/smoke-result.log`。 |
| C0-12 | 多阶段 `Dockerfile`（`golang:1.22` → `scratch`，CA + zoneinfo，`EXPOSE 10086`，`USER 10001:10001`）；`scripts/build.sh`（`set -eo pipefail`，先 `go test ./...`，再构建二进制与镜像）。镜像 `keydock:dev-stage0` 13.8 MB。 |
| C0-13 | 容器冒烟通过：端口 18086，status/首页/user.js 均 200，进程 UID 10001；容器已删除，镜像保留。 |
| C0-14 | 本报告。 |

## 2. 文件清单

### 新增

```
Dockerfile
scripts/build.sh
userscript/probe.user.js

app/go.mod
app/go.sum
app/cmd/keydock/main.go
app/internal/config/config.go
app/internal/config/config_test.go
app/internal/store/store.go
app/internal/store/store_test.go
app/internal/logx/logx.go
app/internal/logx/logx_test.go
app/internal/tlsreload/tlsreload.go
app/internal/tlsreload/tlsreload_test.go
app/internal/api/api.go
app/internal/api/api_test.go
app/internal/userscript/userscript.go
app/internal/userscript/userscript_test.go
app/web/web.go
app/web/index.html
app/web/app.css
app/web/app.js
app/web/icon.svg

doc/tasks/stage0_progress.md
doc/tasks/stage0_report.md
```

### 修改

无。

- 未修改 `doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/RULES.md`、`stage0.md`、`stage0_interfaces.md`。
- `test_codebuddy/` 与 `doc/tasks/stage0_test_progress.md` 由测试 Agent 并行产生，本 Agent 未读取、未修改。
- 未执行 `git commit`/`git push`/`git tag`，未修改 git 配置。

## 3. 命令与真实输出摘要

### 3.1 工具链

```
$ go version
go version go1.27.0 linux/amd64

$ docker version --format 'client={{.Client.Version}} server={{.Server.Version}}'
client=29.8.0 server=29.8.0

$ openssl version
OpenSSL 3.0.2 15 Mar 2022 (Library: OpenSSL 3.0.2 15 Mar 2022)
```

### 3.2 Go 模块

```
$ cat app/go.mod
module keydock

go 1.22

require modernc.org/sqlite v1.35.0

require ( ... 10 个 indirect 依赖 ... )

$ go list -m -f '{{if not .Indirect}}{{.Path}} {{.Version}}{{end}}' all
keydock
modernc.org/sqlite v1.35.0
```

### 3.3 逐包 build / vet / test

```
=== ./internal/config ===     BUILD+VET OK
=== ./internal/store ===      BUILD+VET OK
=== ./internal/logx ===       BUILD+VET OK
=== ./internal/tlsreload ===  BUILD+VET OK
=== ./internal/api ===        BUILD+VET OK
=== ./internal/userscript === BUILD+VET OK
=== ./web ===                 BUILD+VET OK
=== ./cmd/keydock ===         BUILD+VET OK
```

### 3.4 清理测试缓存后的整体校验

```
$ go clean -testcache
$ go build ./...
build OK
$ go vet ./...
vet OK
$ go test -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	1.763s
ok  	keydock/internal/config	0.004s
ok  	keydock/internal/logx	0.007s
ok  	keydock/internal/store	0.687s
ok  	keydock/internal/tlsreload	0.045s
ok  	keydock/internal/userscript	0.006s
?   	keydock/web	[no test files]
```

### 3.5 C0-11 本机冒烟（关键行，原样）

```
===== 1) GET /api/v1/status（响应头+体） =====
HTTP/2 200
content-security-policy: default-src 'self'; frame-ancestors 'none'
content-type: application/json
referrer-policy: no-referrer
set-cookie: kd_sess=9c182fd4...; Path=/; HttpOnly; Secure; SameSite=None
strict-transport-security: max-age=31536000
x-content-type-options: nosniff
body: {"inited":false,"serverTime":1797070203132,"sess":"new","version":"1.0.0"}
===== 2) GET / =====
HTTP 200 text/html; charset=utf-8
===== 3) GET /keydock.user.js =====
HTTP 200 application/javascript; charset=utf-8 size=5715
// @name         密钥坞探针
// @version      1.0.0
// @match        *://*/*
// @connect      nas.example.com
===== 4) GET /keydock.meta.js =====
HTTP 200 application/javascript; charset=utf-8 size=626
// ==UserScript==
// ==/UserScript==
===== 5) 404 /api/v1/nope =====
{"error":{"code":"NOT_FOUND","message":"接口不存在"}}
HTTP 404
===== 6) 405 POST /api/v1/status =====
{"error":{"code":"METHOD_NOT_ALLOWED","message":"只支持 GET"}}
HTTP 405
===== 8) 带 kd_sess 请求 status =====
{"inited":false,"serverTime":1797070203190,"sess":"kept","version":"1.0.0"}
===== 9) 证书热更新 =====
before: serial=0A
subject=CN = localhost
after : serial=0B
subject=CN = localhost-new
===== 10) SIGTERM 优雅退出 =====
2026-12-12T18:10:07+08:00 INFO  收到退出信号，开始优雅关闭
2026-12-12T18:10:07+08:00 INFO  密钥坞已退出
```

安全头在 404 响应上同样齐全（CSP / HSTS / nosniff / Referrer-Policy）。完整输出：
`$HOME/build/keydock/logs/smoke-result.log`。

### 3.6 C0-12 构建

`scripts/build.sh` 先执行 `go test ./...`（全部 `ok`），再构建本机二进制并执行
`docker build --platform linux/amd64 --build-arg GOPROXY=... -t keydock:dev-stage0 .`，退出码 0。

```
$ docker image inspect keydock:dev-stage0 --format 'ID={{.Id}} SizeBytes={{.Size}} Arch={{.Architecture}} User={{.Config.User}}'
ID=sha256:2848a830895b3dde55bd1612f07426df28f5886c232fc9a5f4d3ad0720902f77
SizeBytes=13759031 Arch=amd64 User=10001:10001

$ docker images keydock:dev-stage0
keydock:dev-stage0 13.8MB
```

### 3.7 C0-13 容器冒烟

```
ps: keydock-smoke Up 2 seconds 0.0.0.0:18086->10086/tcp
top: 30354   10001   10001   /keydock
logs:
2026-12-12T18:15:37+08:00 INFO  油猴脚本已加载: /usr/share/keydock/probe.user.js（5715 字节）
2026-12-12T18:15:37+08:00 INFO  密钥坞启动: version=1.0.0 listen=:10086 root=/kd
status:
HTTP/2 200
content-security-policy: default-src 'self'; frame-ancestors 'none'
content-type: application/json
set-cookie: kd_sess=0d65c0e0...; Path=/; HttpOnly; Secure; SameSite=None
strict-transport-security: max-age=31536000
x-content-type-options: nosniff
{"inited":false,"serverTime":1797070539756,"sess":"new","version":"1.0.0"}
```

容器随后已删除，镜像 `keydock:dev-stage0` 保留。

### 3.8 未运行项

- 浏览器三件套（Chrome/Edge/Firefox）安装油猴探针并关闭浏览器重开的验证：按 stage0 验收清单第 7 条由 AWS Quick 安排，编码 Agent 未运行。

## 4. 统计

- 首次编译通过模块数 / 总数：**8 / 8**（config、store、logx、tlsreload、api、userscript、web、cmd/keydock），均 `go build` + `go vet` 通过。
- 编码 Agent 单元测试通过数 / 总数：**28 / 28**（config 5、store 3、logx 5、tlsreload 5、api 7、userscript 3）。
- 镜像：`keydock:dev-stage0`，amd64，13,759,031 字节（约 13.8 MB，目标 < 25 MB），`User=10001:10001`。
- 本机冒烟 10 项全部通过；容器冒烟 status/首页/user.js 均 200。
- `go.mod` 直接依赖数：**1**（`modernc.org/sqlite`）。

## 5. 问题

1. **`goproxy.cn` 在本机不可用（TLS 证书域名不匹配）**  
   - 现象：`go get` 报 `x509: certificate is valid for *.ctcdn.cn, ctcdn.cn, not goproxy.cn`。  
   - 根因：当前网络/代理返回的证书与 `goproxy.cn` 域名不匹配。  
   - 处理：本机命令与 Docker 构建改用 `GOPROXY=https://proxy.golang.org,direct`；`Dockerfile` 与 `scripts/build.sh` 的默认值仍保持 `https://goproxy.cn,direct`，可通过环境变量 / `--build-arg` 覆盖。验收环境若可正常访问 `goproxy.cn` 则无需改动。

2. **`modernc.org/sqlite` 最新稳定版与规定的 Go 1.22 冲突**  
   - 现象：最新稳定版 `v1.64.0`（以及 v1.60.0 起）的 `go` 指令为 1.26.0，无法在 `go 1.22` 模块中使用。  
   - 处理：选用最新的、`go` 指令为 1.21 的兼容版本 `v1.35.0`；随后用 `golang:1.22` 镜像构建成功，证明兼容。  
   - 影响：仅依赖版本落后于最新，接口与 driver 名称（`sqlite`）不变。

3. **Docker Hub 拉取 `golang:1.22` 缓慢/停滞**  
   - 现象：经默认镜像列表拉取 8 分钟以上仍停在部分层下载。  
   - 处理：取消该次拉取，改用 `docker.m.daocloud.io/library/golang:1.22` 拉取成功后 `docker tag` 为 `golang:1.22`；构建使用本地镜像，未推送。镜像大小与运行结果不受影响。

4. **`docker top` 一次报错**  
   - 现象：`docker top ... -eo uid,user,cmd` 报 `Couldn't find PID field in ps output`。  
   - 处理：改用 `-eo pid,uid,user,cmd` 重新执行，确认容器进程 UID=10001；同时 `docker image inspect` 显示 `User=10001:10001`。

5. **浏览器端验证未运行**  
   - 见 3.8，由 AWS Quick 安排。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. `modernc.org/sqlite` 的版本选择：本阶段按要求固定 `go 1.22`，因此选了 `v1.35.0`。若必须使用当前最新稳定版 `v1.64.0`，需要把 `go.mod` 的 `go` 指令提升到 1.26，二者不可兼得，需 AWS Quick 确认以哪条约束为准。
2. `index.html` 引用了同源的 `/app.css`、`/app.js`、`/icon.svg`，由 api 包从 `go:embed` 文件系统提供（接口表未列出这三个静态路径）。这是为了在 `Content-Security-Policy: default-src 'self'` 下避免内联脚本/样式被拦截，请确认该新增静态路由可接受。
3. 本机 `GOPROXY` 使用了 `proxy.golang.org`（原因见问题 1）。若验收要求命令必须使用 `goproxy.cn`，需要验收环境网络能够正常访问该域名。
