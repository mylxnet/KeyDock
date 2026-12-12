# 密钥坞 KeyDock · 多 Agent 协作通用规则

> 适用于所有阶段。编码 Agent：TRAE（DeepSeek-V4.1-Flash）；测试 Agent：CodeBuddy（deepseek-v4.1-flash）；总负责与验收：AWS Quick。
> 依据文档：`doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/index.html`（界面标准）、本阶段 `stageN.md` 与 `stageN_interfaces.md`。冲突时：`stageN.md` > `stageN_interfaces.md` > `PROJECT.md` > `DESIGN.md`；界面以 demo 为准。

## 1. 通用

1. 全程中文：代码注释、报告、日志说明一律中文（标识符用英文）。
2. 不清楚的地方**不要假设**，写进报告的「疑问」一节，按最保守的方式实现或跳过该项。
3. 每个 shell 脚本开头 `set -eo pipefail`，不得用管道吞掉错误。
4. 只做本阶段 `stageN.md` 列出的任务，不提前做后续阶段，不顺手重构。

## 2. 禁止事项

- 禁止 `git commit` / `git push` / `git tag` / 修改 git 配置。提交由 AWS Quick 在验收通过后统一做。
- 禁止删除或改写已有文件中与本阶段无关的内容；禁止改动 `doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/`、`doc/tasks/` 下除自己报告以外的文件。
- 禁止修改系统设置：`apt` 安装、换源、`/etc`、`update-alternatives`、`/usr` 下建软链、写全局环境变量（`~/.bashrc`、`go env -w`）。确实需要时写进报告「需要确认的系统改动」，等确认。
- 禁止 `docker push`、`docker login`，禁止删除与本项目无关的镜像和容器。
- 禁止把密钥、证书私钥、测试以外的真实密码写入仓库。

## 3. 文件位置

| 内容 | 位置 |
|---|---|
| 源码 | 项目目录 `/mnt/e/app/password`（按 PROJECT.md 第 2 节） |
| Go 缓存与依赖 | `GOPATH=$HOME/build/keydock/gopath`、`GOCACHE=$HOME/build/keydock/gocache`，通过命令前缀环境变量设置，`GOPROXY=https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`（2026-12-12 实测两者均可用） |
| 编码构建输出 | `$HOME/build/keydock/out/` |
| 测试构建输出 | `$HOME/build/keydock-test/`（测试 Agent 专用） |
| 测试用临时证书、临时数据库 | `$HOME/build/keydock/tmp/`、`$HOME/build/keydock-test/tmp/`，不进项目目录 |
| 日志 | `$HOME/build/keydock/logs/` |

项目目录内不得出现 `node_modules`、编译产物、`*.db`、证书文件。

## 4. 编码 Agent（TRAE）

1. 只写 `app/`、`userscript/`、`scripts/`、`Dockerfile`、`deploy/`，以及本阶段指定的其他文件。
2. **逐模块编译**：每完成一个模块立即 `go build ./...` 与 `go vet ./...`，通过后再写下一个。
3. 每完成一个模块，往 `doc/tasks/stageN_progress.md` 追加一行：`时间 | 模块 | 编译结果 | 备注`。
4. 模块自带的最小单元测试写在包内 `*_test.go`，随模块一起通过。
5. 必须遵守 `stageN_interfaces.md` 的函数签名和可注入点；需要改接口时**不要自行改**，写进报告「疑问」。
6. 完成后写 `doc/tasks/stageN_report.md`（格式见第 6 节）。**报告写完即视为本阶段结束**，测试 Agent 的第二次运行会以它为启动信号，所以报告最后才写。

## 5. 测试 Agent（CodeBuddy）

1. 只写 `test_codebuddy/`（Go 测试放 `test_codebuddy/go/`，作为独立模块，通过 `replace` 只读引用 `../../app`），构建到 `$HOME/build/keydock-test`。
2. 只依据 `stageN_interfaces.md`、`PROJECT.md` 第 14 节测试计划和 `stageN.md` 的验收清单写测试；**不看 `app/` 下的实现和编码 Agent 写的测试**。
3. 测试不碰真实网络服务、真实 NAS、Windows 真实目录；时间、路径根目录、证书路径都用接口规定的注入点。
4. 每阶段运行两次：
   - **第 1 次**（与编码 Agent 同时启动）：只写测试，能编译的先编译；不等待、不轮询，写完就退出，在 `doc/tasks/stageN_test_progress.md` 记录写了哪些用例。
   - **第 2 次**（编码报告出现后由脚本自动启动）：重新编译、全量运行、写缺陷单和 `doc/tasks/stageN_test_report.md`。
5. 缺陷单格式：`编号 | 用例 | 现象 | 期望 | 初步判断（代码错 / 测试错 / 方案不清）`。最终归属由 AWS Quick 判定。

## 6. 报告格式（stageN_report.md / stageN_test_report.md）

1. 做了什么（按任务编号）
2. 文件清单（新增 / 修改）
3. 命令与真实输出摘要（编译汇总、测试汇总行、自检结果，原样粘贴关键行）
4. 统计：首次编译通过模块数 / 总数；测试通过数 / 总数
5. 问题：现象 / 根因 / 处理
6. 需要确认的系统改动（没有写「无」）
7. 疑问（没有写「无」）

报告必须如实：没跑的写「未运行」，失败的写失败输出，不得写「应该可以」。AWS Quick 会删除结果重跑逐条核对。

## 7. 启动与状态（AWS Quick 执行）

Agent 一律经 `scripts/run_agent.sh <阶段> <角色> <日志> -- <命令>` 启动，脚本自动在 `doc/tasks/STATUS.md` 写「已开始 / 已结束（退出码）」，Agent 不需要写状态；监督 agent 依据 `doc/tasks/MONITOR.md` 只读文档监视。测试第 1 次运行若在编码报告出现时仍未结束，由 AWS Quick 终止，避免与第 2 次重叠。

## 8. 用户测试约定

凡是交给用户手动测试的页面或脚本，**不得要求用户手动输入任何密码**：测试密码预填或提供一键填入按钮（PROJECT.md 14.1）。测试辅助只在测试构建中存在。
