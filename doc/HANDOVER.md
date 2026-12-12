# 密钥坞 KeyDock · 开发交接文档

> 交接时间：2026-12-13 00:20 · 交出方：AWS Quick（家里电脑）· 接手方：公司电脑上的新总负责 Agent
> **接手 Agent 请按顺序读：本文件 → `.agent/FULL_CONVENTIONS.md`（全量约定）→ `doc/PROJECT_STATE.md` → `doc/DESIGN.md` → `doc/PROJECT.md` → `doc/tasks/RULES.md` → 最近阶段的 `stageN*.md`。**
> 读完先用自己的话向用户复述「项目现状 + 下一步要做什么」，得到确认后再动手（约定 §一.2）。

---

## 1. 项目一句话

油猴（Tampermonkey）脚本在网页登录时提示保存账号密码、再次访问时自动填写；数据**端到端加密**后保存在用户家里的飞牛 NAS（fnOS，x86_64，Docker）上；附网页管理后台（导入 Edge CSV、账号管理、设备、备份恢复）。单用户。

| 项 | 值 |
|---|---|
| 名称 | 密钥坞 KeyDock（标识 `keydock`） |
| 项目目录 | `E:\app\password`（WSL：`/mnt/e/app/password`） |
| 服务端 | Go（go.mod 写 1.22，环境 1.27.0）+ SQLite（`modernc.org/sqlite v1.35.0`，唯一第三方依赖），单二进制，`go:embed` 前端 |
| 前端 | 原生 HTML/JS，零依赖、无构建工具，CSP `default-src 'self'`（禁止内联脚本与 `on*=`） |
| 加密 | PBKDF2-SHA256 60 万次 → HKDF（auth / wrap）→ AES-256-GCM；随机库密钥 VK；恢复密钥 6×5 位 |
| 部署 | `https://<NAS 域名>:10086`，挂载飞牛现有证书；镜像 `registry.cn-hangzhou.aliyuncs.com/mylxnet/keydock`（私有，**尚未推送**） |
| 版本 | v1.0.0 开发中，`VERSION` 唯一来源，署名「by Mr lin」 |

## 2. 当前进度

| 阶段 | 内容 | 状态 | 提交 |
|---|---|---|---|
| 设计 | 需求、DESIGN、demo、PROJECT | ✅ 用户已确认 | `fcccfbc` |
| 0 | 最小 HTTPS+SQLite、证书热加载、油猴探针、镜像 13.8 MB；三浏览器会话 cookie 实测 | ✅ | `951fe88` |
| 1 | crypto.js、psl.js、脚本 embed、目录可写检查 | ✅ | `58effea` |
| 2a | 10 张表、schema 2 迁移、游标、裁剪、日志脱敏 | ✅ | `ff0e6f3` |
| 2b | 认证、令牌、限流锁定、恢复密钥、设备接口 | ✅ | `987970d` |
| 2c | 同步与冲突、历史版本、修改主密码 | ✅ | `0b748fd` |
| 2d | 备份设置/定时/目录浏览/恢复与回滚 —— **服务端完成** | ✅ | `8f08c4c` |
| **3** | 管理后台前端第一部分 + C3-0 开机补备份 | ⚠ **编码与测试已结束，未验收、未提交**（29 个文件） | — |
| 4a | 后台：导入 Edge CSV | 未开始 | |
| 4b | 后台：设备页、设置页（备份、永不保存、修改主密码、关于） | 未开始 | |
| 5a | 脚本：表单识别、保存提示、填写、选择列表 | 未开始 | |
| 5b | 脚本：分步登录、iframe、解锁小图标、油猴菜单 | 未开始 | |
| 6 | 脚本：本地密文缓存、离线队列、同步、离线解锁补传 | 未开始 | |
| 7 | 打包、去地址重写历史、推送 GitHub、DEPLOY、飞牛部署、九项验收 | 未开始 | |

阶段范围与用例编号以 `doc/PROJECT.md` 第 14、15 节为准。

## 3. 接手后第一件事：验收阶段 3

**先处理这个疑点**：`doc/tasks/STATUS.md` 显示
```
23:57:18 测试第2次 已开始
23:58:13 测试第1次 已结束   ← 晚于第 2 次开始，且没有「已终止」记录
23:58:43 编码 已结束         ← 晚于测试第 2 次开始
```
说明：①编码 Agent 写完 `stage3_report.md` 后约 1.5 分钟才退出（可能又改了文件）；②模板的「终止测试第 1 次」这次没有触发（`.pgid_3_测试第1次` 可能不存在或进程组号不对），两次测试重叠约 1 分钟。

处理步骤：
1. `find app scripts test test_codebuddy -type f -newermt "2026-12-12 23:57:18"` 列出之后改过的文件；有代码改动则以最终代码**自己重跑全部测试**，不采信报告。
2. 查 `~/build/keydock/logs/` 下 `wait_stage3.log`、`.pgid_*` 残留，找出终止未生效原因；修模板 `E:\app\_template\.agent\bin\start_stage.sh` / `run_agent.sh`，跑 `selftest.sh` 全 PASS，再同步到项目 `.agent/bin/`。
3. 按 `doc/tasks/stage3.md` 验收清单逐条核对，重点：
   - `node test/test_vault.js`、`node --test test/`、`node --test test_codebuddy/js/`、四个 `test/test_*.sh`、Go `-race` 连续 3 轮。
   - **浏览器实测**：`KD_TEST_PAGES=1` 起临时服务（见第 6 节），走初始化 → 新增 3 个账号 → 分组 → 搜索 → 编辑 → 历史恢复 → 删除 → 找回 → 锁定 → 错误密码 → 解锁；逐页与 `prototype/index.html` 对比；浅色/深色各一遍。
   - 检查 `index.html` 无内联脚本、无 `on*=`；`/test-assist.js` 在非测试模式长度为 0。
4. 写 `doc/tasks/stage3_acceptance.md`，向用户汇报（表格：验收项 / 结果 / 我怎么核对的；偏差单列）。
5. 交用户亲自点一遍（密码已预填，**用户不输入任何密码**）。
6. 用户同意后本地提交（连同已写好但未提交的 `doc/PROJECT_STATE.md`），`agent_status.sh 3 "<你的名字>" 已提交 <hash>`。

## 4. 每个阶段的标准流程（已跑通 7 次，照做即可）

```
① 问用户：编码、测试各用哪个模型（不得沿用上次，除非用户说沿用）
② 改 .agent/agents.env；新模型先一句话实测
③ 写 doc/tasks/stageN.md + stageN_interfaces.md（以 PROJECT.md 为依据，签名/错误码/默认值写死）
   → 读回确认落盘 → 交用户确认
④ agent_status.sh N "<你>" 准备中
⑤ cd /mnt/e/app/password && bash .agent/bin/start_stage.sh N
⑥ 等待（用户可让监督 agent 读 doc/tasks/MONITOR.md）；查进度看 STATUS.md、stageN_progress.md、pgrep
⑦ 两边结束 → agent_status.sh N "<你>" 验收中 → 独立验收（见下）
⑧ 写 stageN_acceptance.md → 汇报 → 偏差逐项请用户决定
⑨ agent_status.sh N "<你>" 验收通过 → 用户同意 → git add -A && git commit（中文信息）→ 已提交
```

**独立验收必做项**（报告只是线索）：
- 清缓存（新 GOCACHE）后 `go build/vet`、`gofmt -l` 为空、`go test -race -count=1 ./...`；测试方用例**连续 3 轮**。
- 长任务一律后台跑、分段取结果（WSL 连接器单次调用超 ~5 分钟会断）：写 `run.sh` → `setsid nohup … & disown` → 每次 `sleep ≤ 280` 后读结果文件。
- 亲自运行全部 `test/test_*.sh`。
- **自己另写验证脚本**对真实服务调用（Node + `app/web/shared/crypto.js` 生成真实凭证与密文，iter=100000 加速），重点构造异常：冲突、越界、损坏输入、回滚。
- 查库（python3 sqlite3）与日志，确认无明文、无令牌原文。
- `find … -newermt "<测试第2次 已开始时间>"`：之后不得有代码改动。
- 规则：`git status` 无擅自提交、项目内无 `*.db* *.pem *.key *.crt node_modules *.exe`、无系统改动。
- 清理：停临时服务（`pgrep -x <二进制名>`，**禁止 `pgrep -f <路径/提示词>`**）、删临时目录与缓存、Windows 证书库里的测试根证书删到数量为 0。

## 5. 与用户协作的硬规则（摘要，全文见全量约定）

1. 全程中文；先复述理解再动手；**一次只问一个问题**；有选项就列选项（推荐项可标注），不自行假设、不用默认值填充。
2. 改代码、删文件、提交、推送、tag、Release 前必须确认。
3. **用户测试一律不手动输入任何密码**：测试密码预填 / 一键填入 / 「填入错误密码」按钮；测试页打开即自动运行。
4. 告诉用户某个命令用法前，先在真实环境执行一次。
5. 汇报给结论和证据，不说「应该没问题」；失败贴原始输出。
6. 文档改完读回确认落盘。
7. 用户说「收工」：输出完成清单、问题（现象/根因/处理）、未完成与待确认、下一步、环境与文件状态，询问后同步进 `doc/PROJECT_STATE.md`。

## 6. 环境

| 项 | 值 |
|---|---|
| WSL 发行版 | `lxsyzd`（Ubuntu），与其他项目共用（用户已同意） |
| Go | `/usr/local/bin/go` 1.27.0；缓存 `GOPATH=$HOME/build/keydock/gopath`、`GOCACHE=$HOME/build/keydock/gocache`；`GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`（命令前缀设置，不写全局） |
| Node | `/usr/local/node/bin/node` v22（仅测试用，**禁止 npm install**） |
| Docker | 29.8.0；镜像只本地构建，**禁止 push / login**（阶段 7 由总负责经用户确认后做） |
| 编码 Agent | TRAE `trae-cli` 0.217.0，`-m DeepSeek-V4.1-Flash`（区分大小写） |
| 测试 Agent | CodeBuddy 2.188.0，`--model deepseek-v4.1-flash`（小写） |
| 日志 | `$HOME/build/keydock/logs/` |
| 临时服务（验收用） | 临时 `KD_ROOT`、自签证书放 `$HOME/build/keydock/<名称>/`；`env KD_ROOT=… KD_LISTEN=:180xx KD_CERT=… KD_KEY=… KD_TEST_PAGES=1 setsid nohup <二进制> &`；**测试页需在项目目录下启动**（从运行目录读 `test/`）；二进制名不要和数据目录同名 |
| 浏览器信任测试证书 | 生成测试根 CA（CN 含「delete after test」）→ `certutil.exe -user -addstore Root` → 测完 `-delstore` 循环删到计数为 0 |
| GitHub | 公开空仓库 https://github.com/mylxnet/KeyDock，本地 `origin` 已配，`push.default=nothing`，**一次都没推送**；家里 WSL 的 `gh` 用细粒度令牌登录（到 2027-10） |

### 6.1 公司电脑的差异（接手前必须确认）

公司电脑**没有**家里的 `E:\app\password`、WSL `lxsyzd`、TRAE / CodeBuddy 登录状态。接手 Agent 先向用户确认（一次一问）：
1. **代码怎么过去**：用户的选择未定。可选：U 盘 / NAS 共享整个 `E:\app\password`（含 `.git`）；或 `git bundle create keydock.bundle --all` 带过去再 `git clone`。**不要为了同步而推送到公开仓库**——NAS 地址尚未清理（见第 8 节）。
2. 公司电脑的 WSL / Go / Node / Docker 情况；没有就按约定 §二 新建独立环境（用户决定是否用 WSL）。
3. 编码、测试 Agent 在公司电脑用什么、什么模型；改 `.agent/agents.env` 并实测。
4. 路径变化：`start_stage.sh`、`agent_status.sh` 按脚本位置推算项目根目录，可直接用；`agents.env` 里的 `-C /mnt/e/app/password` 与 `LOG_DIR` 要按新路径改；`test/*.sh` 若有写死路径需检查。
5. 回家后要再同步回来，两边不要同时改。

## 7. 关键约定与决定（散落在对话中、已写入各文档，这里汇总）

| 项 | 决定 |
|---|---|
| 保存提示 | 弹窗「保存/更新｜不保存｜此网站永不保存」 |
| 填写 | 一个账号自动填，多个弹列表；只填不提交；**不改网页元素样式、不弹「已填写」提示** |
| 匹配 | 主域名（PSL），IP/localhost/单标签按完整主机名 |
| 特殊页面 | 支持分步登录、iframe（跨主域 iframe 需点击才填） |
| 解锁 | 浏览器开着保持解锁；靠服务端会话 cookie `kd_sess` 判断浏览器重启（三浏览器实测通过；GM_cookie 不用） |
| 离线 | 本地缓存密文，离线可填可存，联网补传；冲突按 updatedAt 新者胜，旧版入历史 |
| 历史 / 删除 | 每账号历史 10 版；软删除，90 天后彻底清除 |
| 设备 | 每浏览器随机设备 ID；每次输入主密码记一条解锁记录，每设备保留 100 条；删除设备 = 删记录 + 踢下线；「设备」是独立导航页 |
| 后台导航 | 账号｜导入｜设备｜设置，居中；四页内容最大宽 980px 居中；账号行只有编辑、删除（无复制按钮） |
| 导入 | 预览勾选；密码不同的逐条选「保留现有 / 用 CSV 覆盖 / 两个都保留」+ 批量；CSV 内部重复取靠后一行 |
| 备份 | 频率可设，默认每天 03:00、保留 30 份；手动备份不自动清理；**开机补做最近一次错过的备份**（C3-0）；恢复前自动备份，失败自动回滚 |
| 修改主密码 | 全库重新加密（含历史），改前备份，期间写入返回 423，完成后全部设备重新登录 |
| 配色 | 跟随系统浅色/深色 |
| 不做（v1.0.0） | 密码生成器、健康检查、备注、手机端、多用户、自动提交、明文 CSV 导出 |

## 8. 用户尚未决定 / 后续必须问的事

1. **代码如何带到公司电脑**（第 6.1 节）。
2. **推送前去掉 NAS 地址**（用户已同意方案 A）：13 个文件中的真实域名换成 `nas.example.com`，测试样例中的 IPv6 片段换成 `2001:db8::1`，真实地址只放 `deploy/.env`（不入库）；先 `cp -a` 备份整个仓库，再用 `git filter-branch`（无 filter-repo）重写全部历史，`git log -p --all | grep` 确认零出现；提交号全部变化，在文档中附新旧对照。**在阶段 7 做，做之前不推送。**
3. **公开仓库的提交邮箱**：保留 `mylxnet@qq.com` 还是换 GitHub 隐私邮箱 —— 待问。
4. 推送内容先列给用户确认。
5. 推送后建议用户删除或缩短 GitHub 细粒度令牌。
6. 本地旧镜像 `keydock:dev-stage0…3` 只保留最近 2–3 个（问用户后清理）。
7. 部署前在 NAS 上确认：fnOS 证书文件实际路径、`ss -tlnp | grep :10086` 无输出、路由器/IPv6 防火墙放行 10086、根目录 `chown -R 10001:10001`。

## 9. 文件地图

| 文件 | 作用 |
|---|---|
| `doc/HANDOVER.md` | 本文件 |
| `.agent/FULL_CONVENTIONS.md` | **全量约定**（开发项目全套约定 + 多 Agent 协作约定全文） |
| `.agent/CONVENTIONS.md`、`.agent/MULTI_AGENT.md` | 模板里的精简版约定与协作协议 |
| `.agent/agents.env` | 编码 / 测试命令与模型 |
| `.agent/bin/` | `start_stage.sh`、`run_agent.sh`、`agent_status.sh`、`wait_then_run.sh` |
| `doc/PROJECT_STATE.md` | 状态、踩坑、待办、构建命令（**未提交**，随阶段 3 一起提交） |
| `doc/DESIGN.md` / `doc/PROJECT.md` | 已确认的设计方案 / 技术方案 |
| `prototype/index.html` | 已确认的界面标准（双击可开，测试密码已预填） |
| `doc/tasks/RULES.md` | 编码 / 测试 Agent 通用规则 |
| `doc/tasks/stageN*.md` | 各阶段任务、接口、进度、报告、测试报告、验收结论 |
| `doc/tasks/STATUS.md` | 状态流水（脚本写） |
| `doc/tasks/MONITOR.md` | 给无命令行的监督 agent：「请阅读并执行 doc\tasks\MONITOR.md」 |
| `test/test_api.sh`、`test_sync.sh`、`test_backup.sh`、`test_vault.js` | 端到端脚本，无需人工输入 |
| `E:\app\_template` | 通用新项目模板（不在本仓库），`TEMPLATE_USAGE.md` 为说明 |

## 10. 给接手 Agent 的开场白（可直接用）

> 我已读完交接文档、全量约定和项目状态。项目是密钥坞 KeyDock，服务端已完成（阶段 0–2d，7 个本地提交），阶段 3 管理后台前端已由编码和测试 Agent 跑完但未验收，且 STATUS.md 显示编码结束晚于测试第 2 次开始、测试第 1 次未被终止，需要先核对。
> 在开始之前，我想先确认一个问题：项目代码现在是否已经完整复制到这台电脑上（包括 `.git` 目录）？
