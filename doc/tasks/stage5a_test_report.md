# 阶段 5a 测试报告（纯 JS 加密后端 + 油猴脚本主体）

> 日期：2026-12-13 · 测试人：TRAE（DeepSeek-V4.1-Flash）· 结论：**通过**（T18/T19/T22 实测通过，T20 主路径通过；「更新」「永不保存」与跨页提示留待 5b）
>
> 界面说明：本报告测的是 v1.0.0 的右下角浮层入口；v1.0.1 已改为顶部细条 + 灵动岛（DESIGN 6.6），功能结论仍然有效，文中的界面位置描述不再代表当前版本。

## 1. 测试环境

| 项 | 版本 / 位置 |
|---|---|
| 操作系统 | Windows 11 |
| 浏览器 | ego lite（`C:\Program Files\Citro Labs\ego lite\Application\ego.exe`，用户指定统一用它做浏览器检测）；早期界面验证用过 Edge 151 |
| 浏览器脚本管理器 | 篡改猴 Tampermonkey（ego lite 内），Edge 侧为 5.5.1（另一套 Violentmonkey 已删除，避免重复注入） |
| 服务与工具链 | WSL2 发行版 `lxsyzd`、Node v22、Go 1.25 |
| 被测产物 | `userscript/keydock.user.js` → `app/internal/userscript/embed/keydock.user.js`（103,015 字节） |
| 测试页 | `test/serve_forms.mjs` 提供的 8099（HTTP）与 8443（HTTPS，自签名） |

## 2. 用例与结果

| 用例 | 内容 | 结果 | 证据 |
|---|---|---|---|
| T01b | 同一组向量，原生 WebCrypto 与纯 JS 后端派生值、固定 IV 密文逐字节一致 | **通过** | `node --test test/` → 53 pass / 0 fail |
| T02b | 后台密文脚本能解、脚本密文后台能解；VK 包装双向互通 | **通过** | 同上（`test/test_crypto_pure.js`） |
| T01c | 错误密钥、篡改密文、AAD 不符、版本不符、非法 Base64 一律失败 | **通过** | 同上 |
| T01d | 函数作用域下（模拟 Tampermonkey `@grant` 包裹）仍能取到 noble | **通过** | 同上 |
| T25 | `gen_userscript.sh` 拼接产物保留三个占位符、模块来源标记齐全 | **通过** | `go test ./internal/userscript/` → ok |
| T21 | HTTP 页面不自动填，只显示右下角「密钥坞」入口；点击后才弹解锁面板 | **通过** | Edge 实测（`http://172.25.209.179:8099/basic.html`） |
| T24 | HTTPS 登录页自动弹出「解锁密钥坞」面板（主密码框 +「解锁」「取消」） | **通过** | Edge 实测（`https://127.0.0.1:8443/basic.html`） |
| — | 控制台无报错 | **通过** | Edge DevTools Console「0 条消息」 |
| T18 | 单账号自动填入 | **通过** | ego lite：解锁后用户名=`demo`，密码框 13 位掩码（与 `demo-pass-123` 等长）；服务端 `/login`、`/sync` 均 200 |
| T19 | 多账号弹选择列表 | **通过** | ego lite：列表显示「本地测试站 · demo」「本地测试站（第二账号） · demo2」，点选后填入 `demo2`（14 位掩码与 `demo2-pass-456` 等长） |
| T20 | 保存提示、此网站永不保存 | **部分通过** | 改填 `newuser/newpass-999` 点「登录」后弹出「保存到密钥坞？· newuser」，点「保存」提示「已加密保存到密钥坞。」，服务端 `/sync/push` 200；「更新」「永不保存」未单独实测 |
| T22 | 注册页（双密码框）不填 | **通过** | `register.html` 无任何面板，三个输入框均为空 |

## 3. 完整测试命令与输出

```bash
# Node（含纯 JS 与原生后端一致性）
node --test test/
# → # tests 53 / # pass 53 / # fail 0

# Go
cd app && go test ./...
# → ok keydock/internal/api … store … sync … userscript …

# 生成嵌入脚本
bash scripts/gen_userscript.sh
# → 已生成 …/embed/keydock.user.js（版本 1.0.0，103015 字节）

# 本地测试页（另开终端，保持前台运行）
node test/serve_forms.mjs
# → HTTP http://127.0.0.1:8099/  HTTPS https://127.0.0.1:8443/
# 脚本安装地址：http://127.0.0.1:8099/keydock.user.js
```

## 4. 本轮踩坑记录

| 现象 | 根因 | 修复 | 教训 |
|---|---|---|---|
| 装好脚本后两个测试页都无任何 UI | Tampermonkey 在 `@grant` 模式下把整段脚本包进函数作用域，vendor 束里的 `var KDNoble` 不是 `globalThis` 属性，`crypto-pure` 取不到库并抛错 | `crypto-pure` 同时查局部与全局；`gen_userscript.sh` 在 vendor 之后补一次 `globalThis.KDNoble = KDNoble` | 打包产物必须按目标运行时的作用域验证，不能只在 Node 里跑通 |
| 修完后仍报 `ReferenceError: loading is not defined` | 主脚本漏声明 `loading` 变量 | 补 `var loading = null` | 浏览器控制台是唯一可信的验证手段 |
| 页面出现两套脚本重复注入、旧代码生效 | 同时装了篡改猴与暴力猴，两边都有同名脚本 | 只保留篡改猴 | 测试环境先归一，再判断代码好坏 |
| WSL 内 `setsid` / `nohup` / `tmux` 起的服务在命令返回后被终止 | 该发行版空闲即停止，命令结束即回收进程 | 用后台常驻命令保持会话 | 临时服务要么跑在 Windows 侧，要么用持续会话 |
| 脚本报「无法连接密钥坞（NAS）」，服务端只见 `tls: unknown certificate` | Tampermonkey 的请求由扩展进程发出，不继承页面里点「继续前往」得到的证书例外 | 把测试证书导入当前用户「受信任的根证书颁发机构」 | 自签名证书下，页面能开 ≠ 扩展能连，接口要单独验证 |

## 5. 已知限制

- 「更新已有密码」「此网站永不保存」两个分支、跨页保存提示、分步登录、iframe、会话共享（同一浏览器多标签只解锁一次）已在阶段 5b 实现并实测，见 `doc/tasks/stage5b_test_report.md`。
- 测试脚本在 HTTP 页面只出现入口按钮，符合 `DESIGN.md` 4.10 的裁决。
- `127.0.0.1` 与 `localhost` 被浏览器视为安全上下文，因此本地 HTTPS 用例与 HTTP 用例要分别用 `127.0.0.1` 与 WSL IP 验证，否则会误判。
- 本地补测库由 `test/seed_local.mjs` 生成（主密码 `test-master-123`），只用于测试，不得用于正式库；测试结束后应删除服务端数据目录与导入的测试证书。
