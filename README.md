# 密钥坞 KeyDock

> 版本：v1.5.6 · by Mr lin

自建的浏览器密码库：用油猴脚本替代浏览器自带密码管理，登录时提示保存、再次打开自动填写；所有数据在浏览器端加密后存到自己的 NAS（飞牛 fnOS + Docker），多台电脑、多种浏览器共用同一个密码库，服务端只保存密文。附带网页管理后台，用于导入浏览器密码、管理账号、备份恢复。

## 当前状态

- `VERSION` = `1.5.6`：端到端加密密码库、管理后台、油猴脚本与局域网免密模式均已交付并在真实 NAS 上实机验证；脚本自带版本自检与常驻更新提示。
- 发布见 [GitHub Releases](https://github.com/mylxnet/KeyDock/releases)（含油猴脚本与版本说明）；镜像位于阿里云容器镜像仓库 `registry.cn-hangzhou.aliyuncs.com/mylxnet/keydock`；从源码构建见下文。
- 版本流水、踩坑记录与待办见 [doc/PROJECT_STATE.md](doc/PROJECT_STATE.md)。

## 功能特性

端到端加密
- PBKDF2-SHA256（60 万次）派生主密钥，HKDF 分离出登录凭证与包装密钥，AES-256-GCM 加密每条记录。
- 服务端只知道记录 ID、版本号、修改时间与删除标记，拿不到网址、用户名、密码、分组名。
- 仅监听 HTTPS；恢复密钥可在忘记主密码时重设，重设后旧的恢复密钥自动作废。

油猴脚本
- 页面内界面：顶部居中细条（青色＝已解锁可用、灰色＝未解锁）悬停下滑展开灵动岛，解锁、锁定、同步、保存与提示都在岛内完成；密码框内右侧的小钥匙是唯一填写入口。
- 提示不打扰：结果提示 1.2 秒消失；保存提示与未解锁输入 12 秒无操作收回，鼠标停在岛上暂停倒计时。
- 登录页识别（同页表单、分步登录、iframe、单页应用路由切换），单个账号自动填写，多个账号弹 Edge 风格列表选择。
- 登录提交后提示保存：库里没有则「保存」，密码变了则「更新」，完全一致不打扰；支持「此网站永不保存」。
- 会话共享：解锁一次，所有标签页与同主域 iframe 共用；`kd_sess` 是 7 天有效的持久 cookie，关浏览器后 7 天内重新打开也无需再输主密码，超过 7 天或手动锁定后才需要。
- 离线可用：断网时用本地密文缓存填写，新保存的账号进队列，联网后自动补传。
- HTTP 站点不自动填写，只在密码框内右侧显示小钥匙，点选账号后才填。
- 填写只赋值并派发 `input` / `change`，不改网页元素样式、不自动提交。

内网免密模式（`KD_LAN_LISTEN` 启用）
- 同一进程多开一个 HTTP 监听，用 `http://内网IP:端口` 访问；只放行私网与回环来源，其余来源直接 403，不信任 `X-Forwarded-For`。
- 内网版与公网版都匹配所有网站，按使用环境二选一安装：家里装内网版、公司装公网版；公网版额外 `@exclude` 私网段，两份脚本的会话用不同存储键，互不覆盖。
- 内网来源登录令牌 90 天、剩余不足 24 小时自动续签，首次输入一次主密码后长期免输；公网来源仍是 7 天。
- 内网 http 页面没有 `crypto.subtle`，后台自动改用纯 JS 加密后端（与原生后端逐字节一致），所以内网也能打开完整管理后台。
- 设置页新增「吊销内网会话」：epoch +1，内网版脚本下次打开发现不一致就丢弃会话、重新要求主密码。
- 内网域名（如 `nas.lan`）可在设置页填写，写进内网版脚本的 `@match`。

管理后台
- 账号列表、搜索、分组、新增/编辑/删除（软删除，90 天内可找回）、历史版本（每账号保留最近 10 版）。
- 导入浏览器与密码管理器的 CSV（Chrome / Edge / Firefox / Bitwarden / LastPass / KeePassXC / 1Password / Apple 密码 / Dashlane / NordPass / RoboForm）：浏览器内解析与预览，重复账号逐条选择保留方式；备注、TOTP、分组不入库，但会在预览里提示忽略条数。
- 设备与解锁记录：每台设备可改名、删除、查看解锁记录（每设备保留 100 条），可一键退出所有设备。
- 设置：备份频率与保留份数、备份目录浏览、立即备份、导出、从列表或文件恢复、修改主密码、关于页。

备份
- SQLite `VACUUM INTO` 生成一致性快照，默认每天 03:00、保留 30 份（时区默认 Asia/Shanghai）。
- 修改主密码前、恢复前自动备份；恢复失败自动回滚。

## 技术栈

| 层 | 选型 |
|---|---|
| 服务端 | Go 1.22+，单静态二进制 |
| 路由 | Go 标准库 `net/http`（1.22 路由），零第三方 Web 框架 |
| 数据库 | SQLite（`modernc.org/sqlite`，纯 Go，免 CGO） |
| 前端 | 原生 HTML / CSS / ES2020 JS，无框架、无构建工具，`go:embed` 打包 |
| 加密 | 后台用原生 Web Crypto；脚本用纯 JS 后端（`@noble/hashes 1.8.0`、`@noble/ciphers 1.3.0`，MIT），密文格式一致 |
| 脚本 | Tampermonkey（`GM_xmlhttpRequest` / `GM_getValue` / `GM_setValue`，不注册菜单项） |
| 部署 | Docker（`linux/amd64`，`scratch` 基础镜像，非 root UID 10001） |

## 目录结构

```
.
├── app/                       Go 服务端
│   ├── cmd/keydock/           程序入口（读配置、开库、起 HTTPS、跑调度器）
│   ├── internal/
│   │   ├── api/               HTTP 路由、请求校验、错误响应
│   │   ├── auth/              登录校验、令牌签发/续签/吊销、限流锁定
│   │   ├── backup/            定时/手动备份、保留清理、恢复
│   │   ├── config/            环境变量解析与校验
│   │   ├── lan/               内网通道来源判定、403 护栏、内网地址探测
│   │   ├── logx/              标准输出 + 文件日志（按天滚动保留 14 天，脱敏）
│   │   ├── store/             SQLite 访问、迁移、事务
│   │   ├── sync/              增量拉取、批量写入、冲突判断
│   │   ├── tlsreload/         证书加载与热更新
│   │   └── userscript/        脚本注入版本号与服务端地址
│   └── web/                   管理后台静态页（go:embed）
│       ├── index.html app.css icon.svg
│       ├── app.js ui.js vault.js
│       └── shared/            crypto.js psl.js api.js csv.js（后台与脚本共用；内网 http 通道改用同源的 crypto-pure.js）
├── userscript/                油猴脚本源码（构建时拼接成单文件）
│   ├── keydock.user.js        元数据头 + 脚本主体 + 拼接占位行
│   ├── crypto-pure.js         纯 JS 加密后端
│   ├── cache.js               本地密文缓存与离线队列
│   └── vendor/noble/          @noble/hashes、@noble/ciphers（原样入库，含 LICENSE）
├── test/                      前端/脚本测试、测试页与接口冒烟脚本
├── test_codebuddy/            测试侧补充的 JS 与 Go 测试
├── scripts/                   build.sh、gen_userscript.sh、gen_vectors.js
├── prototype/                 已确认的界面 demo
├── doc/                       设计与技术文档
├── deploy/                    部署文件：Dockerfile、compose.yaml、compose.fixed.yaml
├── VERSION                    版本号唯一来源
├── README.md
└── CHANGELOG.md
```

运行时数据（容器内）：`/kd/data/keydock.db`、`/kd/data/logs/keydock-YYYY-MM-DD.log`、备份默认写到 `/kd/backup`。

## 部署（飞牛 NAS / Docker）

前提：一台 x86_64 的飞牛 fnOS（或任何支持 Docker 的 Linux）；一张覆盖所用域名的证书（`fullchain.pem` + `privkey.pem`）；路由器/防火墙放行 10086/tcp（IPv6 也要放行）。

简要步骤（完整说明见 [doc/DEPLOY.md](doc/DEPLOY.md)）：

1. 准备数据目录与证书目录，数据目录属主设为 `10001:10001`。
2. 用 compose 启动容器：`KD_PUBLIC_URL` 必填，端口默认 `10086`，挂载 `/kd`（读写）与 `/certs`（只读）。
3. 浏览器打开 `https://<你的NAS域名>:10086`，设置主密码并离线保存恢复密钥。
4. 在「导入」页导入浏览器或密码管理器导出的 CSV，导入后删除本地 CSV。
5. 每台电脑装 Tampermonkey，打开 `https://<你的NAS域名>:10086/keydock.user.js` 安装脚本（也可在后台「设置 → 关于」点「安装油猴脚本」）。
6. 打开任意网站，首次填写时输入主密码解锁。

## 从源码构建

在 WSL（Debian/Ubuntu）中执行，依赖 Go 1.22+、Node 18+（仅测试用）、Docker（构建镜像用）。使用国内源：

```bash
git clone <仓库地址> keydock && cd keydock
export GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct

# 1) 生成 go:embed 用的脚本副本（改动 userscript/ 后必须重跑）
bash scripts/gen_userscript.sh

# 2) 只构建本机二进制
cd app && CGO_ENABLED=0 go build -trimpath \
  -ldflags "-s -w -X main.version=$(cat ../VERSION)" -o keydock ./cmd/keydock

# 3) 或完整构建：先跑 Go 测试，再产出 linux/amd64 二进制与 Docker 镜像
KEYDOCK_IMAGE=keydock:v1.5.6 bash scripts/build.sh
```

`scripts/build.sh` 的输出：`$HOME/build/keydock/out/keydock` 与镜像 `keydock:v1.5.6`（可用 `KEYDOCK_OUT` / `KEYDOCK_IMAGE` 覆盖，`GOPATH`、`GOCACHE`、`GOPROXY` 同样可用环境变量覆盖）。

## 测试

```bash
# Go 单元测试（含竞态检测）
cd app && go test -race -count=1 ./...

# 脚本与前端模块测试（Node 内置 test runner）
node --test test/
node --test test_codebuddy/js/

# 接口冒烟（需要本机已启动服务）
bash test/test_api.sh
bash test/test_sync.sh
bash test/test_backup.sh
```

本地表单识别测试页：`node test/serve_forms.mjs`，提供 HTTP 8099 与 HTTPS 8443 两套页面（含同页、分步、iframe、单页应用用例）。服务端测试页只在 `KD_TEST_PAGES=1` 时挂载，正式部署请保持关闭。

测试记录按阶段存放在 `doc/tasks/stage*_test_report.md`。

## 配置项

| 环境变量 | 默认值 | 说明 |
|---|---|---|
| `KD_ROOT` | `/kd` | 根目录，库文件、日志、备份都在其下 |
| `KD_LISTEN` | `:10086` | HTTPS 监听地址 |
| `KD_CERT` | `/certs/fullchain.pem` | 证书链文件 |
| `KD_KEY` | `/certs/privkey.pem` | 私钥文件 |
| `KD_PUBLIC_URL` | 开发期示例域名 | 对外访问地址，用于脚本注入与 `@connect`；**部署时必须显式设置** |
| `KD_LOG_LEVEL` | `INFO` | 只接受 `DEBUG` / `INFO` / `WARN` / `ERROR` |
| `KD_CERT_CHECK` | `6h` | 证书检查间隔，必须大于 0 |
| `KD_TOKEN_TTL` | `168h` | 公网来源令牌有效期，必须不小于 `1m` |
| `KD_LAN_LISTEN` | 不设置 | 内网 http 监听地址（如 `:10087`，**必须与 `KD_LISTEN` 不同**）；为空表示不启用内网免密通道 |
| `KD_LAN_TTL` | `2160h` | 内网来源令牌有效期（90 天），必须不小于 `1m` |
| `KD_LAN_DOWNLOAD_ONLY_PRIVATE` | `1` | 内网版脚本是否只允许私网来源下载；只接受空、`0`、`1` |
| `KD_TEST_PAGES` | 不设置 | 只接受空、`0`、`1`；`1` 时挂载 `/test/*` 测试页，仅开发用 |
| `TZ` | `Asia/Shanghai` | 时区，影响日志与备份调度 |

配置非法时程序拒绝启动并打印具体变量名，不会静默降级。

## 使用方法

1. 按 [doc/DEPLOY.md](doc/DEPLOY.md) 部署并完成初始化（主密码 + 恢复密钥）。
2. 后台「导入」页导入浏览器或密码管理器导出的 CSV，处理重复项后上传。
3. 每台电脑安装油猴脚本，首次填写时解锁；浏览器开着只解锁一次。
4. 日常：登录页自动填写并提示保存；新账号可在后台编辑分组；断网时仍可填写，联网后自动补传。
5. 定期在「设置」页确认备份正常，并导出重要备份到其它位置。
6. 忘记主密码时用恢复密钥重设；重设后所有设备需重新解锁。

## 常见问题

**容器启动后立刻退出。**
多半是 `/kd` 目录不可写：容器以 UID 10001 运行，需在宿主机执行 `chown -R 10001:10001 <数据目录>`。日志会明确提示数据目录与建议命令。

**启动报证书错误。**
证书路径不存在、私钥不配对或权限不可读。服务端不会降级为 HTTP，直接拒绝启动并在 stderr 打印证书路径。

**浏览器提示证书不受信任。**
自签证书需在每台设备上导入信任，否则后台打不开、脚本也无法请求接口。建议用受信任的证书（如 Let's Encrypt）并确保覆盖所用域名。

**HTTP 网站里脚本不能用。**
HTTP 页面不是安全上下文，`crypto.subtle` 不可用。脚本已统一改用纯 JS 加密后端，正常可以解锁，但 HTTP 站点一律不自动填写，只显示入口。若报「缺少加密束」，说明脚本没加载完整或装了重复脚本：只保留篡改猴，删除浏览器里的同名脚本后重装。

**关掉浏览器后再打开，还是要解锁。**
正常应在 7 天内免解锁：`kd_sess` 是 7 天有效的持久 cookie。若仍然每次都要输，检查三处：浏览器拦截了跨站 cookie（表现为每个标签页都要解锁，安全不受影响）；浏览器设置了「退出时清除 cookie」；距上次解锁已超过 7 天。想立刻回到锁定状态，在岛内菜单点「锁定」即可。

**脚本里看不到任何界面。**
确认脚本已安装并启用、当前站点没有被「此网站永不保存」标记、页面确实有可见密码框；再打开浏览器控制台看是否有报错。

**外网访问不通。**
服务默认只开 HTTPS。检查：容器是否在运行、`ss -tlnp | grep 10086` 是否有监听、路由器/防火墙是否放行 10086、`KD_PUBLIC_URL` 是否与证书域名一致。仅 IPv6 的网络环境需要 IPv6 放行。

**断网时保存的账号，恢复网络后没出现。**
联网后把鼠标移到顶部细条，在岛内点「同步」即可补传：离线解锁不带令牌，这一步会要求在岛内再输一次主密码，输完自动补传；也可以刷新页面重新解锁，效果相同。补传成功后回到当前页面即可看到。

**忘记主密码怎么办。**
用初始化时保存的恢复密钥在解锁页重设主密码；重设会生成新的恢复密钥，旧的作废。没有恢复密钥则无法解密数据，只能从备份恢复并用备份对应的主密码解锁。

**内网地址打不开 / 下载不到内网版脚本。**
先确认容器映射了内网端口并且设置了 `KD_LAN_LISTEN`（如 `:10087`，不能与 `KD_LISTEN` 同端口），访问地址形如 `http://192.168.1.10:10087`。内网版脚本只允许私网来源下载，用外网域名打开设置页时按钮是灰的，会提示改用内网地址。

**内网版脚本为什么还要输一次主密码？**
加密模型决定的：服务端只有密文，解出库密钥必须在本机用主密码推导。内网版只在首次输一次，之后令牌 90 天且自动续签，刷新、重开浏览器、重启 NAS 都不用再输。

**想立刻让所有内网设备重新输主密码。**
设置页点「吊销内网会话」，服务端代次 +1；各设备的内网版脚本下次打开发现代次不一致，就会丢弃本地会话并要求重新输入。

## 已知限制

- 单用户，一个密码库；不做多用户与共享。
- 不提供密码生成器、密码健康检查、备注字段、手机端、自动提交登录、明文 CSV 导出。
- 浏览器自带的密码管理器与本脚本互不相干：脚本不会读取也不会关闭浏览器的填充下拉，建议在同一浏览器里关闭「保存密码 / 自动填充」，避免两套提示并存。
- 外网仅 IPv6 时，IPv4-only 网络按离线处理。
- 刷新管理后台页面需重新解锁（库密钥只在内存）；管理后台不参与脚本的会话共享。
- 保存提示暂不支持选择分组，分组在后台调整。
- 本地缓存上限 80 万字符、离线队列上限 200 条 / 40 万字符，超限时保留旧缓存并拒绝入队，联网后全量同步。
- 内网通道是 HTTP 明文：同网段的设备或抓包工具能看到内网请求里的凭据，访客 Wi-Fi 或不可信设备同网段时应停用内网通道（清空 `KD_LAN_LISTEN`）改用 https。
- 内网版的库密钥长期存在浏览器脚本存储里，拿到该浏览器 profile 等同拿到密码库；共享电脑不要装内网版。
- 吊销只作用于「下次打开」：已经打开的标签页仍可用内存里的库密钥，需要手动锁定或关闭页面。
- 内网版与公网版**二选一安装**：两者都匹配所有网站，同时装会在同一页面上跑两份脚本；换环境时先卸载另一份。

## 文档

- [doc/DESIGN.md](doc/DESIGN.md)：设计方案（需求、安全设计、数据结构、界面与交互）
- [doc/PROJECT.md](doc/PROJECT.md)：详细技术方案（模块、接口、流程、错误处理）
- [doc/PROJECT_STATE.md](doc/PROJECT_STATE.md)：项目状态、踩坑记录、已知限制、待办
- [doc/DEPLOY.md](doc/DEPLOY.md)：部署手册（飞牛 NAS / Docker、证书、备份、排障）
- [doc/HANDOVER.md](doc/HANDOVER.md)：早期交接说明
- `doc/tasks/`：各阶段任务、验收与测试报告

---

v1.5.6 by Mr lin
