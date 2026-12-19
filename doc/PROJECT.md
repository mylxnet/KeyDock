# 密钥坞 KeyDock 详细技术方案

> 版本：v1.0.0（技术方案稿） · 日期：2026-12-12 · by Mr lin
> 状态：已确认（2026-12-12）
> 依据：`doc/DESIGN.md`（已确认）、`prototype/index.html`（已确认的界面标准）。三者冲突时：界面以 demo 为准，其余以 DESIGN.md 为准，本文件按其修订。

---

## 1. 模块划分

| 模块 | 位置 | 职责 |
|---|---|---|
| crypto | `app/web/shared/crypto.js` | PBKDF2/HKDF/AES-GCM、密钥包装、恢复密钥编解码；后台与油猴脚本共用同一份文件 |
| crypto（纯 JS 后端） | `userscript/vendor/noble/` | `@noble/hashes 1.8.0` / `@noble/ciphers 1.3.0`（MIT，零依赖）；HTTP 页面没有 `crypto.subtle` 时由脚本使用，参数与密文格式与原生后端一致 |
| psl | `app/web/shared/psl.js` | 精简版公共后缀列表 + `baseDomain(host)` |
| api 客户端 | `app/web/shared/api.js` | 封装请求、令牌、静默续签；后台用 `fetch`，脚本注入 `GM_xmlhttpRequest` 适配器 |
| 服务端 main | `app/cmd/keydock` | 读配置、打开库、启动 HTTPS、调度器 |
| config | `app/internal/config` | 环境变量 → 配置结构 |
| store | `app/internal/store` | SQLite 访问、迁移、事务 |
| auth | `app/internal/auth` | 登录校验、令牌签发/续签/吊销、限流与锁定 |
| api | `app/internal/api` | HTTP 路由、请求校验、错误响应 |
| sync | `app/internal/sync` | 增量拉取、批量写入、冲突判断、历史裁剪 |
| backup | `app/internal/backup` | 定时/手动备份、保留清理、恢复、目录浏览 |
| device | `app/internal/device` | 设备清单、解锁记录、裁剪到 100 条 |
| tlsreload | `app/internal/tlsreload` | 证书加载与 6 小时热更新 |
| logx | `app/internal/logx` | 标准输出 + 文件日志，按天滚动保留 14 天，脱敏 |
| web | `app/web/` | 后台静态页（`go:embed`） |
| userscript | `userscript/` | 脚本源码；构建时拼接 shared 模块、注入版本号与服务端地址 |

## 2. 目录结构

```
password/
├── app/
│   ├── go.mod  go.sum
│   ├── cmd/keydock/main.go
│   ├── internal/{config,store,auth,api,sync,backup,device,tlsreload,logx}/
│   └── web/
│       ├── index.html  app.css  app.js  icon.svg
│       └── shared/{crypto.js,psl.js,api.js}
├── userscript/
│   ├── header.tpl.js        元数据模板（@version/@updateURL 等占位）
│   ├── main.js  detect.js  ui.js  cache.js  sync.js
│   └── vendor/noble/        纯 JS 加密库（@noble/hashes 1.8.0、@noble/ciphers 1.3.0，MIT）
├── test/
│   ├── go/                  Go 单元测试（与包同目录的 *_test.go 亦可，统一由 scripts/test.sh 运行）
│   ├── crypto.test.html     浏览器测试页（测试向量）
│   ├── forms/               表单识别测试页（同页/分步/iframe/SPA）
│   └── test_api.sh          接口冒烟测试
├── deploy/  Dockerfile  compose.yaml  compose.fixed.yaml
├── scripts/ build.sh  test.sh  push.sh  gen_userscript.sh
├── prototype/index.html
├── doc/  DESIGN.md  PROJECT.md  PROJECT_STATE.md  DEPLOY.md  tasks/
├── VERSION  CHANGELOG.md  README.md  .gitignore
```

## 3. 加密方案（crypto.js）

| 项 | 参数 |
|---|---|
| KDF | PBKDF2-HMAC-SHA256，600,000 次，salt 16 字节随机 |
| 主密钥 MK | 256 位，`CryptoKey` 不可导出（HKDF 基键） |
| 派生 | HKDF-SHA256：`info="keydock-auth-v1"` → AuthKey 32 字节；`info="keydock-wrap-v1"` → WK（AES-GCM 256） |
| 库密钥 VK | 随机 256 位；被 WK 包装（AES-GCM，12 字节 IV） |
| 恢复密钥 RK | 随机 150 位，编码为 30 个 Base32（去 0/O/1/I）字符，分 6 组 × 5 位；派生方式同主密码（独立 salt），得到 WK_rk 包装同一 VK；另派生 RecoveryAuth 供服务端校验 |
| 记录加密 | AES-256-GCM，每次随机 12 字节 IV，AAD = `itemId + ":" + rev` 防密文挪用 |
| 密文格式 | JSON `{v:1, iv:base64, ct:base64}` |
| 服务端存 AuthKey | `auth_hash = SHA256(server_salt ‖ AuthKey)`，常数时间比较 |

主要函数：`deriveMaster(pw,salt,iter)`、`deriveAuth(mk)`、`wrapVK/unwrapVK`、`encItem(vk,obj,aad)`、`decItem(vk,c,aad)`、`newRecoveryKey()`、`parseRecoveryKey(s)`。

### 3.1 油猴脚本的纯 JS 后端（2026-12-13 确认）

浏览器只在安全上下文暴露 `crypto.subtle`。2026-12-13 在 Edge 151 + Tampermonkey 5.5.1 实测：HTTP 页面 `isSecureContext=false`，沙箱内 `crypto.subtle` 为 `undefined`；HTTPS 页面可用。据此确认：**脚本统一用纯 JS 后端**，不按 scheme 分叉。

- 依赖版本与文件（原样 vendored，构建时拼接，保留 LICENSE）：
  - `@noble/hashes 1.8.0`：`pbkdf2.js`、`sha2.js`、`hmac.js`、`utils.js`、`crypto.js`、`_assert.js`
  - `@noble/ciphers 1.3.0`：`aes.js`、`utils.js`、`_polyval.js`、`crypto.js`、`_assert.js`
- 参数与格式不变：PBKDF2-SHA256 60 万次、HKDF-SHA256、AES-256-GCM（12 字节随机 IV）、`{v:1, iv, ct}`、AAD 规则不变。
- 实测耗时（Edge 151，HTTP 页面）：PBKDF2 60 万次约 1.2 秒；AES-256-GCM 加+解密约 1.4 ms；未压缩模块约 58 KB。
- 互通要求：原生（后台）与纯 JS（脚本）两路必须输出逐字节一致；测试用同一组固定向量，并做「后台密文→脚本解密」「脚本密文→后台解密」双向用例。
- 实现约束：`KDCrypto` 对外 API 名保持不变；不导出、不持久化 MK/VK 明文；随机数只用 `crypto.getRandomValues`。
- HTTP 站点一律不自动填：仅在页面显示小图标，用户点选账号后才填，并保留风险提示；HTTPS 站点按 6.3 规则自动填。

## 4. 数据库（SQLite，WAL 模式）

```sql
CREATE TABLE vault(id INTEGER PRIMARY KEY CHECK(id=1), kdf_salt BLOB, kdf_iter INT,
  server_salt BLOB, auth_hash BLOB, wrapped_vk TEXT,
  rk_salt BLOB, rk_auth_hash BLOB, wrapped_vk_rk TEXT,
  vault_version INT, schema_version INT, created_at INT);
CREATE TABLE items(id TEXT PRIMARY KEY, cipher TEXT, rev INT, updated_at INT,
  server_at INT, deleted INT DEFAULT 0, deleted_at INT);
CREATE INDEX idx_items_server_at ON items(server_at);
CREATE TABLE item_history(id INTEGER PRIMARY KEY, item_id TEXT, cipher TEXT, rev INT,
  updated_at INT, replaced_at INT, reason TEXT);   -- edit/conflict/import/restore/delete
CREATE TABLE groups(id TEXT PRIMARY KEY, cipher TEXT, sort INT, updated_at INT, server_at INT, deleted INT DEFAULT 0);
CREATE TABLE never_save(id TEXT PRIMARY KEY, cipher TEXT, server_at INT, deleted INT DEFAULT 0);
CREATE TABLE settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE devices(id TEXT PRIMARY KEY, name TEXT, kind TEXT, first_at INT, last_at INT, last_ip TEXT);
CREATE TABLE sessions(token_hash BLOB PRIMARY KEY, device_id TEXT, created_at INT, expires_at INT);
CREATE TABLE unlock_log(id INTEGER PRIMARY KEY, device_id TEXT, at INT, ip TEXT, result TEXT);
CREATE TABLE backups(file TEXT PRIMARY KEY, kind TEXT, size INT, created_at INT);
```

- 时间统一为 Unix 毫秒；`server_at` 由服务端单调递增生成，用于增量同步。
- 历史：每个 `item_id` 只保留最近 10 条（写入后同一事务内裁剪）。
- 解锁记录：每个 `device_id` 只保留最近 100 条。
- 软删除的条目在「已删除」列表可找回；删除满 90 天后由调度器每天彻底清除（连同其历史版本）。
- `schema_version` 用于以后迁移；启动时自动执行迁移。

## 5. 接口（HTTPS，JSON，前缀 `/api/v1`）

除标注外均需 `Authorization: Bearer <token>`；所有请求带 `X-KD-Device: <设备ID>`。

| 方法 路径 | 说明 |
|---|---|
| GET `/status`（免认证） | `{inited, version, serverTime}` |
| POST `/init`（免认证，仅未初始化时） | 提交 kdf 参数、AuthKey、wrapped_vk、RK 相关字段 |
| GET `/prelogin`（免认证） | 返回 `kdf_salt, kdf_iter`（未初始化返回 404） |
| POST `/login`（免认证） | `{authKey, deviceName, kind}` → `{token, expiresAt, wrappedVK}`；写设备与解锁记录 |
| POST `/recover/prelogin`、`/recover`（免认证） | 恢复密钥校验 → 一次性令牌 → 提交新主密码包装与新 RK |
| POST `/token/refresh` | 静默续签（7 天） |
| POST `/logout` | 吊销当前令牌 |
| GET `/sync?since=<server_at>` | 增量返回 items/groups/never_save 变化及 `cursor` |
| POST `/sync/push` | 批量 upsert：`[{id, cipher, rev, updatedAt, deleted}]`；返回每条结果（accepted / superseded） |
| GET `/items/{id}/history` / POST `/items/{id}/restore` | 历史版本与恢复 |
| POST `/rekey/begin`、`/rekey/commit` | 修改主密码：begin 触发 pre_change 备份并下发全部密文（含历史）；commit 一次事务替换 |
| GET/PUT `/settings/backup` | 备份设置 |
| GET `/fs/dirs?path=` / POST `/fs/mkdir` | 根目录下目录浏览与新建 |
| GET `/backups` / POST `/backups` / DELETE `/backups/{file}` | 列表、立即备份、删除（自动备份不可删） |
| GET `/backups/{file}/download` | 导出 |
| POST `/backups/{file}/restore`、POST `/restore/upload` | 恢复 |
| GET `/devices` / PATCH `/devices/{id}` / DELETE `/devices/{id}` | 设备清单、改名、删除（连同记录并吊销令牌） |
| GET `/devices/{id}/unlocks` / DELETE `/unlocks/{id}` | 解锁记录 |
| POST `/unlocks/offline` | 补传离线解锁记录 |
| POST `/sessions/revoke-all` | 退出所有设备 |
| GET `/keydock.user.js`（免认证，非 /api 前缀） | 脚本分发；`/keydock.meta.js` 供更新检测 |

错误响应统一：`{error:{code, message}}`，code 如 `AUTH_FAILED`、`LOCKED`（带 `retryAfter`）、`RATE_LIMITED`、`NOT_INITED`、`CONFLICT`、`BAD_REQUEST`、`PATH_DENIED`、`DB_READONLY`。

## 6. 关键流程

### 6.1 同步与冲突
1. 客户端写入：本地生成新密文、`rev+1`、`updatedAt=本机时间`，先写本地缓存，再入队 push。
2. 服务端收到一条：
   - 无记录 → 插入。
   - `incoming.updatedAt > current.updatedAt` → 旧版本写历史（reason=conflict 或 edit），覆盖。
   - 否则 → 把来稿写入历史（reason=conflict），返回 `superseded` 与当前版本。
3. 客户端拉取：`GET /sync?since=cursor`，合并到本地缓存，更新 cursor。
4. 时钟：`/status.serverTime` 与本机相差 > 5 分钟时提示。

### 6.2 油猴脚本解锁状态（阶段 0 验证 cookie，5b 落地共享）
- 服务端在请求不带 `kd_sess` 时下发会话 cookie `kd_sess=<随机>; Path=/; Secure; HttpOnly; SameSite=None`（无 Expires），浏览器关闭即消失。
- 脚本解锁后把 `{v:1, token, vk(base64)}` 存入 `GM_setValue('kd.session')`，并立即带 cookie 请求一次 `/status`，确保服务端已下发 `kd_sess`。
- 复用前带 cookie 请求 `/status`：`sess=new`（浏览器重开）或请求失败即清空 `kd.session` 并要求重新解锁；`sess=kept` 才 `api.setToken` + `vault.resumeVK` + `sync`。
- 说明：VK 以 base64 明文暂存在 Tampermonkey 存储（仅脚本可读），不做无效的「再包一层」；取舍见 DESIGN 4.11。
- 实测：Chrome、Edge、Firefox 完全关闭浏览器后均为 `sess=new`；GM_cookie 在 localhost 下写入失败，不采用。
- 注意：Edge「启动增强」或「继续上次浏览」会让浏览器后台常驻，此时不会锁定，写入 README 故障排查。

### 6.3 表单识别（脚本内 detect 逻辑）
- 候选密码框：`input[type=password]` 且可见（尺寸 > 0、非 `display:none`/`visibility:hidden`、不在屏幕外）。
- 用户名框：同表单内密码框之前最近的 `text/email/tel` 框，参考 `autocomplete`、`name/id` 含 user/login/email/phone/account 的权重。
- 注册/改密页识别：可见密码框不为 1 个，或 `autocomplete=new-password` → 不自动填写，也不提示保存。
- 提交捕获：`submit` 事件、提交按钮 click、密码框 Enter；SPA 用每 1.5 秒比对 URL 的方式重试识别。
- 分步登录：只有用户名框（无可见密码框）的表单提交时，把 `{baseDomain, username, at}` 存入 `GM_setValue('kd.step')`，5 分钟有效；密码页用户名框为空时自动补上，保存提示也用这个用户名。
- 待保存凭据：`GM_setValue('kd.pending')` 暂存 60 秒（提交时立即写），跳转后的新页面在解锁状态下弹出保存提示；只消费一次。
- iframe：脚本在 frame 内运行；`ancestorOrigins` 最外层（取不到时用 `document.referrer`）的主域与当前 frame 主域相同才自动填写，不同或取不到时只在框内显示入口，点击后才填。
- 填写：使用原生 setter（`HTMLInputElement.prototype.value` 的 setter）赋值并派发 `input`、`change`；**不修改任何网页元素样式，不弹提示**。


### 6.4 修改主密码
begin（服务端备份 pre_change）→ 客户端解密全部 items/history/groups/never_save → 生成新 VK、新 salt、新 RK → 重新加密 → commit（单事务替换，`vault_version+1`，吊销其他令牌）→ 显示新恢复密钥。中途失败不提交。

### 6.5 恢复
校验文件（SQLite 头、`vault` 表、`schema_version` 不高于当前）→ 备份当前库（pre_restore）→ 关闭连接 → 原子替换（写临时文件后 rename）→ 重新打开、`integrity_check` → 吊销所有令牌。

### 6.6 备份
调度器每分钟检查一次是否到达设定时间；`VACUUM INTO '<备份目录>/keydock-auto-YYYYMMDD-HHMMSS.db'`；成功后按保留份数清理 `auto` 类；失败记日志并设置 `backup_last_error`，后台显示红色提醒。

## 7. 安全实现细节

- 登录限流：同 IP 连续失败 5 次锁 15 分钟；全局每分钟 20 次登录；内存计数，重启清零。
- 普通接口：每令牌每秒 20 次；请求体上限 20 MB（导入、恢复上传），其余 1 MB。
- 令牌：32 字节随机，库中存 SHA-256；有效期 7 天。
- 路径：备份目录参数经 `filepath.Clean` 后必须位于 `/kd` 下，`EvalSymlinks` 再次校验，禁止 `data` 目录作为备份目录。
- 响应头：`Content-Security-Policy: default-src 'self'; frame-ancestors 'none'`、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer`、`Strict-Transport-Security: max-age=31536000`。
- CORS：不返回 `Access-Control-Allow-Origin`（脚本用 GM 请求不受影响）。
- 日志脱敏：禁止记录请求体、Authorization、cipher 字段；IP 与路径可记录。

## 8. 错误处理与容错

| 场景 | 处理 |
|---|---|
| 证书缺失/不可读 | 启动失败，日志写明路径；运行中热更新失败则继续使用旧证书并记 ERROR |
| 数据库 `integrity_check` 失败 | 进入只读模式（写接口返回 `DB_READONLY`），后台提示从备份恢复 |
| 磁盘满 / 备份目录不可写 | 返回明确错误；设置页保存目录时预先写入探测文件 |
| 网络超时 | 脚本 5 秒超时 → 离线；离线后按 60 秒起翻倍退避重试（最长 10 分钟），标签切回前台立即重试 |
| 推送部分失败 | 成功的出队并回填本地，失败的保留并指数退避（最长 10 分钟） |
| 离线解锁后连接恢复 | 离线解锁不带令牌：探测 `/status` 并提示待上传条数；在岛内点「同步」按提示输一次主密码（或刷新后解锁）即自动补传 |
| 本地缓存损坏 | 丢弃缓存，联网后全量拉取；离线主密码连续失败 5 次锁 15 分钟 |

## 9. 日志

- 格式：`2026-12-12T17:35:00+08:00 INFO  [api] POST /api/v1/login 200 12ms ip=192.168.1.23 dev=3f2a…`
- 级别：INFO / WARN / ERROR；`KD_LOG_LEVEL` 可改。
- 输出：stdout + `/kd/data/logs/keydock-YYYY-MM-DD.log`，保留 14 天。

## 10. 配置（环境变量）

| 变量 | 默认 | 说明 |
|---|---|---|
| `KD_ROOT` | `/kd` | 容器内挂载根目录 |
| `KD_LISTEN` | `:10086` | 监听地址 |
| `KD_CERT` / `KD_KEY` | `/certs/fullchain.pem` / `/certs/privkey.pem` | 证书 |
| `KD_PUBLIC_URL` | `https://nas.example.com:10086` | 写入脚本 `@connect`、`@updateURL` |
| `KD_LOG_LEVEL` | `INFO` | |
| `TZ` | `Asia/Shanghai` | 备份调度时区 |

## 11. 环境搭建（WSL `lxsyzd`，目录 `/mnt/e/app/password`）

1. 检查已有工具：`go version`、`docker version`、`node --version`（node 仅用于前端语法检查与浏览器测试辅助）。
2. Go 未安装或低于 1.22：从 `https://golang.google.cn/dl/` 下载 1.22.x 解压到 `~/.local/go`（不改系统目录）。
3. Go 代理：通过命令前缀设置 `GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`（不写全局配置）；Go 实际版本 1.27.0，代码按 1.22 写；SQLite 驱动锁定 `modernc.org/sqlite v1.35.0`（更高版本要求 Go 1.26）。
4. 依赖缓存与构建输出：`~/build/keydock`，不写入项目目录。
5. 浏览器测试：在 Windows 用 Edge 打开 `test/*.html`，或使用浏览器工具自动化。

## 12. 构建、打包与发布

- 版本号唯一来源：根目录 `VERSION`（如 `1.0.0`）。Go 用 `-ldflags "-X main.version=$(cat VERSION)"`；脚本 `@version` 由构建脚本注入；后台页面从 `/api/v1/status` 读取版本显示「v1.0.0 by Mr lin」。
- 油猴脚本构建：`scripts/gen_userscript.sh` 负责产出 `app/internal/userscript/embed/` 下的 embed 副本；脚本内容按「元数据头 → shared 模块（crypto/api/psl/vault）→ `userscript/vendor/noble/` 文件 → 脚本主体」顺序拼接，并注入版本号与 `KD_PUBLIC_URL`。
- `scripts/build.sh`：`set -eo pipefail` → 运行测试 → 生成 userscript → `CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath` → `docker build --platform linux/amd64 -f deploy/Dockerfile`。
- `deploy/Dockerfile`：多阶段，构建阶段 `golang:1.22`（阿里云镜像加速），运行阶段 `gcr.io/distroless/static` 不可用时改为 `scratch` + 拷贝 CA 与 zoneinfo；非 root 用户运行（UID 在部署时与 NAS 目录权限对齐）。
- `scripts/push.sh`：打两个标签 `v1.0.0` 与 `latest`，用 `docker buildx ... --provenance=false --sbom=false` 或经典 `docker build` 生成 v2s2 manifest，推送到 `registry.cn-hangzhou.aliyuncs.com/mylxnet/keydock`。
- 容量：发布后只保留最近 2–3 个版本标签；构建缓存按 §十二 每周清理。
- Git：本地仓库 `main`，`git config --local user.name mylxnet`、`user.email mylxnet@qq.com`；每阶段验收通过后一次提交；不推送远程。

## 13. 部署（详见 DEPLOY.md，阶段 7 编写）

1. NAS 上确认 `ss -tlnp | grep :10086` 无输出；路由器 / IPv6 防火墙放行 10086。
2. 查 fnOS 证书文件实际位置（部署前实测，写入 DEPLOY.md）。
3. 建根目录（如 `/vol1/1000/docker/keydock`），并授权容器用户写入：`chown -R 10001:10001 <根目录>`（容器以 UID 10001 运行，目录不可写时服务启动失败并提示）；`docker login` 阿里云。
4. 按部署环境修改 `deploy/compose.yaml`（挂载源路径按 `deploy/` 目录书写，`../keydock-data`、`../certs` 即仓库根目录下），在仓库根目录执行 `docker compose -f deploy/compose.yaml up -d`。
5. 浏览器访问 `https://nas.example.com:10086` 初始化。

## 14. 测试计划

| 编号 | 用例 | 预期 |
|---|---|---|
| T01 | crypto 测试向量（PBKDF2/HKDF/AES-GCM 固定输入） | 与预计算结果一致 |
| T01b | 同一组向量分别用原生 WebCrypto 与纯 JS 后端（noble）派生与加解密 | 派生值、密文逐字节一致 |
| T02 | 错误密钥/篡改密文/AAD 不符解密 | 抛出错误 |
| T02b | 后台生成的密文脚本能解、脚本生成的密文后台能解 | 双向通过 |
| T03 | 恢复密钥生成与解析（含大小写、空格、分隔符容错） | 能解析，格式错误被拒 |
| T04 | baseDomain：`login.taobao.com`→`taobao.com`；`a.com.cn`≠`b.com.cn`；IP/localhost 原样 | 符合 |
| T05 | init → login → token → sync 全流程 | 通过；数据库中无明文（grep 检查） |
| T06 | 错误主密码 5 次 | 第 6 次返回 LOCKED |
| T07 | 冲突：两个客户端离线修改同一条，先后上传 | updatedAt 新者胜，旧者进历史 |
| T08 | 历史超过 10 条 | 只剩最近 10 条 |
| T09 | 解锁记录超过 100 条 | 只剩最近 100 条 |
| T10 | 删除设备 | 记录一起删除，该设备令牌失效 |
| T11 | 退出所有设备 | 全部令牌失效，设备保留 |
| T12 | 修改主密码 | 旧主密码不能登录，新主密码数据完整，生成 pre_change 备份 |
| T13 | 恢复密钥重设 | 旧 RK 作废，新 RK 可用 |
| T14 | 自动备份（把时间设为 1 分钟后） | 生成文件，超出保留份数被清理，手动备份不受影响 |
| T15 | 从备份恢复 / 从文件恢复 | 先生成 pre_restore，数据与备份一致，令牌全部失效 |
| T16 | 备份目录越界（`../`、符号链接） | 返回 PATH_DENIED |
| T17 | 导入 Edge CSV（真实文件，含 BOM、引号、换行） | 条数一致；重复逐条处理正确；文件内重复取靠后一行 |
| T18 | 表单识别：同页、分步、iframe 同主域、iframe 跨主域、SPA、注册页、隐藏密码框 | 按 6.3 规则 |
| T19 | 自动填写：一个账号直接填、多个弹列表；填写后输入框样式不变 | 符合 |
| T20 | 保存/更新/不保存/永不保存，页面跳转后仍弹出 | 符合 |
| T21 | 离线：断开 NAS 后填写与新增，恢复后自动上传，离线解锁补传 | 符合 |
| T22 | 多台电脑：A 保存，B 拉取后可填 | 符合 |
| T23 | 证书替换后 6 小时内热加载（测试时把间隔调为 10 秒） | 无需重启生效 |
| T24 | 浅色/深色切换 | 两套配色正常 |
| T25 | 外网 IPv6 访问 10086 | 能正常使用 |
| T26 | 脚本自动更新：服务端升级版本后 Tampermonkey 检测到更新 | 符合 |

验收九项与用例对应：导入 T17；保存提示 T20；自动填写 T19；分步与 iframe T18；多台电脑 T22；离线 T21；主密码与恢复密钥 T12/T13；备份恢复 T14/T15；外网 T25。

### 14.1 用户测试约定（2026-12-12 用户要求，硬性）

- 凡是交给用户（客户）亲自测试的 demo、测试页、测试版本，**一律不让用户手动输入任何密码**（主密码、恢复密钥、账号密码等）。
- 做法：预先填好测试用的主密码和恢复密钥，或提供「一键填入测试密码」按钮；测试数据里的账号密码全部预置。
- 用户只需点击操作、看效果；需要验证「输错密码」等场景时，同样提供一键填入错误密码的按钮。
- 正式版本的界面不受此条影响，测试辅助只存在于测试构建或 demo 中，不进入正式镜像。

### 14.2 本地测试页与脚本安装（阶段 5a 起）

```bash
node test/serve_forms.mjs        # HTTP :8099 / HTTPS :8443（自签名证书自动生成在系统临时目录）
bash scripts/gen_userscript.sh   # 必须在改过 userscript/ 或 shared/ 后重新执行
```

- 脚本安装地址：`http://127.0.0.1:8099/keydock.user.js`（由测试服务按 `KD_PUBLIC_URL` 渲染占位符）。
- 页面（都在根路径，不在 `/forms/` 下）：`/basic.html`（单账号）、`/multi.html`（多账号）、`/register.html`（双密码框，应不填）、`/step.html`→`/step2.html`（分步登录）、`/frame.html`（同主域 iframe）、`/frame-cross.html`（跨主域 iframe，内嵌 `https://localhost:8443`）、`/spa.html`（单页应用）、`/submit-nav.html`→`/after-login.html`（提交后真实跳转，验证跨页保存提示）。
- 测试服务同时监听 IPv4 与 IPv6（`0.0.0.0` + `::`）：`127.0.0.1`、`localhost`、WSL/局域网 IPv4 三种入口都能访问，跨主域 iframe 用例才能成立。
- 注意：`127.0.0.1` 与 `localhost` 被浏览器视为安全上下文，验证「HTTP 站点只显示入口图标」必须改用非回环地址（如 `http://<WSL或NAS IP>:8099/basic.html`）。
- 修改 `userscript/`、`app/web/shared/`、`app/web/js/vault.js` 后必须重跑 `gen_userscript.sh` 并重装脚本，否则浏览器里仍是旧代码。


## 15. 开发任务拆分

| 阶段 | 任务 | 产物 / 验收 | 预计 |
|---|---|---|---|
| 0 | Go 环境、最小服务（HTTPS + SQLite + embed 页面）、镜像体积；Tampermonkey 访问 10086、会话标识方案实测 | 最小镜像 < 25 MB；验证报告 | 30 分钟 |
| 1 | crypto.js、psl.js + 浏览器测试页 | T01–T04 通过 | 30 分钟 |
| 2a | store（建表、迁移）、config、logx、tlsreload | 单元测试 | 25 分钟 |
| 2b | auth（init/login/令牌/限流/恢复）、device | T05、T06、T09–T11、T13 | 30 分钟 |
| 2c | sync、历史、rekey | T07、T08、T12 | 30 分钟 |
| 2d | backup、fs、restore | T14–T16、T23 | 30 分钟 |
| 3 | 后台：初始化、解锁、账号、分组、编辑、历史、已删除 | 与 demo 一致 | 30 分钟 |
| 4a | 后台：导入 | T17 | 25 分钟 |
| 4b | 后台：设备、设置、备份、修改主密码 | 与 demo 一致 | 30 分钟 |
| 5a | 脚本：纯 JS 加密后端、识别、保存提示、填写、选择列表 | T18–T20、T01b、T02b | 已完成编码与自测，见 `doc/tasks/stage5a_test_report.md` |
| 5b | 脚本：分步、iframe、解锁图标、菜单、跨页保存提示、会话共享 | T18/T20 实测通过，见 `doc/tasks/stage5b_test_report.md` |
| 6 | 脚本：本地缓存、离线队列、同步、离线解锁补传 | T21、T22 实测通过，见 `doc/tasks/stage6_test_report.md` | 已完成 |
| 7 | 打包、推送、DEPLOY.md、飞牛部署、九项验收 | v1.0.0 | 用户参与 |

每个阶段结束：逐项验收 → 用户确认 → 本地提交一次 → 同步 PROJECT_STATE.md 与 CHANGELOG.md。

## 16. 确认结果

| 项 | 推荐 | 说明 |
|---|---|---|
| 写代码的方式 | 已确认 | AWS Quick 总负责与验收；TRAE（DeepSeek-V4.1-Flash）编码；CodeBuddy（deepseek-v4.1-flash）测试；两个模型 2026-12-12 已实测可用 |
| 已删除条目保留期限 | 已确认 | 90 天后彻底清除 |

## 17. 变更记录

| 版本 | 日期 | 内容 |
|---|---|---|
| 技术方案稿 | 2026-12-12 | 初稿 |
| 技术方案稿 | 2026-12-12 | 6.2 定为服务端会话 cookie 方案（三浏览器实测通过） |
| 技术方案稿 | 2026-12-12 | 阶段 0 验收：确定 Go 代理、SQLite 版本、根目录权限要求 |
| 技术方案稿 | 2026-12-12 | 确认分工与模型、已删除 90 天清除 |
| 技术方案稿 | 2026-12-12 | 新增 14.1 用户测试约定：用户测试时一律不手动输入密码 |
| 技术方案稿 | 2026-12-13 | 新增 3.1：脚本统一用纯 JS 加密后端（@noble，MIT），调整 §1/§2/§12/§14/§15 |
| 技术方案稿 | 2026-12-13 | 阶段 5a 落地：vendor 束、crypto-pure、脚本主体、gen_userscript 拼接、测试页；新增 14.2 |
| 技术方案稿 | 2026-12-13 | 阶段 5b 落地：会话共享（6.2）、分步登录与 iframe 判定、跨页保存提示（6.3）、未解锁小图标、菜单；测试页补充 step/frame/spa/submit-nav |
| 技术方案稿 | 2026-12-13 | 阶段 6 落地：本地密文缓存与离线解锁方案 A、离线队列/退避重试、解锁即补传、补传后回填本地（6.5/8）；T21、T22 实测通过 |
