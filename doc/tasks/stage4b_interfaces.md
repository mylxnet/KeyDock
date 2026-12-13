# 阶段 4b 接口约定（管理后台 · 设备页与设置页）

> 界面标准：`prototype/index.html` 的设置视图（`settingsView` / `nextTxt` / `saveBk` / `fillBk` / `backupNow` / `restoreDlg` / `dirDlg` / `fillNever` / `fillDel` / `changePw`）与设备视图（`devicesView` / `fillDev` / `devRename` / `devDel` / `devLogs` / `RES`）——布局、文字、按钮顺序、配色以它为准，不得自行改动。服务端接口沿用 `stage2b/2c/2d_interfaces.md`（无服务端改动）。
> 前端零依赖、无构建工具；CSP 为 `default-src 'self'`，**禁止内联脚本与内联事件属性（on*=…）**，事件一律 `addEventListener`。

## 0. 范围

- 修改 `app/web/app.css`（补类）、`app/web/js/vault.js`（新增方法）、`app/web/js/app.js`（设备页 + 设置页）、`app/web/shared/api.js`（唯一允许的改动：新增 options.rawBody 支持）。
- **不改**：服务端、`shared/crypto.js`、`shared/psl.js`、`shared/csv.js`、`js/ui.js`、`index.html`（4a 已含全部脚本标签，本阶段不需要新增）、vault.js / api.js / crypto.js / ui.js 的既有函数签名。
- 设置页「已删除」节（`renderSettingsPage` 中既有实现）保持不动，仅替换其余占位。

### 0.1 api.js 新增 rawBody（唯一允许的改动）

```
call(method, path, body, options)
// options.rawBody 为 ArrayBuffer | Uint8Array 时：
//   请求体直接用它（Uint8Array 若干实现要求转 ArrayBuffer 视图，编码方自行处理），
//   不做 JSON.stringify；Content-Type 改为 'application/octet-stream'。
//   其余行为（Authorization、token 刷新、错误抛 KDApiError、超时）完全不变。
// options.rawBody 与 JSON body 互斥；同时给出时以 rawBody 为准并在注释说明。
// 缺省路径行为与现在逐字节一致（4a 的 node --test 必须原样通过）。
```

## 1. 服务端接口速查（已实现，前端只调用）

前缀 `/api/v1`，均需 Bearer token（除注明外）：

| 接口 | 方法 | 请求 | 响应 / 错误码 |
|---|---|---|---|
| `/devices` | GET | — | `[{id,name,kind,firstAt,lastAt,lastIp,loggedIn,failCount}]`（时间均为毫秒时间戳） |
| `/devices/{id}` | PATCH | `{name}`（1–30 字符，trim 后非空） | 200 空；400 `BAD_REQUEST` |
| `/devices/{id}` | DELETE | — | 200 空（该设备会话一并吊销） |
| `/devices/{id}/unlocks` | GET | — | `[{id,at,ip,result}]`，result ∈ `ok`/`fail`/`offline`，按 at 倒序，最多 100 条 |
| `/unlocks/{id}` | DELETE | — | 200 空 |
| `/sessions/revoke-all` | POST | — | `{revoked:<n>}`（吊销除当前设备外全部会话） |
| `/settings/backup` | GET | — | `{freq,weekday,monthday,time,keep,dir,lastAt,lastError,nextAt}`；freq ∈ `off`/`day`/`week`/`month` |
| `/settings/backup` | PUT | 指针字段，只传要改的：`{freq?,weekday?,monthday?,time?,keep?,dir?}` | 同 GET；400 `BAD_REQUEST`（freq 非法、keep 非 1–365 整数、time 非 HH:MM 等） |
| `/fs/dirs?path=<rel>` | GET | — | `{path,parent,dirs:[{name,path,writable}]}`；path 缺省为根 |
| `/fs/mkdir` | POST | `{path}`（相对根，trim；禁 `..`、空、根） | 200 空；400 `PATH_DENIED` / `CONFLICT`（已存在） |
| `/backups` | GET | — | `[{file,name,kind,size,createdAt,exists}]`；kind ∈ `auto`/`manual`/`pre_restore`/`pre_change` |
| `/backups` | POST | — | `{file}`（手动备份） |
| `/backups/{name}` | DELETE | — | 200 空；kind=auto → 409 `AUTO_PROTECTED`；名字不在列表 → 404 |
| `/backups/{name}/download` | GET | — | 文件字节流（application/octet-stream） |
| `/backups/{name}/restore` | POST | — | 200 空（恢复前自动 pre_restore 备份、吊销全部会话并为当前设备签发新令牌：**响应含新 token，走 api.js 的 setToken**）；`restoring` 期间 → 503 `RESTORING` |
| `/restore/upload` | POST | **raw 字节**（.db 全文，非 multipart），api.js `rawBody` | 200 空（同上自动备份 + 吊销 + 新 token）；503 `RESTORING`；rekey 进行中 → 423 |
| `/rekey/begin` | POST | `{authKey}`（当前主密码 authKey，32 字节 b64） | `{rekeyId,expiresAt,vaultVersion,items,history,groups,neverSave}`；401 `AUTH_FAILED`、429 `RATE_LIMITED`（走登录限流）、423 `REKEY_IN_PROGRESS` |
| `/rekey/commit` | POST | `{rekeyId,vaultVersion,vault:{kdfSalt,kdfIter,authKey,wrappedVK,rkSalt,rkAuth,wrappedVKRk},items:[{id,cipher}],history:[{id,cipher}],groups:[{id,cipher}],neverSave:[{id,cipher}]}` | `{token,expiresAt,vaultVersion}`；409 `REKEY_EXPIRED` / `CONFLICT`、400 `REKEY_INCOMPLETE`（id 集合与 begin 不一致） |

- rekey/begin 到 commit/过期之间，sync push 返回 423 `REKEY_IN_PROGRESS`。
- sync 响应含 `neverSave:[{id,cipher,serverAt,deleted}]`；push 请求含 `neverSave:[{id,cipher,deleted}]`（id 8–64 位 `[A-Za-z0-9_-]`，删除时 cipher 可为空串）。

## 2. vault.js 新增方法（不改既有签名）

### 2.1 永不保存

- **AAD 约定（新增，注释写明）**：`C.encItem(vk, plain, 'keydock-never-save')`——固定字符串 AAD。解密失败（AAD/密文不符）按「密文损坏」跳过该条并 console.warn，不中断整个列表。
- id：`'ns-' + host（去 www. 前缀）转 base64url(去=)'`，长度不足 8 位补齐（如追加 `'-pad'`）；同 host 幂等。
- sync 应用：`neverSave` 数组逐条落到内存缓存（deleted=true 时移除）；**内存缓存不落 localStorage**（与 items 不同——数量少、重新解锁时从 sync 拉取），锁定即丢弃。
- `neverSave()` → `[{id, host}]` 明文列表（解锁时才解密）；`addNeverSave(host)` → `{id, host}`（本地缓存更新 + `api.call('POST','/sync/push',{neverSave:[{id,cipher,deleted:false}]})`，失败时抛出且不保留本地变更）；`removeNeverSave(id)` 同理 `deleted:true`。

### 2.2 changeMasterPassword(oldPw, newPw, onStep)

```
onStep({ step, total?, done?, message })   // 进度回调，UI 层渲染日志与进度条
→ { recoveryKey }                          // 成功后返回新恢复密钥
```

流程（全部在 vault.js 内）：

1. `GET /prelogin`（auth:false）取当前 kdfSalt/kdfIter → `deriveMaster(oldPw, salt, iter)` → `deriveAuth` → `POST /rekey/begin {authKey}`。错误映射：`AUTH_FAILED` → message「当前主密码错误」；`RATE_LIMITED` → 沿用既有 lockedMinutes 文案；`REKEY_IN_PROGRESS` →「已有进行中的修改，请 10 分钟后再试」。
2. 用旧 vk 解密 begin 返回的全部 items/history/groups/neverSave；生成新 kdfSalt（`C.randomBytes(C.SALT_LEN)`）、新 VK（`C.newVaultKey()`）、新 authKey/wrappedVK、新 rkSalt/rkAuth/wrappedVKRk（恢复密钥 `C.newRecoveryKey()`，派生同 `init` 的既有代码路径）。**用户已裁决（2026-12-13）：恢复密钥换新、旧恢复密钥作废**（与 demo `genRK()` 行为一致）；如需「保留原恢复密钥」必须先经用户重新裁决再改方案。
3. 逐条用新 VK 重加密：items/history 用各自原 rev 的 `itemAAD(id, rev)`，groups 用 `itemAAD(id,1)`，neverSave 用固定 AAD；每条回调 `onStep({step:'encrypt', total, done})`。begin 返回的 id 集合**原样、不多不少**回传 commit（`REKEY_INCOMPLETE` 由服务端兜底）。
4. `POST /rekey/commit`；api.js 自动 setToken 新 token（旧设备 token 由服务端吊销，第二台设备下次请求 401 → onUnauthorized 走既有登出）。
5. 本地状态更新：vk、内存缓存全部以新密文重建（或直接按新 VK 重解密回填）、cursor 保留；`onStep` 依次报「验证当前主密码」「服务端自动备份 → <backup 文件名>」「生成新的库密钥」「重新加密 N 条记录…」「提交（单个事务）」「其他设备的令牌已失效」（文案与 prototype `changePw` 一致，顺序即真实执行顺序）。
6. 返回 `{ recoveryKey }`；**新恢复密钥只通过返回值交给 UI 展示，不写入任何存储**。

## 3. `app.css` 补充类

从 `prototype/index.html` 的 `<style>` 移植（现缺以下 4 条），不得改动既有类：

```
.list .it.bad   { background: var(--k-danger-bg); }   /* 解锁失败的设备行 */
.r-fail         { color: var(--k-danger); }           /* 「N 次解锁失败」「失败」 */
.dirs .it       { cursor: pointer; }                  /* 目录选择器行 */
.dirs .it.on    { background: var(--k-acc-bg); color: var(--k-acc); }
```

## 4. 设备页（js/app.js · renderDevicesPage）

- 路由：`render()` 与 `syncNow()` 的分发补 `devices` 分支；`vault.state!=='unlocked'` 的处理与其它页面一致。
- 数据映射（服务端 → prototype 语义）：`firstAt`/`lastAt` → `formatTime`；`lastIp` 原样（offline 记录的 ip 为 `—`）；`loggedIn` → 徽标「保持登录 / 已退出」（`kind` 徽标类，`loggedIn` 时加 `manual`）；`failCount` > 0 → 行加 `bad` 类 + `<span class="r-fail">N 次解锁失败</span>`。
- 列表项按钮：`解锁记录（N）` / `改名` / `删除`；空列表「没有设备」。
- 解锁记录弹窗（`KDUI.modal`）：列 `formatTime(at)` / ip / result（`ok`→成功、`fail`→失败红色 `r-fail`、`offline`→离线解锁（已补传）灰 `mut`）+ 每行「删除」按钮（`DELETE /unlocks/{id}` 后局部刷新）；底部说明文字与 prototype 一致。
- 改名弹窗：input maxlength=30，空值行内报「请输入名称」，成功后 `PATCH /devices/{id}` 并刷新列表；错误用 `errorMessage(e)` 原文。
- 删除设备：`KDUI.confirmDialog` 危险样式，文案按 prototype `devDel`；成功后从列表移除；**删除的是当前设备 id 时**走既有登出（onUnauthorized 路径）。
- 「退出所有设备」：`confirmDialog('退出所有设备','所有电脑都要重新输入主密码才能使用。','全部退出',…,true)` → `POST /sessions/revoke-all` → 清 token + `vault.lock()` → 回解锁页 + toast「已退出所有设备」。

## 5. 设置页（js/app.js · renderSettingsPage 补全）

### 5.1 备份设置

- 进入页面 `GET /settings/backup` 一次；表单结构与 id 与 prototype 完全一致（`#bf`/`#bwd`/`#bmd`/`#bt`/`#bk`/`#bke`/`#bdir`/`#bnext`）。
- freq 联动（`fr` 语义）：week 显示星期下拉、month 显示日期下拉、off 隐藏时间并禁用保留份数；「下次备份」文案：off →「自动备份已关闭」，其余用响应 `nextAt` 渲染 `下次备份：<formatTime(nextAt)>`（不用 prototype 的推算文案，以服务端为准）。
- `lastError` 非空时在 `#bnext` 后追加红色提示「上次备份失败：<lastError>」。
- 「保存设置」→ `PUT /settings/backup`（全量字段）→ toast「备份设置已保存」+ 刷新 nextAt；`keep` 越界行内提示「范围 1–365」且不发请求。
- 备份目录显示 `/kd/<dir>`；「更改」按钮打开目录选择器弹窗。

### 5.2 目录选择器（prototype `dirDlg` 语义 + 真实接口）

- 弹窗列出 `GET /fs/dirs?path=<当前>` 的 `dirs`（`writable=false` 的条目点击时报「目录不可写」不选中）；顶部说明与 prototype 一致；`parent` 非空时列表首行「返回上级」。
- 新建行：输入框 + 「新建」→ `POST /fs/mkdir {path: 当前相对路径 + '/' + 名称}`；校验与 prototype 相同（trim、去首尾 `/`、禁 `..` 与 `[\\:*?"<>|]`）；服务端 `CONFLICT` →「目录已存在」，`PATH_DENIED` →「目录名无效」。
- 「使用此目录」回填选中目录到表单（仅更新 UI 状态，随「保存设置」一并 PUT）；选 `data`（数据库所在目录）时按钮禁用。

### 5.3 备份列表

- `GET /backups`；kind 中文映射 `KIND = {auto:'自动',manual:'手动',pre_restore:'恢复前',pre_change:'改主密码前'}`；manual 加 `manual` 徽标类；排序按 `createdAt` 倒序；大小用服务端 `size`（前端格式化为 KB/MB，同 prototype 的显示密度）。
- 「立即备份」→ `POST /backups` → 刷新列表 + toast「已备份到 /kd/<dir>」。
- 「导出」→ `GET /backups/{name}/download`（浏览器直接下载，`<a href>` 或 fetch+blob 均可）+ toast「已下载 <file>（内容为密文）」。
- 「恢复」→ 恢复确认弹窗（文案按 prototype `restoreDlg`，含 warnbox）；「恢复」→ `POST /backups/{name}/restore` → 进度日志弹窗期间禁用全部按钮；成功后 `vault.lock()` + 回解锁页 + toast「恢复完成，请重新解锁」；`RESTORING` →「正在恢复数据，请稍候」。
- 「从文件恢复」：隐藏 `<input type="file" accept=".db">`，选中后校验 `.db` 后缀（否则 toast「请选择 KeyDock 备份文件（.db）」）→ 同上弹窗 → 读文件 ArrayBuffer → `api.call('POST','/restore/upload',null,{rawBody: buf})`；>20 MB 拒绝并提示。
- 「删除」：仅 `kind!=='auto'` 的行有（auto 行占位对齐）；`confirmDialog` 危险样式；auto 备份若被请求（不该发生）按 409 `AUTO_PROTECTED` 提示「自动备份受保护，不能删除」。

### 5.4 永不保存

- `vault.neverSave()` 渲染 `#nlist`（结构按 prototype `fillNever`）；「移除」→ `vault.removeNeverSave(id)` → toast「已移除，该网站会重新提示保存」；空列表「没有」。

### 5.5 修改主密码（prototype `changePw` 的真实流程版）

- 表单 id 与 prototype 一致（`#c0`/`#c1`/`#c2`/`#cmt`/`#ce`/`#cok`/`#crun`/`#cpg`/`#clg`）；校验规则一致（≥12 位、两次一致、新旧不同；`KDUI.meterFill` 强度条）；按钮初始 disabled。
- 「修改并重新加密」→ `vault.changeMasterPassword(old, new, onStep)`：onStep 写入 `#clg`（逐行、自动滚底）、`#cpg` 进度（验证 8% → 服务端备份 16% → 生成密钥 24% → 重加密 24–84%（done/total）→ 提交 92% → 完成 100%）；进行中禁用表单与按钮。
- 成功：`showRecoveryKey($('#main'), res.recoveryKey, '新的恢复密钥', done)`（沿用既有函数），关闭后回账号页并 toast「主密码已修改」。
- 失败：`#ce` 显示映射后的中文文案（第 2.2 节），恢复表单可用，隐藏进度区。

### 5.6 关于

- 版本沿用既有 `statusInfo.version`；「油猴脚本」行改为真实链接 `<a href="/keydock.user.js">https://<host>:<port>/keydock.user.js</a>`（host:port 取 `location.host`）；「数据目录」`/kd/data/keydock.db`；演示用 toast 一律去掉。

### 5.7 内联事件 → addEventListener 映射（禁止 on*=）

| prototype 内联 | 实现 |
|---|---|
| `#bf/#bwd/#bmd/#bt/#bk` 的 onchange/oninput | `addEventListener('change'/'input', …)` |
| `#rf` 的 onchange | `addEventListener('change', …)` |
| `#c0/#c1/#c2` 的 oninput、`#cok` 的 onclick | 同上 |
| `saveBk/backupNow/restoreDlg/dirDlg/fillNever 移除/undel 找回` 等按钮 | `addEventListener('click', …)` |
| 弹窗内按钮（目录行、新建、使用此目录、恢复、解锁记录删除） | 弹窗渲染后逐个 `addEventListener` |

## 6. 测试要求（CodeBuddy · 不看实现）

- `S4b-T01`：静态检查——`index.html` 无内联 `<script>` 内容与 `on*=` 属性；全部 js `node --check`；`app.css` 含第 3 节全部类且既有类定义未被改动；`node --test test/` 全过（含 4a 的 csv 用例与 api.js 缺省行为回归）。
- `S4b-T02`：e2e 黑盒（Node，参照 `test/test_vault.js` 的启动模式：临时目录、临时证书、构建启动、NODE_TLS_REJECT_UNAUTHORIZED=0、ITER=100000、密码预填，不等待、不轮询）：
  1. init + login 后 `GET /devices` 含本设备；PATCH 改名后列表生效；`GET /devices/{id}/unlocks` 至少 1 条 ok；解锁记录删除接口可用。
  2. 用 vault 新方法（require vault.js）：`addNeverSave('ads.example.com')` 后 `neverSave()` 可见；第二台设备（新 token）sync 能拉到同一条；`removeNeverSave` 后消失。
  3. `changeMasterPassword`：成功返回新恢复密钥；新密码 unlock 后条目/历史/分组/永不保存数量与内容一致；旧密码 login 得 401；第二台设备旧 token 请求得 401；新恢复密钥走 recover 成功。
  4. 备份：GET/PUT settings 往返（含 keep=0 → 400）；`/fs/mkdir` + `/fs/dirs` 建目录可见；`POST /backups` 后列表出现 manual 条目且 DELETE 成功；对 auto 条目 DELETE 得 409 `AUTO_PROTECTED`。
- 不看 `app/web/js/`、`app/web/shared/api.js` 的实现（可 require）；不看编码方测试。
