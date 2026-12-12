# 阶段 0：环境与最小验证

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage0_interfaces.md` 为准；目录、构建方式以 `doc/PROJECT.md` 第 2、12 节为准；冲突时以本文件为准。
> 目标：证明工具链、关键依赖、HTTPS 证书热加载、镜像体积、油猴跨域访问可行。预计 30 分钟。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C0-1 | 环境检查 | 记录 `go version`、`docker version`；按 RULES 第 3 节准备 `$HOME/build/keydock/{gopath,gocache,out,tmp,logs}` |
| C0-2 | Go 模块 | `app/go.mod`：`module keydock`、`go 1.22`；唯一第三方依赖 `modernc.org/sqlite`（锁定当前最新稳定版，写入报告） |
| C0-3 | config | 按接口第 1 节，含单元测试 |
| C0-4 | store | 按接口第 2 节，建 `schema_migrations`、`vault`、`settings`（字段按 PROJECT.md 第 4 节），含单元测试 |
| C0-5 | logx | 按接口第 5 节，含单元测试 |
| C0-6 | tlsreload | 按接口第 3 节，含单元测试（测试证书用 Go 代码在临时目录生成，不落项目目录） |
| C0-7 | api | 按接口第 4 节，含单元测试（`httptest`） |
| C0-8 | web 占位页 | `app/web/index.html`：标题「密钥坞 KeyDock」，从 `/api/v1/status` 读版本显示「v<版本> by Mr lin」，跟随系统浅色/深色；`app/web/icon.svg` 用 demo 中的图标。`go:embed` 打包 |
| C0-9 | 油猴探针脚本 | `userscript/probe.user.js` 模板（`@name 密钥坞探针`、`@match *://*/*`、`@grant GM_xmlhttpRequest GM_setValue GM_getValue GM_cookie GM_registerMenuCommand`、`@connect` 取 PublicURL 的主机名）。功能：菜单「探针：测试连接」调用 `GET <PublicURL>/api/v1/status` 并 `alert` 结果；菜单「探针：会话标识测试」用 `GM_cookie.set` 在 PublicURL 主机写一个**无过期时间**的 cookie `kd_boot`（值为随机串），同时 `GM_setValue('kd.boot', 值)`；每次页面加载时读取二者，在控制台与页面右下角一个 3 秒自动消失的小条显示「cookie 存在且一致 / cookie 不存在（浏览器已重启）/ GM_cookie 不可用」。`GM_cookie` 不存在时降级为「通过 GM_xmlhttpRequest 请求 `/api/v1/status` 时由服务端下发会话 cookie `kd_sess`」——为此 status 接口额外在请求不带 `kd_sess` 时设置 `Set-Cookie: kd_sess=<随机>; Path=/; Secure; HttpOnly; SameSite=None`（无 Expires），并在 JSON 中加字段 `"sess":"new"|"kept"`。不涉及任何密码输入。由服务端在 `/keydock.user.js` 输出（阶段 0 的 UserJS 即探针脚本，注入 PublicURL 与版本号） |
| C0-10 | main | `app/cmd/keydock/main.go`：Load 配置 → logx → store.Open → tlsreload.New/Start → `http.Server`（TLS 1.2+，`GetCertificate`）；`-version`；SIGTERM 优雅退出 |
| C0-11 | 本机冒烟 | 在 `$HOME/build/keydock/tmp` 生成自签证书（openssl 或 Go），`KD_ROOT=$HOME/build/keydock/tmp/kd KD_LISTEN=:18086` 启动，`curl -k` 验证 status、`/`、`/keydock.user.js`、`/keydock.meta.js`、404、405、安全头；替换证书文件后（`KD_CERT_CHECK=2s`）用 `openssl s_client` 确认新证书生效。全部原样记入报告，结束后停止进程 |
| C0-12 | Dockerfile + 构建脚本 | 多阶段：构建阶段 `golang` 镜像（若拉取慢，用已有本地镜像，报告中写明）；运行阶段 `scratch`，拷贝 CA 证书与 `/usr/share/zoneinfo/Asia/Shanghai`；`CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w -X main.version=$(cat VERSION)"`；`EXPOSE 10086`；非 root（`USER 10001:10001`）。`scripts/build.sh`（`set -eo pipefail`，先跑 `go test ./...` 再 `docker build --platform linux/amd64 -t keydock:dev-stage0 .`）。只本地构建，**不推送**；记录镜像大小，目标 < 25 MB |
| C0-13 | 容器冒烟 | 用该镜像运行（挂载临时 kd 目录与临时证书，端口 18086），重复 C0-11 的 status 检查，记录结果后删除容器（保留镜像） |
| C0-14 | 报告 | 写 `doc/tasks/stage0_report.md` |

## 测试任务（CodeBuddy）

依据 `stage0_interfaces.md` 写 `test_codebuddy/go/` 下的黑盒测试，至少覆盖：

| 编号 | 用例 |
|---|---|
| S0-T01 | config：默认值；各变量覆盖；非法 LogLevel、非法 CertCheck 报错且信息含变量名；DataDir/DBPath |
| S0-T02 | store：新建文件与目录；SchemaVersion=1；重复 Open 幂等；损坏文件（写入随机字节）返回 ErrCorrupt |
| S0-T03 | logx：级别过滤；行格式；按天文件名（注入时钟跨天）；Cleanup 保留天数 |
| S0-T04 | tlsreload：初始加载失败返回错误；Check 在证书未变时返回 false；替换为新证书后返回 true 且 GetCertificate 返回新证书；替换为损坏文件时保留旧证书 |
| S0-T05 | api：status JSON 字段与类型、serverTime 来自注入时钟、inited 随 vault 行变化；`/`、user.js、meta.js 的状态码与 Content-Type；404/405 错误体；安全头齐全；kd_sess cookie 首次下发且属性含 Secure/HttpOnly/SameSite=None、无 Expires，带 cookie 请求时 `sess` 为 kept |
| S0-T06 | 可执行程序：`-version` 输出注入的版本号；证书路径不存在时退出码非 0 且 stderr 含路径 |

## 验收清单（AWS Quick 独立核对）

1. `go build ./...`、`go vet ./...`、`go test ./...` 全部通过（我会清缓存重跑）。
2. `go.mod` 只有 `modernc.org/sqlite` 一个直接依赖。
3. 冒烟 C0-11 各项结果可复现；证书热更新可复现。
4. 镜像 `keydock:dev-stage0` 存在、架构 amd64、大小 < 25 MB；容器内以非 root 运行。
5. 项目目录内无编译产物、`*.db`、证书、`node_modules`；无 git 提交；无系统改动。
6. 测试 Agent 的全部用例通过，或失败项已归属清楚。
7. 交给用户的浏览器验证（AWS Quick 负责安排）：三种浏览器装探针脚本，点两个菜单项即可，**不输入任何密码**；然后各自完全关闭浏览器再打开，看会话标识是否变化。
