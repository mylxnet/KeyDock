# 阶段 1 完成报告

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash）  
> 完成日期：2026-12-12  
> 依据：`doc/tasks/RULES.md`、`doc/tasks/stage1.md`、`doc/tasks/stage1_interfaces.md`、`doc/PROJECT.md` 第 3 节  
> 进度记录：`doc/tasks/stage1_progress.md`

## 1. 做了什么（按任务编号）

| 编号 | 完成情况 |
|---|---|
| C1-1 | 新增 `scripts/gen_userscript.sh`（`set -eo pipefail`）：从 `userscript/probe.user.js` 生成 `app/internal/userscript/embed/probe.user.js`（入库）。`internal/userscript` 改为 `go:embed`，新增 `Raw()`，删除 `Find()` 及全部磁盘读取逻辑。`main` 在 `len(Raw())==0` 时返回错误「油猴脚本未打包」，退出码 1。`Dockerfile` 删除 `COPY /src/userscript/probe.user.js /usr/share/keydock/...` 一行。`scripts/build.sh` 在测试/构建前调用 gen 脚本。 |
| C1-2 | `internal/store` 新增 `ErrNotWritable` 与 `CheckWritable(dir)`：创建/写入/删除 `.kd_write_test`，失败包装 `ErrNotWritable` 且含目录路径。`main` 在 `store.Open` 前对 `cfg.DataDir()` 先 `MkdirAll` 再检查，失败提示含 `chown -R 10001:10001 <根目录>`。单元测试覆盖成功与失败（root 下用普通文件制造失败，非 root 用 `chmod 0555`）。 |
| C1-3 | 新增 `app/web/shared/crypto.js`（UMD，纯 ES2020 + Web Crypto）：常量、`randomBytes`、Base64、常数时间比较、`deriveMaster/deriveAuth/deriveWrapKey`、`newVaultKey/wrapVK/unwrapVK`、`encItem/decItem/itemAAD`、`newRecoveryKey/parseRecoveryKey/deriveFromRecovery`、测试钩子 `_test.encWithIV`。密码 NFC 归一化；所有错误为 `name="KDError"` + `code`。 |
| C1-4 | 新增 `app/web/shared/psl.js`：精简 Mozilla PSL（含通用顶级域、`com.cn` 等类别域、34 个省级 `xx.cn`、常见国家二级后缀、`github.io/pages.dev` 等托管域），`SUFFIXES` 只读；`baseDomain` 支持端口、大小写、结尾点、IPv4/IPv6/`[::1]`、单标签主机名；`isIP` 严格校验。文件头注明来源与 MPL-2.0。 |
| C1-5 | 新增 `scripts/gen_vectors.js`，调用 crypto.js 生成 `test/crypto.vectors.json`（V1/V2/V3 与参数，hex）。另用 Node 内置 `pbkdf2Sync/hkdfSync/createCipheriv` 独立复算，三者一致。 |
| C1-6 | 新增 `test/crypto.test.js`、`test/psl.test.js`（仅 `node:test` + `node:assert`）：向量一致、往返、错误密钥/篡改 IV/篡改密文/AAD 不符/版本不符、Base64 非法、参数错误、恢复密钥 1000 次格式与字符集、解析容错与报错、psl 样例表与补充样例。`node --test test/` 23/23 通过。 |
| C1-7 | 新增 `test/crypto.test.html`：引用 `/shared/crypto.js`、`/shared/psl.js`，打开即自动运行，无任何输入；断言 V1–V3、往返、密文格式、篡改/AAD/错误密钥、恢复密钥、psl 样例，逐条显示 PASS/FAIL 与汇总。 |
| C1-8 | `api` 新增 `/shared/crypto.js`、`/shared/psl.js`（白名单，固定 `Content-Type: application/javascript; charset=utf-8`，继承阶段 0 安全头）；新增 `/test/*`：仅 `KD_TEST_PAGES=1` 且找到 `test/` 目录时提供，否则 404；`fs.ValidPath` 拒绝路径穿越。 |
| C1-9 | 本机临时证书起服务并用 curl 验证新路由/Content-Type/404/405/安全头；Node 跑 C1-6；验证空脚本、目录不可写两种启动失败的退出码与 stderr；另构建 Docker 镜像并从 scratch 容器验证 `/keydock.user.js` 200。 |
| C1-10 | 本报告与 `doc/tasks/stage1_progress.md`。 |

## 2. 文件清单

### 新增

```
scripts/gen_userscript.sh
scripts/gen_vectors.js

app/internal/userscript/embed/probe.user.js      （gen_userscript.sh 生成，入库）
app/web/shared/crypto.js
app/web/shared/psl.js

test/crypto.vectors.json                         （gen_vectors.js 生成，入库）
test/crypto.test.js
test/psl.test.js
test/crypto.test.html
test/index.js

doc/tasks/stage1_progress.md
doc/tasks/stage1_report.md
```

### 修改

```
Dockerfile
scripts/build.sh
app/cmd/keydock/main.go
app/internal/api/api.go
app/internal/api/api_test.go
app/internal/store/store.go
app/internal/store/store_test.go
app/internal/userscript/userscript.go
app/internal/userscript/userscript_test.go
app/web/web.go
```

- 未修改 `doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/RULES.md`、`stage1.md`、`stage1_interfaces.md`。
- `test_codebuddy/`、`doc/tasks/stage1_test_progress.md` 由测试 Agent 并行产生，本 Agent 未读取、未修改。
- 未执行 `git commit`/`git push`/`git tag`，未修改 git 配置。
- 项目目录内无二进制、`*.db`、证书、`node_modules`；本机临时文件均在 `$HOME/build/keydock/` 与 `/tmp`。

## 3. 命令与真实输出摘要

### 3.1 Go：清缓存后 build / vet / test

```
$ gofmt -l .
（无输出）

$ go clean -testcache
$ go build ./...
BUILD_OK
$ go vet ./...
VET_OK

$ go test -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	2.865s
ok  	keydock/internal/config	0.003s
ok  	keydock/internal/logx	0.022s
ok  	keydock/internal/store	1.278s
ok  	keydock/internal/tlsreload	0.065s
ok  	keydock/internal/userscript	0.005s
?   	keydock/web	[no test files]
```

### 3.2 Node 单元测试

```
$ node --test test/
1..23
# tests 23
# pass 23
# fail 0
# duration_ms 268.696818
```

### 3.3 测试向量独立复算（Node 内置 crypto）

```
V1 2b74ecd83351a2c1ae413da41bcb7197c413d13418f295be42edf1f9e6f8427d
V2 6f8a4655a09d55375a045a82d2b1541766813173e45707963a17b2edbe7996ec4d731d08b6b5008b99b5e569f4ea1492
V3 a154a2f4420b9bf5aff730f4432f374fc9da9cd0cca06f16d0573838a58407b9
```

与 `test/crypto.vectors.json` 中 `V1.authHex`、`V2.cipherHex`、`V3.authHex` 完全一致。

### 3.4 测试页（Node DOM 垫片执行同一份内联脚本）

```
PASS | 常量：KDF_ITER=600000，SALT_LEN=16，IV_LEN=12，CIPHER_VERSION=1
PASS | V1：deriveAuth 与固定向量一致
PASS | V2：包装密钥 + 固定 IV 加密与向量一致
PASS | V3：中文与 emoji 密码（NFC）与向量一致
PASS | 往返：任意对象加密后原样解密（含中文、emoji、空字符串）
PASS | 密文格式：键顺序固定为 v、iv、ct
PASS | 篡改密文 1 位 → DECRYPT_FAILED
PASS | AAD 不符 → DECRYPT_FAILED
PASS | 错误密钥 → DECRYPT_FAILED
PASS | 恢复密钥：生成格式合法且可容错解析
PASS | psl: login.taobao.com → taobao.com
...（共 15 条 psl 样例，全部 PASS）
SUMMARY: 汇总：25 / 25 通过，全部 PASS
TITLE: PASS · 密钥坞加密自检
```

### 3.5 C1-9 本机冒烟（关键行，原样）

```
----- GET /shared/crypto.js -----
HTTP/2 200
content-security-policy: default-src 'self'; frame-ancestors 'none'
content-type: application/javascript; charset=utf-8
x-content-type-options: nosniff

----- GET /shared/psl.js -----
HTTP/2 200
content-type: application/javascript; charset=utf-8

----- GET /test/crypto.test.html -----
HTTP/2 200
content-security-policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'
content-type: text/html; charset=utf-8

----- GET /keydock.user.js -----
HTTP/2 200
content-type: application/javascript; charset=utf-8
body(first 120 bytes): // ==UserScript== // @name 密钥坞探针 ...

----- GET /api/v1/status -----
HTTP/2 200
content-type: application/json
body: {"inited":false,"serverTime":1797073443585,"sess":"new","version":"1.0.0"}

GET /shared/other.js -> 404
GET /test/../app.css -> 404
GET /test/nope.html -> 404

server.log:
2026-12-12T19:04:03+08:00 INFO  油猴脚本已打包: 5759 字节
2026-12-12T19:04:03+08:00 INFO  密钥坞启动: version=1.0.0 listen=127.0.0.1:18090 root=...
2026-12-12T19:04:03+08:00 INFO  收到退出信号，开始优雅关闭
2026-12-12T19:04:03+08:00 INFO  密钥坞已退出
```

### 3.6 C1-9 启动失败路径（关键行，原样）

```
===== A) KD_TEST_PAGES 未设置：/test/* 应为 404 =====
GET /test/crypto.test.html -> 404
GET /shared/crypto.js     -> 200

===== B) 空脚本：启动失败 =====
exit code: 1
stderr: 密钥坞启动失败: 油猴脚本未打包：请先运行 scripts/gen_userscript.sh 并重新构建

===== C) 数据目录不可写：启动失败（nobody 运行） =====
exit code: 1
stderr: 密钥坞启动失败: store: directory not writable: /tmp/kd-smoke-nobody-stage1/root/data: open /tmp/kd-smoke-nobody-stage1/root/data/.kd_write_test: permission denied；请执行 chown -R 10001:10001 /tmp/kd-smoke-nobody-stage1/root
```

### 3.7 Docker 构建与容器冒烟

```
$ docker build --platform linux/amd64 --build-arg GOPROXY=... -t keydock:dev-stage1 .
... naming to docker.io/library/keydock:dev-stage1 ... DONE

$ docker image inspect keydock:dev-stage1 --format 'Size={{.Size}} User={{.Config.User}} Arch={{.Architecture}}'
Size=13789411 User=10001:10001 Arch=amd64

$ docker run ... keydock:dev-stage1
2026-12-12T19:07:03+08:00 INFO  油猴脚本已打包: 5759 字节
2026-12-12T19:07:03+08:00 INFO  密钥坞启动: version=1.0.0 listen=:10086 root=/kd
user.js: 200
```

镜像为 scratch（内含 `app/internal/userscript/embed/` 的打包脚本，无 `userscript/` 目录），`/keydock.user.js` 返回 200。

### 3.8 未运行项

- 真实浏览器（Edge）人工打开 `test/crypto.test.html`：按 stage1 验收清单第 4 条由 AWS Quick/用户执行。编码 Agent 尝试了 Windows Chrome headless，但 `--dump-dom` 在异步 PBKDF2 完成前就输出了（只捕获到第 1 条断言、汇总显示「运行中…」），因此不能作为浏览器实测结论；改用 Node DOM 垫片执行同一份内联脚本，25/25 PASS（见 3.4）。

## 4. 统计

- 首次编译通过模块数 / 总数：**8 / 8**（config、store、logx、tlsreload、api、userscript、web、cmd/keydock），均 `go build` + `go vet` 通过。
- Go 单元测试通过数 / 总数：**32 / 32**（api 9、config 5、logx 5、store 5、tlsreload 5、userscript 3）。
- Node 单元测试通过数 / 总数：**23 / 23**（crypto 17、psl 6）。
- 测试页断言（Node DOM 垫片）：**25 / 25**；真实浏览器待验收。
- Docker 镜像：`keydock:dev-stage1`，amd64，13,789,411 字节（约 13.8 MB），`User=10001:10001`；容器冒烟后已删除。
- `go.mod` 直接依赖数：**1**（`modernc.org/sqlite`，未新增任何依赖）。

## 5. 问题

1. **本机 Node 的 `node --test <目录>` 不扫描目录**  
   - 现象：`node --test test/` 报 `Cannot find module '/mnt/e/app/password/test'`；`node --test 'test/*.test.js'` 正常。  
   - 根因：本机 Node v22.23.2 把目录位置参数按 CommonJS 目录模块解析。  
   - 处理：新增 `test/index.js` 显式 `require` 两个测试文件，`node --test test/` 通过 23/23。官方 Node 若同时扫描目录，可能重复执行用例，但仍应全部通过。

2. **Chrome headless 无法等待异步断言完成**  
   - 现象：`--dump-dom` 只输出首条 PASS，汇总仍为「运行中…」。  
   - 根因：`--virtual-time-budget` 不推进真实 Web Crypto 异步计算。  
   - 处理：用 Node + 最小 DOM 垫片执行同一份测试页内联脚本，25/25 PASS；真实 Edge 实测留给验收。

3. **`gen_userscript.sh` 生成标记的位置**  
   - 接口要求副本「在文件头注明」生成标记，同时又要求与源脚本「内容一致」，两者不能同时逐字节成立；且油猴元数据块必须位于脚本首行。  
   - 处理：标记 `// 由 gen_userscript.sh 生成，勿手改` 放在 `// ==/UserScript==` 之后（文件头部、元数据块之外），保证元数据块仍在首行；去掉该行后与源文件逐字节一致（`TestRawEmbedded` 已断言）。见第 7 节疑问 1。

4. **容器冒烟首次失败**  
   - 现象：容器启动即退出，提示缺少 `/certs/fullchain.pem`。  
   - 根因：临时证书文件名为 `cert.pem/key.pem`，未传 `KD_CERT/KD_KEY`。  
   - 处理：传入 `KD_CERT=/certs/cert.pem KD_KEY=/certs/key.pem` 后通过；非代码问题。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. `app/internal/userscript/embed/probe.user.js` 与 `userscript/probe.user.js` 的「内容一致」：接口同时要求副本带生成标记，无法逐字节相同。当前实现为「副本 = 源文件 + 元数据块后一行标记」，去掉标记行后逐字节一致。若验收要求严格逐字节相等，请确认是删除标记，还是把标记移到独立文件（如 `embed/README`）。  
2. `api.Deps` 新增 `TestPages bool`、`TestFS fs.FS` 两个可注入字段（接口文档未列出，但 `/test/*` 需要）。未改动任何既有签名；是否可接受？  
3. `/test/*` 的页面来源：当前由 `main` 在运行目录/可执行文件相邻目录查找 `test/`（`os.DirFS`），仅 `KD_TEST_PAGES=1` 时提供。正式 scratch 镜像没有 `test/`，即使误开该变量也只会 404。是否符合接口 3.3 预期，还是希望把测试页也 `go:embed` 进二进制？  
4. 测试页需要内联脚本，`/test/*` 的 CSP 单独放宽为 `script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'`；`/`、`/shared/*`、`/api/*` 仍为阶段 0 的严格 CSP。请确认该放宽仅限测试页可接受。  
5. `test/index.js` 是为兼容本机 Node 的目录参数解析而加的汇总入口，不是测试用例。若验收环境 Node 行为不同，是否需要删除？  
6. 本阶段构建产生了本地镜像 `keydock:dev-stage1`（未推送、未删除），容器已清理。如需删除镜像请告知。
