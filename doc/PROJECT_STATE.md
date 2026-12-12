# 密钥坞 KeyDock 项目状态 / 交接

> 更新：2026-12-13 00:12 · by Mr lin · 维护者：AWS Quick（总负责与验收）

## 当前版本

- 版本：v1.0.0（开发中，`VERSION` 唯一来源）
- 本地 git：`main`，7 个提交；远程 `origin` = https://github.com/mylxnet/KeyDock （公开、空仓库，**未推送**，`push.default=nothing`）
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
| 3 | 管理后台前端第一部分：编码与测试已结束，**未验收、未提交**（29 个文件） | — |

各阶段验收结论：`doc/tasks/stageN_acceptance.md`；状态流水：`doc/tasks/STATUS.md`。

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

## 架构决策

端到端加密（PBKDF2 60 万次 + HKDF + AES-256-GCM），服务端只存密文；单用户；主域名匹配；离线缓存 + 最后修改为准 + 历史 10 版；解锁记录每设备 100 条；已删除 90 天清除；备份频率可设、默认每天 03:00 保留 30 份、开机补做最近一次错过的备份；修改主密码期间写入返回 423；服务端会话 cookie 判断浏览器重启。

## 已知限制

- 外网仅 IPv6，IPv4-only 网络按离线处理。
- Edge「启动增强 / 继续上次浏览」会让浏览器后台常驻，关闭窗口不锁定（写入 README 故障排查）。
- 刷新管理后台页面需重新解锁（VK 只在内存）。

## 待办（按优先级）

1. **验收阶段 3**：STATUS.md 显示测试第 2 次（23:57:18）早于编码结束（23:58:43），测试第 1 次 23:58:13 才结束且无「已终止」记录——核对文件修改时间、必要时重跑测试，查清模板终止逻辑为何未生效；然后浏览器自动化走全流程并与 demo 截图对比；再交用户（密码预填）。
2. 阶段 4a 导入、4b 设备与设置。
3. 阶段 5a / 5b / 6 油猴脚本。
4. 阶段 7：打包；NAS 地址换占位符（13 个文件）并重写历史（先备份仓库）；确认提交邮箱；推送 GitHub；DEPLOY.md；飞牛部署（查 fnOS 证书路径、`ss -tlnp | grep :10086`、放行端口）；九项验收。
5. 清理旧镜像：只保留最近 2–3 个 `keydock:dev-stage*`。
6. 项目推送后：在 GitHub 删除或缩短 `gh` 使用的细粒度令牌（有效期至 2027-10，存于 WSL `/root/.config/gh/hosts.yml`）。

## 构建与验收命令

```bash
cd /mnt/e/app/password
B=$HOME/build/keydock; export GOPATH=$B/gopath GOCACHE=$B/gocache GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct
(cd app && go build ./... && go vet ./... && go test -race -count=1 ./...)
(cd test_codebuddy/go && go test -race -count=1 ./...)
PATH=/usr/local/node/bin:$PATH node --test test/ && node --test test_codebuddy/js/
for s in test_api test_sync test_backup; do bash test/$s.sh; done
bash scripts/build.sh                     # 构建镜像（不推送）
bash .agent/bin/start_stage.sh <阶段>     # 启动编码 + 测试
```
