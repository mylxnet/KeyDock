# 阶段 6 测试报告（本地缓存 / 离线队列 / 离线解锁补传）

> 日期：2026-12-14 · 测试人：TRAE（DeepSeek-V4.1-Flash）· 结论：**通过**（T21、T22 实测成立）
>
> 界面说明：本报告测的是 v1.0.0 的右下角浮层入口；v1.0.1 已改为顶部细条 + 灵动岛（DESIGN 6.6），功能结论仍然有效，文中的界面位置描述不再代表当前版本。

## 1. 测试环境

| 项 | 版本 / 位置 |
|---|---|
| 操作系统 | Windows 11 + WSL2 发行版 `lxsyzd` |
| 浏览器 | ego lite（`C:\Program Files\Citro Labs\ego lite\Application\ego.exe`），当前窗口为 Default 配置（无篡改猴） |
| 被测产物 | `userscript/keydock.user.js` → `app/internal/userscript/embed/keydock.user.js`（146,674 字节，v1.0.0） |
| 服务端 | 临时构建 `keydock`（`KD_ROOT=/root/kd6/data`，`KD_LISTEN=:10086`，自签证书 SAN=172.25.209.179/127.0.0.1） |
| 测试页 | `node test/serve_forms.mjs`：8099（HTTP）/ 8443（HTTPS，自签） |
| 测试库 | `test/seed_local.mjs` 初始化，主密码 `test-master-123`，站点 `https://127.0.0.1:8443`，预置 `demo / demo-pass-123` |
| GM 环境 | 篡改猴装在 ego 的「用户1」配置，当前窗口无法切换；改用**页面级 GM 兼容层测试台**（9443/9444 两个来源，localStorage 模拟 GM 存储、同源代理转发 API）加载仓库里真实的脚本文件 |
| 证书信任 | 两张自签证书导入当前用户「受信任的根证书颁发机构」，测完删除 |

## 2. 用例与结果

| 用例 | 内容 | 结果 | 证据 |
|---|---|---|---|
| T21-a | 在线解锁后写入本地密文缓存与离线解锁材料（kdfSalt/kdfIter/wrappedVK） | 通过 | 首轮解锁后状态面板「账号：1 条、最近同步 00:14:26」；服务端 `POST /login 200`、`GET /sync 200` |
| T21-b | 停掉服务端后刷新，用主密码**离线解锁**并填入 demo | 通过 | 状态面板原文「网络：离线…／登录：离线解锁（补传需重新输入主密码）／账号：2 条」；用户名 demo、密码 13 个圆点 |
| T21-c | 断网时新增账号并保存 | 通过 | 提示原文「已加密保存到本机；连上 NAS 后会自动上传。」；待上传 2 条（账号 1 条 + 离线解锁记录 1 条） |
| T21-d | 服务恢复后重新解锁，队列自动补传 | 通过 | 服务端日志依次 `POST /unlocks/offline 200` → `POST /sync/push 200` → `GET /sync 200`；状态「网络：在线／待上传：0 条」；库内 `items=3` |
| T21-e | 补传成功后条目立即回填本地（修复后复测） | 通过 | 解锁后直接「账号：3 条」，账号选择列表出现 `offlineuser2`，无需刷新；库内 `items=3` |
| T21-f | 离线主密码错误 5 次锁定 15 分钟 | 通过（单测） | `test/test_cache.js`：连续 `noteOfflineFail` 后 `offlineLockedUntil` 生效、成功一次清零 |
| T22 | 设备 A 保存 `syncuser / sync-pass-321`，设备 B（独立来源 9444）拉取后可填 | 通过 | A 提示「已加密保存到密钥坞。」、状态 4 条；B 解锁后状态「账号：4 条」，账号列表含 `syncuser` 并成功填入（密码 13 位掩码）；库内 `items=4` |
| 单元测试 | 缓存、队列、离线保存/补传、补传回填 | 通过 | `node --test test/` → 74 pass / 0 fail |
| 服务端测试 | Go 全量 | 通过 | `cd app && go test ./...` → 全部 ok |
| 语法检查 | `node --check userscript/keydock.user.js` | 通过 | 无输出（成功） |

### 2.1 HTTP 页面补充验证（2026-12-14）

目的：确认阶段 6 改造后，非 HTTPS 页面上的登录表单仍按设计工作（不自动填、只保留入口、点击后才填、保存提示带风险提示）。

环境：纯 HTTP 页面 `http://172.25.209.179:8099`（局域网 IP，浏览器地址栏显示「不安全」，非安全上下文），测试台用 GM 兼容层加载真实脚本；库按该站点重新初始化（主密码 `test-master-123`，预置 `demo`）。

| 用例 | 内容 | 结果 | 证据 |
|---|---|---|---|
| H1 | HTTP 页面加载后不自动填写 | 通过 | 用户名/密码均为空；服务端无 login 记录 |
| H2 | 密码框旁不出现「钥」小图标，只保留右下角「密钥坞」入口 | 通过 | 截图：无内联图标，右下角入口可见 |
| H3 | 点击入口后弹主密码框，输入后填入账号 | 通过 | 提示「正在解锁…」，随后用户名 `demo`、密码圆点；服务端 `POST /login 200`、`GET /sync 200` |
| H4 | HTTP 页面提交新账号的保存提示 | 通过 | 弹窗「保存到密钥坞？／172.25.209.179 · httpuser／当前是 HTTP 页面，密码在传输与页面中都可能被读取。」→ 保存 → 「已加密保存到密钥坞。」；服务端 `POST /sync/push 200` |

补充说明：`http://127.0.0.1` 与 `http://localhost` 被浏览器视为安全上下文（`isSecureContext=true`），因此这两个地址上会出现「钥」图标并在解锁后自动填入；这是规范行为，不是缺陷。线上普通域名/IP 的 HTTP 站点按上表处理。

## 3. 命令与输出

```bash
bash scripts/gen_userscript.sh
# → 已生成 …/app/internal/userscript/embed/keydock.user.js（版本 1.0.0，146674 字节）

node --check userscript/keydock.user.js
# → 通过（无输出）

node --test test/
# → 1..74 / # pass 74 / # fail 0

cd app && go test ./...
# → ok keydock/internal/api … userscript … store … sync …（全绿）
```

服务端日志摘录（补传链路，`KD_ROOT=/root/kd6/data`）：

```text
00:20:51 GET  /api/v1/prelogin        200
00:20:52 POST /api/v1/login           200
00:20:52 GET  /api/v1/sync            200
00:20:52 POST /api/v1/unlocks/offline 200   ← 补离线解锁记录
00:20:52 POST /api/v1/sync/push       200   ← 补离线保存的账号
00:20:53 GET  /api/v1/sync            200   ← 拉增量
```

测试库核对（`sqlite3 /root/kd6/data/data/keydock.db`）：

```text
items = 3   （demo、offlineuser、offlineuser2）
items = 4   （T22 追加 syncuser）
```

## 4. 本轮踩坑记录

| 现象 | 根因 | 修复 | 教训 |
|---|---|---|---|
| 测试中途所有临时文件与进程消失 | WSL 发行版空闲会停止，`/tmp` 随之清空 | 数据与证书移到 `/root/kd6`，服务用后台常驻命令保持会话 | 测试资产不放 `/tmp` |
| 停掉服务端后脚本仍判「在线」，离线解锁走不通 | 测试代理在上游不可达时返回 502，脚本当成 HTTP 错误而非 `NETWORK` | 代理改为上游失败直接断开连接（`res.destroy()`） | 断网用例必须让客户端看到网络层失败 |
| 补传成功但当前页面列表少一条 | 补传推进了同步游标，随后的增量拉取跳过刚推的条目 | `vault.pushQueued` 在 ok 后把密文解密回填本地内存，并补单测断言 | 推送与游标的本地可见性要一起验证 |
| 离线解锁后用「钥」图标在线解锁，队列不补传 | `ensureData` 在线解锁后没有触发同步 | 在线解锁成功后调用 `syncNow()`（先补传再拉增量） | 补传入口要覆盖所有解锁路径 |
| GUI 自动化点不动浏览器窗口/工具栏 | 该环境对合成指针事件做目标校验（`INVALID_TARGET`），仅键盘可用 | 改用页面内菜单按钮的 GM 兼容层测试台 | 扩展不可用时准备页面级测试入口 |
| 篡改猴不在当前浏览器配置 | ego 的 Default 配置无扩展，「用户1」才有；Profile picker 新窗口黑屏 | 用 GM 兼容层加载真实脚本完成交互验证 | 先确认扩展所在配置再安排测试 |

## 5. 已知限制（本轮未覆盖 / 设计取舍）

- 离线解锁不带令牌（令牌不落盘），NAS 恢复后补传需重新输入一次主密码；刷新后重新解锁会自动补传。
- 本轮浏览器验证使用 GM 兼容层（页面脚本 + localStorage + 同源代理），未在篡改猴扩展内复跑 T21/T22；扩展内的在线解锁、离线解锁、离线保存已在阶段 5b/本轮前半段实测过。
- 多设备用例用同一浏览器的两个来源（9443/9444）模拟，未使用两台真实电脑。
- 缓存上限 80 万字符、队列上限 200 条；超限时保留旧缓存并拒绝入队，联网后全量同步。
- 离线主密码连续失败 5 次锁 15 分钟；主密码在别处修改后离线解不开，需联网重新登录。
