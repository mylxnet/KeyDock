# 阶段 5b 测试报告（分步登录 / iframe / 跨页保存 / 会话共享）

> 日期：2026-12-13 · 测试人：TRAE（DeepSeek-V4.1-Flash）· 结论：**通过**（T18、T20 补齐，会话共享实测成立）
>
> 界面说明：本报告测的是 v1.0.0 的右下角浮层入口；v1.0.1 已改为顶部细条 + 灵动岛（DESIGN 6.6），功能结论仍然有效，文中的界面位置描述不再代表当前版本。

## 1. 测试环境

| 项 | 版本 / 位置 |
|---|---|
| 操作系统 | Windows 11 + WSL2 发行版 `lxsyzd` |
| 浏览器 | ego lite（`C:\Program Files\Citro Labs\ego lite\Application\ego.exe`），篡改猴已装 |
| 被测产物 | `userscript/keydock.user.js` → `app/internal/userscript/embed/keydock.user.js`（116,688 字节，v1.0.0） |
| 服务端 | 临时构建的 `keydock`（`KD_ROOT=/tmp/kd5b/data`，`KD_LISTEN=:10086`，自签证书 IP=172.25.209.179） |
| 测试页 | `node test/serve_forms.mjs`：8099（HTTP）/ 8443（HTTPS，自签），双栈监听 `0.0.0.0` + `::` |
| 测试库 | `test/seed_local.mjs` 初始化，主密码 `test-master-123`，站点 `https://127.0.0.1:8443`，预置 `demo / demo-pass-123` |
| 证书信任 | 两份自签证书均导入当前用户「受信任的根证书颁发机构」，测完删除 |

## 2. 用例与结果（ego lite 实机操作，逐步截图核对）

| 用例 | 内容 | 结果 | 证据 |
|---|---|---|---|
| T18-a | HTTPS 登录页未解锁时**不再弹解锁对话框**，密码框右侧出现 22×22「钥」图标 | 通过 | 截图：小图标 + 面板文字「解锁后才能读取本机解密出的账号…」 |
| T18-b | 点「钥」→ 输主密码 → 单账号自动填入 `demo` / 13 位圆点 | 通过 | 截图；服务端日志 `POST /login 200`、`GET /sync 200` |
| T18-c | 分步登录：`/step.html` 只填用户名 alice 提交 → `/step2.html` 密码框已自动填入 | 通过 | 截图；步骤 4 的保存提示用户名显示 `alice`，说明 `kd.step` 生效 |
| T18-d | iframe 同主域：`/frame.html` 内嵌 `/frame-inner.html`，用户名自动填 `demo` | 通过 | 截图（内嵌框内已填） |
| T18-e | iframe 跨主域：`/frame-cross.html` 内嵌 `https://localhost:8443`，不自动填，框内右下角有绿色「密钥坞」入口 | 通过 | 截图；点入口后提示「此站点在密钥坞里没有匹配的账号。」 |
| T18-f | 单页应用：`/spa.html` 点「去登录」后 pushState 不刷新，约 3–6 秒内自动填入 | 通过 | 截图（延迟来自 1.5 秒路由轮询） |
| T18-g | 注册页 `/register.html`（三个密码框）完全不填、无图标 | 通过 | 截图 |
| T20-a | 保存：`alice / alice-pass-777` 提交 → 「保存到密钥坞？ · 127.0.0.1 · alice」→ 保存 → 「已加密保存到密钥坞。」 | 通过 | 截图；日志 `POST /sync/push 200` |
| T20-b | 跨页保存：`/submit-nav.html` 提交后真实跳转到 `/after-login.html`，新页面仍弹「保存到密钥坞？ · 127.0.0.1 · carol」→ 选「不保存」 | 通过 | 截图；选不保存后无 push 记录 |
| T20-c | 更新：改填 `demo / demo-pass-NEW` 提交 → 标题「更新密钥坞里的密码？ · demo」→ 更新 → 成功提示 | 通过 | 截图；日志 `POST /sync/push 200`；库里 `item_history` 增加 1 条（旧密码进历史） |
| T20-d | 此网站永不保存：`nobody / abc123` 提交 → 点「此网站永不保存」→ F5 刷新后不再自动填、无图标 | 通过 | 截图；库里 `never_save` 1 条 |
| 会话共享 | 标签页 A 解锁后，标签页 B 打开 `/multi.html` **不再出现解锁对话框**，直接填入 | 通过 | 截图；日志中 B 只有 `GET /status` + `GET /sync`，**没有 `POST /login`** |
| 多账号列表 | 库中有 demo、alice 两条后，打开登录页出现「选择要填入的账号」列表 | 通过 | 截图（本地测试站 · demo / …alice / 取消） |
| HTTP 页面 | `http://172.25.209.179:8099/basic.html` 只显示右下角「密钥坞」，无「钥」图标、不自动填 | 通过 | 截图 |
| 单元测试 | `vault.exportVK / resumeVK` 往返、未解锁报错、非法数据拒绝 | 通过 | `node --test test/` → 56 pass / 0 fail |

## 3. 命令与输出

```bash
bash scripts/gen_userscript.sh
# → 已生成 …/app/internal/userscript/embed/keydock.user.js（版本 1.0.0，116688 字节）

node --test test/
# → 1..56 / # pass 56 / # fail 0

cd app && go test ./...
# → ok keydock/internal/api … userscript … store … sync …（全绿）

node --check userscript/keydock.user.js
# → 通过（无语法错误）
```

服务端日志摘录（`/tmp/kd5b` 运行日志）：

```text
23:23:18 GET  /api/v1/prelogin 200
23:23:24 POST /api/v1/login    200
23:23:25 GET  /api/v1/sync     200
23:24:47 GET  /api/v1/status   200      ← 第二个标签页（无 login，会话共享生效）
23:25:51 GET  /api/v1/sync     200
23:26:38 POST /api/v1/sync/push 200     ← 保存 alice
23:30:06 POST /api/v1/sync/push 200     ← 更新 demo
23:30:46 POST /api/v1/sync/push 200     ← 永不保存规则
```

测试库核对（`sqlite3 /tmp/kd5b/data/data/keydock.db`）：

```text
items = 2        （demo、alice）
item_history = 1 （更新 demo 时旧密码进历史）
never_save = 1   （127.0.0.1）
```

## 4. 本轮踩坑记录

| 现象 | 根因 | 修复 | 教训 |
|---|---|---|---|
| `/forms/frame.html` 全部 404 | 测试服把 URL 路径直接映射到 `test/forms/`，页面其实在根路径 | 改用 `/frame.html`、`/step2.html` 等根路径 | 写测试地址前先核对静态服务映射 |
| `localhost:8443` 连不上、`127.0.0.1:8443` 正常 | WSL 里 Node 只绑了 IPv4，Windows 的 localhost 解析到 `::1` | `serve_forms.mjs` 同时监听 `0.0.0.0` 与 `::` | 跨主域 iframe 用例要求两个主机名都通 |
| 篡改猴「更新用户脚本」页的「安装」按钮合成点击无反应 | 该按钮不响应合成鼠标事件 | 改点同页 Overwrite 按钮完成覆盖安装 | GUI 自动化装脚本优先用页面内的覆盖入口 |
| 查库时报 `no such table: items` | 库实际在 `<KD_ROOT>/data/keydock.db`，在错误目录执行 sqlite3 新建了空库 | 先 `ls` 确认路径再查，删除空库 | 查库前先确认文件存在 |
| `pkill -f serve_forms.mjs` 有自杀风险 | 命令行自身也匹配该片段 | 用 `pkill -f serve_forms[.]mjs` | 清理进程用不会匹配自身的正则 |

## 5. 已知限制（本轮未覆盖）

- 离线与重试（T21）、多台电脑同步（T22）属阶段 6。
- 会话共享依赖浏览器允许跨站携带 `kd_sess`；被第三方 cookie 策略拦截时退化为「每个标签页解锁一次」，安全不受影响。
- 保存提示暂不支持选择分组（分组在管理后台调整）。
- 单页应用自动填充有 1.5–6 秒延迟（URL 轮询间隔决定），未做 MutationObserver 加速。
- 测试用的两份自签证书、临时服务、临时库、测试脚本均在测完后清理；ego lite 中残留的脚本指向已停止的 `127.0.0.1:8099`，重装或更新到正式地址即可。
