# 密钥坞 KeyDock 项目状态 / 交接

> 更新：2026-12-19 · by Mr lin · 维护者：AWS Quick（总负责与验收）

## 当前版本

- 版本：v1.6.1（`VERSION` 唯一来源）
- 本地 git：`main`，10 个提交；远程 `origin` = https://github.com/mylxnet/KeyDock （公开、空仓库，**未推送**，`push.default=nothing`）
- 当前工作副本：`E:\app\mylxnet-vigilant-carnival`（`E:/app/password/.git` 的 worktree）
- 分工：编码 TRAE（DeepSeek-V4.1-Flash）、测试 CodeBuddy（deepseek-v4.1-flash），配置在 `.agent/agents.env`；启动 `bash .agent/bin/start_stage.sh <阶段>`

## 已完成

| 阶段 | 内容 | 提交 |
|---|---|---|
| 设计 | 需求、DESIGN.md、demo、PROJECT.md 全部确认 | `fcccfbc` |
| 0 | 最小 HTTPS + SQLite、证书热加载、油猴探针、13.8 MB 镜像；三浏览器会话 cookie 实测可行 | `951fe88` |
| 1 | crypto.js / psl.js、脚本 embed、目录可写检查 | `58effea` |
| 2a | 10 张表、schema 2 迁移、游标、历史/解锁记录裁剪、日志脱敏 | `ff0e6f3` |
| 2b | 认证、令牌、限流锁定、恢复密钥、设备接口；修复迁移缺陷 | `987970d` |
| 2c | 增量同步与冲突、历史版本、修改主密码（改前备份、写入锁） | `0b748fd` |
| 2d | 定时备份、目录浏览与路径校验、备份列表、恢复与自动回滚；**服务端完成** | `8f08c4c` |
| 3 | 管理后台前端第一部分（列表、编辑、历史、导入导出） | 已提交 |
| 4a | 导入预览与执行 | 已提交 |
| 4b | 设备与设置页 | `ead39a7` |
| 5a | 纯 JS 加密后端（@noble，MIT）+ 油猴脚本主体（解锁/识别/填入/选择/保存提示/HTTP 入口） | `f3a1a85` |
| 5b | 会话共享（GM 暂存 VK + `kd_sess` 判定）、分步登录、iframe 同主域自动填、跨页保存提示、未解锁小图标、菜单完善 | 本轮改动，待提交 |
| 6 | 本地密文缓存与离线解锁（方案 A）、离线队列与退避重试、解锁即补传、补传后回填本地；T21/T22 实测通过 | `4a93133` |
| v1.0.3 | 同一浏览器只输一次主密码：跨标签页会话监听 + 轮询兜底；离线解锁也共享会话（空令牌）；令牌失效只丢本页令牌 | 已提交 `9b0d2d6` |
| v1.6.1 | 修复手机移动网络仍能打开后台：启用内网通道时改为按监听端口隔离，公网监听 10086 始终只提供脚本与脚本 API，管理后台只在内网监听 10087 提供（不受端口映射/反代改写来源 IP 影响）；未启用内网通道时回退按来源 IP 判断 | 已发布 tag `v1.6.1`（`99470f7`），镜像 `sha256:a6773caa…`（`v1.6.1` 与 `latest` 同 digest），GitHub Release（含公网/内网脚本附件）；`go vet ./...`、`go test ./...`、`node --test test/*.js` 184 通过 |
| v1.6.0 | A1 访问控制：管理后台页面/静态资源与管理类接口仅允许内网来源（私网/回环），公网来源 403；外网仅保留公网版脚本所需的状态、登录、刷新、同步（仅密文）、离线补传接口 | 已发布 tag `v1.6.0`（`055ce48`），镜像 `sha256:c4d54d5a…`（`v1.6.0` 与 `latest` 同 digest），GitHub Release（含公网/内网脚本附件）；`go vet ./...`、`go test ./...`、`node --test test/*.js` 184 通过 |
| v1.5.9 | 密码框聚焦按 `↓` 打开多账号选择（单账号直接填入）；下拉打开默认选中第一条；`↑↓` 切换、`Enter` 填入、`Esc` 关闭、数字键 1–9 快选 | 已发布 tag `v1.5.9`，镜像 `sha256:55034bff…`，GitHub Release（含公网/内网脚本附件）；`node --test test/*.js` 184 通过 |
| v1.5.8 | 账号下拉进 Top Layer（manual popover，失败回退 z-index）；定位避让表单按钮/输入框；多账号自动填充不再自动展开下拉；点下拉标题/空白区收起 | 已发布 tag `v1.5.8`，镜像 `sha256:92f18a9f…`，GitHub Release（含公网/内网脚本附件）；`node --test test/*.js` 183 通过 |
| v1.5.7 | 公网版脚本移除私网段 `@exclude`，与内网版一样全站 `@match *://*/*`，公司内网 IP 页面可触发；两版仍按「一台设备只装一份」约定 | 已发布 tag `v1.5.7`，镜像 `sha256:38040a02…`，GitHub Release（含公网/内网脚本附件）；`go test ./internal/userscript/`、`node --test test/*.js` 182 通过 |
| v1.5.6 | 后台页脚与「设置 → 关于」的署名链接项目仓库；部署文件统一归 `deploy/`；README 移除更新日志章节与旧 v1.2.0 提法；`.agent/` 约定不入库 | 已发布 tag `v1.5.6`，镜像 `sha256:9c033724…`，GitHub Release（含公网/内网脚本附件）；`node --test test/*.js` 182 通过 |
| v1.5.5 | 升级提示改为常驻更新浮条（右下角，不自动消失，带「立即更新」「稍后」）；移除 `uiToast('有新版本…')`；「稍后」按版本记 `kd.update.skip`；节流命中缓存也弹浮条 | 已发布 tag `v1.5.5`，镜像 `sha256:63137043…`，GitHub Release；`node --test test/*.js` 182 通过 |
| v1.5.4 | 自检间隔缩到 1 分钟；`ensureUi()` 末尾补 `refreshUi()`，修复版本自检早于 UI 初始化导致角标丢失 | 已发布 tag `v1.5.4`，镜像 `sha256:78f74bb7…`，GitHub Release；根因确认为 1.5.2 的 1 小时节流挡住 |
| v1.5.3 | 新版本提示文案改为「点顶部细条更新」，与 v1.5.2 的入口位置一致 | 已发布 tag `v1.5.3`，镜像 `sha256:3e2c98c0…`（与 1.5.2 同构建），GitHub Release |
| v1.5.2 | 修复升级提示看不见：细条青色角标 + 展开岛显示更新入口（可点击）、单账号站点保留细条、`kd.updatecheck` 加 `self` 让脚本升级后立刻重查 | 已发布 tag `v1.5.2`，镜像 `sha256:3e2c98c0…`，GitHub Release |
| v1.5.1 | 脚本版本自检间隔由 24 小时改为 1 小时（`CHECK_TTL`），升镜像后更快看到更新入口 | 已发布 tag `v1.5.1`，镜像 `sha256:8590a5c4…`，GitHub Release |
| v1.5.0 | 账号列表分页（每页 20/50/100，搜索与切分组回第 1 页）；设备列表加复选框、全选与批量删除（保留单删，含当前设备时走登出） | 已发布 tag `v1.5.0`，镜像 `sha256:5e10d47c…`，GitHub Release；`node --test test/*.js` 181 通过 |
| v1.4.1 | 脚本版本自检：启动 4 秒后拉 `.meta.js`（每天一次），发现新版本时灵动岛提示一次 + 小钥匙列表常驻「点击更新脚本」入口；请求失败静默、不打断保存提示 | 已发布 tag `v1.4.1`，镜像 `sha256:31b2a616…`，GitHub Release；`node --test` 91 通过 |
| v1.4.0 | 站点匹配改为 `host:port`（协议不参与，443/80 归一为无端口）：`itemMatches`、`kd.pending`、`kd.step`、`never_save`、CSV 导入去重键全部改用站点键 | 已发布 tag `v1.4.0`，镜像 `sha256:263828cc…`，GitHub Release；站点键矩阵 11 项全过 |
| v1.3.1 | 导入新增「已损坏」状态（U+FFFD / 科学计数法用户名默认不勾选、不参与去重）、预览显示识别编码、静态资源补 `Cache-Control: no-cache` | 已发布 tag `v1.3.1`，镜像 `sha256:3f192c31…`，GitHub Release；真实 KeePass 样本 452 行中检出 27 行损坏 |
| v1.3.0 | 导入扩到主流密码管理器：表头别名表（Bitwarden / LastPass / KeePassXC / 1Password / Apple 密码 / Dashlane / NordPass / RoboForm）、补回标题列、Bitwarden 非登录项跳过、忽略字段条数提示、UTF-8→GB18030 编码兜底 | 已发布 tag `v1.3.0`，镜像 `sha256:f43d654d…`，GitHub Release |
| v1.2.4 | 导入页兼容 Chrome / Edge / Firefox 导出的 CSV（name 可选、Firefox 带引号表头与额外列自动忽略）；删除「用示例数据演示」按钮与 10 条假数据 | 已发布 tag `v1.2.4`，镜像 `sha256:0d0ae902…`，GitHub Release |
| v1.2.3 | 修复 Edge 跨标签共享失效：`kd_sess` 缺失不再丢弃会话（改按本地会话 7 天判断）、新标签页与切回前台静默复用 | 已发布 tag `v1.2.3`，镜像 `sha256:4eb73b29…`；Edge 实机验证通过 |
| v1.2.2 | 继续修保存提示消失：单页/AJAX 登录路由变化不再 `uiHide()` 清掉提示、无 `<form>` 站点也能写入待保存记录 | 已发布 tag `v1.2.2`，镜像 `sha256:0db5ea70…`；实机验证「登录后岛不再消失、可正常保存」通过 |
| v1.2.1 | 修复「保存提示弹出后页面跳转、密码来不及保存」：待保存记录改为用户明确选择后才删除、有效期 60 秒→10 分钟、支持跨站点恢复、`@run-at` 改 `document-end` 并启动即恢复 | 已发布 tag `v1.2.1`，镜像 `sha256:c4922740…` |
| v1.2.0 | **正式版**：局域网免密模式完整交付（内网 http 双监听、内网版全站匹配免密、90 天令牌、epoch 吊销、内网后台纯 JS 加密后端、设置页两项脚本） | 已发布：tag `v1.2.0`，镜像 `sha256:0b5ca521…`，GitHub Release |
| v1.1.1 | 内网版改全站 `@match`（修复「在家登录外网网站仍需输主密码」）、两版二选一、移除 `KD_LAN_MATCH` 与内网域名输入、修正设置页内网地址显示 | 已提交 `9d2c32d`，镜像 `sha256:83cc0168…` 已部署，重装内网版后免密实测生效 |
| v1.1.0 | 局域网免密模式：内网 http 双监听（仅私网来源，其余 403）、内网版脚本（私网段 `@include`、`kd.lan.session`、跳过 `/status`、http 也自动填）、令牌按来源分流（90 天 / 7 天）、epoch 吊销、内网后台纯 JS 加密后端、设置页两项脚本 + 内网域名 + 吊销按钮 | 已提交 `09ac64c`，已部署 |
| v1.0.2 | 无 `<form>` 页面（Layui/若依）与弹窗登录可识别；注册/改密页排除；新标签页与首次解锁本地先行，填写不等远端同步 | 已提交 `be0eeba` |
| v1.0.1 | 脚本页面内界面重做：顶部细条 + 灵动岛 + 密码框内小钥匙 + Edge 风格账号下拉；提示统一 1.2 秒 / 12 秒收回；删除右下角浮层与全部油猴菜单；离线补传改为岛内「同步」内置重新登录；修复 `/status` 失败误清会话导致的「自动锁定」 | 已提交 `815b095` |

各阶段验收结论：`doc/tasks/stageN_acceptance.md`；状态流水：`doc/tasks/STATUS.md`。

文档现状（2026-12-14 补齐）：根目录 `README.md`（面向使用者）、`CHANGELOG.md`（v1.0.0 未发布条目）、`doc/DEPLOY.md`（飞牛/Docker 部署与排障）已建立；`doc/DESIGN.md`、`doc/PROJECT.md`、本文件随阶段同步更新。

## 踩过的坑

| 现象 | 根因 | 修复 | 教训 |
|---|---|---|---|
| `/keydock.user.js` 单独运行时 500 | 脚本运行时从磁盘读 | go:embed，缺失启动失败 | 单二进制交付要在项目目录外实测 |
| 容器启动即退出 | 挂载目录属主 ≠ UID 10001 | 启动前可写检查 + chown 提示 | 部署文档写明权限 |
| GM_cookie 在 localhost 写入失败 | 浏览器限制 | 改用服务端会话 cookie `kd_sess` | 关键假设在阶段 0 实测 |
| 迁移遇到同名错误表静默成功 | `CREATE … IF NOT EXISTS` | 去掉 IF NOT EXISTS + VerifySchema | 验收要构造异常场景 |
| 测试第 1 次 20 分钟不退出 | Agent 不守约 | 编码报告出现时按进程组终止 | 状态由脚本写，不靠 Agent |
| STATUS.md 丢行 | 两进程同秒追加 /mnt/e | flock + 写后核对 + 启动间隔 2 秒 | — |
| 误记「已终止」 | `pgrep -f` 匹配到等待脚本 | `run_agent.sh` 记进程组号 | 不用 `pgrep -f <片段>` |
| 编码 Agent 写报告后又改 7 分钟 | 不守约 | RULES 禁止；验收比对修改时间 | — |
| 验收 404 误判 | 旧进程占端口 | `pgrep -x <二进制>` | 启动后核对 `/proc/<pid>/environ` |
| goproxy.cn 一度证书不匹配 | 网络临时问题 | 阿里云 + goproxy.cn 双源 | — |
| WSL 连接器超时 | 单命令 > 5 分钟 | 长任务后台运行、分段取结果 | — |
| 一个标签页解锁后，另一个标签页仍要主密码 | 没有跨标签页通知：`adoptSession()` 只在 `autoFill`、`visibilitychange`、URL 变化时被调用，两窗口并排都可见时永不触发 | `GM_addValueChangeListener` 监听 `kd.session` + 4 秒轮询兜底，未解锁时自动复用并重识别表单 | 共享状态要有变更通知，不能只靠"用户切回前台" |
| 离线解锁后其他标签页仍要主密码 | `offlineUnlock()` 不写 `kd.session`，且 `readSession()` 要求令牌非空 | 离线也写会话（VK + 空令牌），`adoptSession()` 无令牌走本地快照、不请求 `/status` | 状态模型要容纳"已解锁但无令牌" |
| 一个标签页的令牌失效会把所有标签页踢下线 | `verifyAndSync()` 收到 401 调 `lockLocal()`，连带 `clearSession()` 清掉共享会话 | 改 `dropToken()`，只丢本页令牌 | 清理本地状态要区分"本页"与"全局" |
| HTTP 页面脚本里 `crypto.subtle` 为 undefined | 浏览器只对安全上下文暴露 Web Crypto（Edge 151 + TM 5.5.1 实测 HTTP 页面 `isSecureContext=false`） | 脚本统一改纯 JS 后端（@noble/hashes 1.8.0、@noble/ciphers 1.3.0，MIT），见 DESIGN 4.9 | 沙箱能力必须实测，不能凭经验 |
| 装好脚本后页面无任何 UI | Tampermonkey `@grant` 把脚本包进函数作用域，vendor 的 `var KDNoble` 不是全局属性，`crypto-pure` 抛「缺少加密束」 | `crypto-pure` 同时查局部与全局；`gen_userscript.sh` 在 vendor 后补 `globalThis.KDNoble = KDNoble` | 打包产物要按目标运行时作用域验证 |
| 修完仍报 `ReferenceError: loading is not defined` | 主脚本漏声明变量 | 补 `var loading = null` | 浏览器控制台是唯一可信验证 |
| 同一脚本被重复注入、旧代码生效 | 篡改猴与暴力猴同时装着同名脚本 | 只保留篡改猴 | 测试环境先归一 |
| WSL 内 `setsid`/`nohup`/`tmux` 起的服务会被回收 | 该发行版空闲即停止，命令结束即回收进程 | 用后台常驻命令保持会话 | 临时服务放 Windows 侧或用持续会话 |
| `https://localhost:8443` 打不开、`127.0.0.1:8443` 正常（或相反） | WSL 里 Node 只绑了 `0.0.0.0`（IPv4）或只绑 `::`（IPv6），而 Windows 的 localhost 可能解析到另一族 | `serve_forms.mjs` 同时监听 `0.0.0.0` 与 `::`（`ipv6Only: true`） | 跨主域 iframe 用例要求两个主机名都能访问，测试服必须双栈 |
| 测试页 `/forms/frame.html` 返回 404 | 测试服把 URL 路径直接映射到 `test/forms/` 目录，页面在根路径 | 用 `/frame.html`、`/step2.html` 等根路径访问 | 写测试地址前先核对静态服务的路径映射 |
| 篡改猴更新页「安装」按钮合成点击无反应 | 页面按钮对合成鼠标事件不响应 | 点同页的 Overwrite 按钮完成覆盖安装 | GUI 自动化装脚本优先用页面内可见的覆盖入口 |
| 执行 sqlite3 时多出一个 0 字节 `keydock.db` | 服务端库实际在 `<KD_ROOT>/data/keydock.db`，在错误路径执行 sqlite3 会新建空库 | 先确认库路径再查询，空库删除 | 查库前先 `ls` 确认文件存在 |
| 测试跑到一半所有临时文件连同进程消失 | WSL 发行版空闲会停止，`/tmp` 随之清空 | 测试数据/证书放 `/root`，服务用后台常驻命令保持会话 | 临时目录不等于持久目录 |
| 断网模拟时脚本判成「有网络」 | 测试代理上游不可达时回了 502，脚本当成 HTTP 错误而非 `NETWORK` | 代理在上游失败时直接断开连接（`res.destroy()`） | 离线用例必须让客户端看到网络层失败 |
| 补传成功后当前页面列表仍少一条 | 补传推进了同步游标，随后的增量拉取跳过刚推的条目 | `vault.pushQueued` 收到 ok 后把密文解密回填本地内存 | 推送与游标要一起考虑本地可见性 |
| 自动化工具无法点浏览器窗口与工具栏 | 该环境对合成指针事件做目标校验（`INVALID_TARGET`），只有键盘可用 | 改用页面内菜单按钮的测试台（GM 兼容层）完成交互；篡改猴位于「用户1」配置 | GUI 自动化不可用时要准备页面级测试入口 |
| 篡改猴在另一个浏览器配置里 | ego 有 Default 与「用户1」两个配置，扩展只装在后者；Profile picker 打开的新窗口黑屏 | 用 GM 兼容层测试台加载真实脚本（localStorage 模拟 GM 存储，同源代理转发 API） | 浏览器测试先确认扩展所在配置 |
| 本地测试服下发的脚本版本与产物对不上 | `test/serve_forms.mjs` 把 `__KD_VERSION__` 写死成 1.0.0 | 改为读取根目录 `VERSION` | 版本号只留一个来源，测试工具也不例外 |
| 测试中「浏览器没关却自动锁定」 | `adoptSession` 把 `/status` 请求失败（超时/服务重启/断网）与 `sess=new` 一律当成「浏览器已重开」，直接 `clearSession()`；`vault.sync()` 的网络错误也会 `lockLocal()` | 只有明确 `sess=new` 才清会话；请求失败与网络错误按离线处理（保留会话 + 用本地密文快照），退避重试补同步 | 判定条件要区分「确定失效」和「无法判定」，后者不能当成失效 |
| 内网 http 打开后台直接白屏 | `app/web/shared/crypto.js` 在加载期要求 `crypto.subtle`，非安全上下文（http + 非 localhost）根本没有，构造时直接抛错 | 内网监听下把 `index.html` 的 `/shared/crypto.js` 换成 `/shared/crypto-pure.js`（noble 束 + 纯 JS 后端，由 `gen_userscript.sh` 产出并 embed），页面其余不变 | 换通道协议要连带检查「只在安全上下文可用」的浏览器 API |
| 配了 `KD_LAN_LISTEN` 后服务起不来、内网打不开 | 内网 http 与 HTTPS 填了同一端口（10086），第二个监听绑定失败；当时把该失败当致命错误，进程直接退出 | 配置阶段校验端口不同并提示建议端口；内网端口先探测再启动，绑定失败只记 ERROR 跳过内网通道，`lan.enabled` 如实为 false | 一个端口只能承载一种协议；可选组件启动失败不能拖垮主服务 |
| Edge 上另一标签页仍要输主密码、小钥匙灰色 | 浏览器跨站 cookie 策略拦掉 `kd_sess` 后 `/status` 恒返回 `sess=new`，`adoptSession()` 据此清掉 `kd.session`；另外后台标签被节流，`watchSession` 的 4 秒轮询迟迟不跑 | 会话判定改为按本地 `at` 是否超过 7 天；新标签页启动即静默复用；`visibilitychange` 切回时先复用再识别（v1.2.3） | 「浏览器重开」这类判定不要依赖单一 cookie 状态，跨站 cookie 在主流浏览器里默认就可能被拦；判定条件要有本地时间兜底 |
| 单页/AJAX 登录后保存提示凭空消失 | 路由监听 `setInterval` 里无条件 `uiHide()`，URL 一变就把岛与内存中的 `uiSaveRec` 一起清掉，且之后不再调用 `appearPending` | 处于保存提示状态时只重新呈现提示、不销毁；重置「本页已提示」标记后重弹（v1.2.2） | 「页面跳转」不等于「整页刷新」：SPA 改 URL 也会触发清理逻辑，任何「导航即重置」的代码都要先判断是否有待处理的用户动作 |
| 无 `<form>` 的 AJAX 登录页从不弹保存提示 | `captureFromEvent()` 先取 `target.closest('form')`，取不到就 `return`，而这类站点根本没有 form 元素 | 改用 `findLoginForm()` 的作用域判断（`contains` 包含关系），并保留按容器直接取密码框的兜底（v1.2.2） | 表单识别的放宽只改了「查找」，没同步改到「保存捕获」；同一能力的所有入口都要一起检查 |
| 登录后保存提示一闪就没，密码存不下 | `maybePromptSave()` 弹出提示的同时 `clearPending()`，凭据只剩页面内存 `uiSaveRec`；页面一跳转，内存清空、存储也空，彻底丢失。另有三处加重：有效期仅 60 秒、要求新页面同主域、`@run-at document-idle` 注入过晚 | 删除时机后移到用户明确选择（保存/不保存/永不保存/关闭）；有效期延到 10 分钟；去掉同主域限制并按记录站点匹配；`@run-at` 提前到 `document-end` 且启动即恢复，同页只弹一次 | 「待处理记录」的生命周期必须由用户操作结束，不能由 UI 展示动作结束——把「显示」当成「消费」是最容易丢数据的写法 |
| 内网已解锁，家里打开外网网站仍要输主密码 | v1.1.0 的内网版 `@include` 只匹配私网地址，外网网站由公网版接管，两份脚本会话键不同（`kd.lan.session` / `kd.session`），自然未解锁 | 内网版改为 `@match *://*/*` 全站匹配，公网版保留私网 `@exclude`，两版按环境二选一安装；设置页文案与文档同步 | 「内网免密」要按使用者的真实场景验证：家里也会上外网网站，匹配范围不能只写内网段 |


## 架构决策

端到端加密（PBKDF2 60 万次 + HKDF + AES-256-GCM），服务端只存密文；单用户；主域名匹配；离线缓存 + 最后修改为准 + 历史 10 版；解锁记录每设备 100 条；已删除 90 天清除；备份频率可设、默认每天 03:00 保留 30 份、开机补做最近一次错过的备份；修改主密码期间写入返回 423；服务端会话 cookie 判断浏览器重启。

会话共享：`GM_setValue('kd.session')` 暂存 `{token, VK(base64)}`，复用前带 cookie 请求 `/api/v1/status`，`sess=new` 或失败即清缓存（fail closed）。VK 不做二次加密暂存——密钥无处存放，包一层只是自欺，Tampermonkey 存储本身仅脚本可读。跨页保存提示与分步用户名也用 GM 存储（`kd.pending` 60 秒、`kd.step` 5 分钟），提交时立即写入，因此页面跳转不丢。

局域网免密（v1.1.0 起）：同一进程双监听，内网 http 监听只放行 RFC1918/回环来源（只看 RemoteAddr，不信 XFF）。令牌按来源分流（内网 90 天 / 公网 7 天，均剩余 24h 自动续签）；会话仍只在本机，服务端始终只有密文。两份油猴脚本同源模板、服务端按请求渲染，存储键分别为 `kd.session` / `kd.lan.session`。

v1.1.1 修正：内网版原本只 `@include` 私网段，导致「在家打开外网网站」由公网版接管、仍需输主密码；现改为内网版全站 `@match`。v1.5.7 起公网版也移除私网 `@exclude`（否则公司内网 IP 页面如 `192.168.11.10` 无法触发），两版均全站匹配，仍按环境二选一安装、会话键不同。保险丝是 settings 键 `lan_epoch`：设置页「吊销内网会话」+1，内网版脚本启动比对不一致即丢弃会话。内网 http 后台改用 `/shared/crypto-pure.js`（与原生后端逐字节一致）。

v1.6.0 A1 访问控制：管理后台页面、静态资源与管理类接口仅允许内网来源（`lan.SourceIsPrivate`：RFC1918 私网与回环，只看 `RemoteAddr`，不信 XFF），公网来源 403；外网仅放行公网版脚本必需接口（status/prelogin/login/token/refresh/logout/sync/sync/push/unlocks/offline，其中 sync 仅返回密文）。后台与脚本共用登录接口，因此外网仍可凭主密码走脚本 API 取密文（无主密码解不开），但看不到后台页面、调用不了任何管理接口。**v1.6.1 修正**：实测手机移动网络仍能进入后台，根因是公网端口映射把来源地址改写为私网导致 `SourceIsPrivate` 误判；现改为按监听端口隔离——启用内网通道时公网监听处理器用 `api.PublicListener` 标记，后台页面与管理接口在该监听上始终 403（即使来源是私网），管理后台只在内网监听（`lan.Guard`）提供；未启用内网通道时才回退按来源 IP 判断。经反向代理/内网穿透时同理必须在反代层拦截。

## 已知限制

- 外网仅 IPv6，IPv4-only 网络按离线处理。
- `kd_sess` 是 7 天有效的持久 cookie：关浏览器不会立即锁定，7 天内重开浏览器仍是解锁状态；想立刻锁定用岛内「锁定」，共用电脑时请注意这一点。
- 刷新管理后台页面需重新解锁（VK 只在内存）；管理后台不参与油猴的会话共享。
- 会话共享依赖浏览器允许向 NAS 域带 cookie 发请求：若被第三方 cookie 策略拦截，`sess` 恒为 `new`，表现为每个标签页都要解锁（安全不受影响）。
- 保存提示暂不支持选择分组（分组在管理后台调整）。
- 离线解锁（断网时用主密码解出 VK）不带令牌，NAS 恢复后补传需重新输入一次主密码；刷新页面后重新解锁即自动补传。
- 本地缓存上限 80 万字符、队列上限 200 条/40 万字符；超出时保留旧缓存、拒绝入队，联网后全量同步。
- 离线主密码连续失败 5 次锁 15 分钟；主密码在别处改过后离线解不开，需联网重新登录。
- 浏览器自带的密码管理器不受脚本控制：脚本不会读取也不会关闭浏览器的填充下拉，建议在同一浏览器关闭「保存密码 / 自动填充」。
- 内网通道是 HTTP 明文：同网段可抓包看到内网请求凭据；不可信网络请停用（清空 `KD_LAN_LISTEN`）。
- 内网版把库密钥长期存放在浏览器脚本存储中，拿到该浏览器 profile 等同拿到密码库。
- 「吊销内网会话」只作用于脚本下次启动：已打开的标签页仍持有内存中的库密钥。
- 内网 http 后台使用纯 JS 加密后端，PBKDF2 60 万次约 1.2 秒（原生 Web Crypto 为 0.1 秒级），解锁稍慢属正常。
- 内网版与公网版二选一安装：两者都匹配所有网站，同装会在同一页面跑两份脚本（双图标、双提示）。
- 管理后台只在内网监听端口（10087）提供，公网监听端口（10086）始终不提供后台页面与管理接口（即使来源 IP 被端口映射/反代改写成私网）；未启用内网通道时回退按 TCP 源地址判断，此时经反向代理/内网穿透源地址变成代理地址会使限制失效，需在反代层先拦截。外网仍可调用公网脚本接口拉取密文（无主密码解不开），只是看不到后台页面、不能调用管理接口。
- 脚本自动更新的源头是 NAS（`@updateURL` 指向 `KD_PUBLIC_URL` 下的 `.meta.js`），不是 GitHub：必须先把镜像升上去，管理器下次轮询才会拿到新脚本。篡改猴默认每天检查一次，可在设置里调短。内网版的 `@updateURL` 是局域网地址，在外网检查会失败（对内网版无影响）。

## 待办（按优先级）

1. **验收阶段 5a/5b/6 与 v1.0.1 界面**：真实 NAS 或本地初始化的库上复跑 T18–T22；脚本层面 T20 的更新/永不保存/跨页提示已在 5b 补测通过，T21/T22 见 `doc/tasks/stage6_test_report.md`；v1.0.1 的页面内界面需在浏览器逐项验收（细条灰/青、悬停展开与 1.2 秒收回、小钥匙两态与账号下拉、保存提示、1.2 秒结果提示、12 秒上限）。
2. 阶段 7：镜像已推送 `v1.1.0` 与 `latest`（ACR，digest `sha256:3f9c8eb9…`；`v1.0.3` 为 `sha256:12973b6f…`，`v1.0.2` 为 `sha256:7a1c0f60…`，`v1.0.1` 为 `sha256:0cdc94c7…`）；真实域名已在本轮换成占位符 `nas.example.com`（远程旧提交 `ead39a7` 仍含旧域名，必要时先备份仓库再重写历史）；剩下确认提交邮箱、推送 GitHub、飞牛部署（查 fnOS 证书路径、`ss -tlnp | grep :10086`、放行端口）、九项验收。
3. ~~清理旧镜像~~（2026-12-26 已完成）：WSL 本地已删掉全部 `dev-stage*`、`1.0.0-nas-*` 与 v1.0.0–v1.5.9 旧标签，只保留 `latest`（与 `v1.6.1` 同 digest）、`v1.6.1` 与 `v1.6.0`（回滚用）。
4. 项目推送后：在 GitHub 删除或缩短 `gh` 使用的细粒度令牌（有效期至 2027-10，存于 WSL `/root/.config/gh/hosts.yml`）。
5. ~~局域网免密模式验收~~（2026-12-15 通过）：内网下载、内网后台打开、首次输一次主密码后新标签页不再要求输入、内网地址与 90 天令牌均实测正常；剩余可选项是「吊销内网会话」与「非私网来源访问内网端口 403」两项破坏性验证。
6. 旧镜像清理（ACR 远端，**需手工**）：2026-12-19 试过用 Docker 凭据申请带 delete 权限的 token 调 v2 API 删除，阿里云返回 `401 UNAUTHORIZED`（个人版 ACR 不允许 Docker 账号删除 manifest）。需到阿里云容器镜像服务控制台 → 个人实例 → `mylxnet/keydock` → 版本管理，手工删掉旧标签（保留 `latest`/`v1.6.1`/`v1.6.0` 即可），或用有权限的阿里云 AccessKey 走 OpenAPI。
7. ~~脚本版本自检提示~~（2026-12-18 已实现，v1.4.1；v1.5.5 改为常驻浮条）：启动 4 秒后拉 `<API_BASE>/keydock.<pub|lan>.meta.js`，解析 `@version` 与自身 `VERSION` 按数字段比较；发现新版本时在页面右下角弹**常驻更新浮条**（不自动消失，「立即更新」打开 `<API_BASE>/keydock.<pub|lan>.user.js`，「稍后」按版本记 `kd.update.skip`），细条角标与小钥匙列表底部入口仍在；缓存命中节流记录时也弹浮条。失败静默、不打断保存提示。

## 构建与验收命令

```bash
cd /mnt/e/app/password
B=$HOME/build/keydock; export GOPATH=$B/gopath GOCACHE=$B/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
(cd app && go build ./... && go vet ./... && go test -race -count=1 ./...)
(cd test_codebuddy/go && go test -race -count=1 ./...)
PATH=/usr/local/node/bin:$PATH node --test test/ && node --test test_codebuddy/js/
for s in test_api test_sync test_backup; do bash test/$s.sh; done
bash scripts/gen_userscript.sh              # 拼接 shared + vendor/noble → embed/keydock.user.js
node test/serve_forms.mjs                   # 本地测试页：8099(HTTP) / 8443(HTTPS)
bash scripts/build.sh                     # 构建镜像（不推送）
bash .agent/bin/start_stage.sh <阶段>     # 启动编码 + 测试
```
