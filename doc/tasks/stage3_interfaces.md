# 阶段 3 接口约定（管理后台前端 · 第一部分）

> 界面标准：`prototype/index.html`（已确认 demo）——布局、文字、按钮顺序、列宽、配色以它为准，不得自行改动。服务端接口：`stage2b/2c/2d_interfaces.md`。加密：`app/web/shared/crypto.js`（KDCrypto）。签名变更须经 AWS Quick 确认。
> 前端零依赖、无构建工具；CSP 为 `default-src 'self'`，**禁止内联脚本与内联事件属性（onclick=…）**，事件一律 `addEventListener`。

## 0. 服务端小修复（C3-0）

见 `stage2d_interfaces.md` 第 7 节：启动后补做最近一次错过的自动备份。

## 1. 文件结构（全部 `go:embed`）

```
app/web/
├── index.html          只含骨架与 <script src> 引用（顺序：shared/crypto.js → shared/psl.js → shared/api.js → js/vault.js → test-assist.js → js/ui.js → js/app.js）
├── app.css             从 prototype 的 <style> 移植（去掉 demo 切换条、油猴演示相关样式）
├── icon.svg
├── shared/api.js       KDApi（逻辑模块，Node 可测）
├── js/vault.js         KDVault（逻辑模块，Node 可测）
├── js/ui.js            DOM 工具与弹窗/提示（只在浏览器用）
└── js/app.js           页面与路由（只在浏览器用）
```
逻辑模块沿用 crypto.js 的 UMD 写法（`root.KDApi` / `module.exports`）；**逻辑模块内不得访问 `document`、`window.localStorage`**，存储通过注入。

## 2. `KDApi`（shared/api.js，管理后台与油猴脚本共用）

```js
KDApi.create({
  baseURL,            // 如 "" （同源）或 "https://host:port"
  deviceId,           // 字符串
  fetch,              // 注入：浏览器传 window.fetch.bind(window)，油猴传 GM 适配器，Node 测试传全局 fetch
  getToken, setToken, // 注入：读写当前令牌（内存）
  onUnauthorized,     // 可选：收到 401 时回调（已登录状态下）
}) → client
client.call(method, path, body?, {auth=true, raw=false, timeout=15000}) → Promise<any>
```
- 自动加 `X-KD-Device`、`Content-Type: application/json`、`Authorization: Bearer`（auth=true 且有令牌时）。
- 2xx：返回解析后的 JSON（204 返回 null；raw=true 返回 ArrayBuffer）。
- 非 2xx：抛 `KDApiError { name:'KDApiError', status, code, message, retryAfter }`，`code` 取 `error.code`，`retryAfter` 取 `error.retryAfter`（秒）。网络失败或超时：`status=0, code='NETWORK'`。
- 令牌剩余有效期 < 24 小时时，下一次成功请求后**静默**调用一次 `/token/refresh` 并 `setToken`（同一时刻只刷新一次）。

## 3. `KDVault`（js/vault.js）

```js
KDVault.create({ api, crypto: KDCrypto, now: () => Date.now(), iter }) → vault   // iter 默认 KDCrypto.KDF_ITER，测试传 100000
// —— 状态 ——
vault.state            // 'unknown' | 'uninit' | 'locked' | 'unlocked'
await vault.probe()    // GET /status → 'uninit' 或 'locked'
// —— 解锁 ——
await vault.init(password, deviceName)      → { recoveryKey }   // 生成 salt、VK、RK，POST /init；成功后 unlocked
await vault.unlock(password, deviceName)    // prelogin → deriveMaster → login → unwrapVK；成功后 unlocked 并 sync()
await vault.recover(recoveryKey, newPassword, deviceName) → { recoveryKey }  // 新 RK；成功后 unlocked
vault.lock()            // 清空 VK、明文缓存、令牌
// —— 数据（内存明文缓存，仅 unlocked 可用）——
await vault.sync()      // 循环 GET /sync?since=cursor 直到 more=false，解密合并
vault.items()           // [{id, rev, updatedAt, title, url, username, password, groupId}] 未删除
vault.deleted()         // 同结构 + deletedAt，已删除
vault.groups()          // [{id, name, sort}] 未删除，按 sort、name
vault.filter({ q, group })  // group: 'all' | 'none' | <groupId>；q 不区分大小写匹配 title/url/username；结果按 updatedAt 降序
vault.counts()          // { all, none, [groupId]: n }
// —— 写入（成功后本地缓存已更新；冲突 superseded 时以服务端 current 为准并抛 KDConflict）——
await vault.saveItem({ id?, title, url, username, password, groupId })  → item   // 新建 id = 22 位随机 base64url；rev+1；updatedAt=now
await vault.deleteItem(id)            // deleted=true；cipher 为当前内容用 rev+1 重新加密（保留以便找回）
await vault.undeleteItem(id)          // deleted=false；rev+1
await vault.saveGroup({ id?, name })  // 名称去空白后 1–20 字符、不得与其他分组重名，否则抛 KDError code='BAD_GROUP_NAME' / 'DUP_GROUP_NAME'
await vault.deleteGroup(id)           // 组内账号 groupId 置空（逐条 saveItem），再删除分组
await vault.history(id)               // GET /items/{id}/history → [{historyId, replacedAt, reason, password, title, username, url}] 解不开的条目 password=null
await vault.restoreHistory(id, historyId)  // 用历史明文按 rev=current.rev+1 重新加密，POST /items/{id}/restore
```
- 明文对象（加密前 JSON）：items `{title,url,username,password,groupId}`；groups `{name}`；AAD 一律 `KDCrypto.itemAAD(id, rev)`（groups 的 rev 用 sort 字段无关，固定为 `id:1`）。
- 网址校验：`saveItem` 要求 `^https?://[^\s/]+`，否则抛 `KDError code='BAD_URL'`；title 为空时取主机名。
- 所有方法在 locked 状态调用抛 `KDError code='LOCKED'`。

## 4. 测试辅助（用户测试不手动输密码）

- 服务端新增路由 `GET /test-assist.js`：`KD_TEST_PAGES=1` 时返回脚本内容（文件 `app/web/test-assist.js`），否则返回 **空内容**（200，`application/javascript`，长度 0）。
- 脚本内容：定义 `window.KD_TEST = { password: 'KeyDock-Test-2026', newPassword: 'KeyDock-New-2026', wrong: 'wrong-pass-0000' }`。
- `app.js` 在 `window.KD_TEST` 存在时：所有主密码输入框自动预填，解锁页另显示「填入错误密码」按钮；恢复页预填上一次 init 返回的恢复密钥（保存在 `sessionStorage['kd.test.rk']`，仅测试模式写入）。正式模式下这些代码路径不执行。

## 5. 设备 ID

`localStorage['kd.deviceId']`：首次生成 22 位 base64url 随机串；设备名默认 `"<系统> · <浏览器>（管理后台）"`，如「Windows · Edge（管理后台）」。

## 6. 界面行为（与 demo 一致，以下为 demo 未体现的补充）

| 场景 | 行为 |
|---|---|
| 首次打开 | `probe()`：uninit → 初始化页；locked → 解锁页 |
| 解锁失败 | `AUTH_FAILED`：「主密码错误」；`LOCKED`：「尝试过多，请 N 分钟后再试」（N = ceil(retryAfter/60)），并禁用按钮直到时间到 |
| 已解锁时收到 401 | 回到解锁页，提示「登录已失效，请重新解锁」 |
| `NETWORK` | 顶部同步状态变为「无法连接服务端」（红点），60 秒后自动重试 |
| `REKEY_IN_PROGRESS` | 提示「正在修改主密码，请稍后再试」 |
| 同步状态 | 顶栏显示「已连接 · 刚刚同步 / N 分钟前同步」；页面可见时每 60 秒 `sync()` 一次 |
| 冲突 KDConflict | 提示「该账号已在其他设备修改，已刷新为最新版本」，刷新列表 |
| 刷新页面 | VK 只在内存，刷新后需要重新解锁（设计如此） |
| 版本与署名 | 页脚右侧「v<status.version> by Mr lin」，左侧显示 `location.host` |
| 设置页 | 本阶段只做「已删除」区块（列表、找回、说明「删除满 90 天后彻底清除」）；其他区块显示与 demo 相同的标题，内容为「将在后续版本提供」占位——**不得**做假功能 |
| 导入 / 设备页 | 本阶段导航可点击，页面只显示标题与「将在后续版本提供」占位 |
