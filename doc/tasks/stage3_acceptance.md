# 阶段 3 验收报告（stage3_acceptance.md）

- 验收人：AWS Quick（总负责，独立验收）
- 日期：2026-12-13
- 基线提交：`8f08c4c`（阶段 2d），验收对象为工作区未提交改动（编码 Agent TRAE、测试 Agent CodeBuddy 产出）
- 结论：**通过（带 2 条疑问记录，无阻塞缺陷）**，可提交用户亲测。

## 1. 独立复测（全部亲自重跑，不采信 Agent 报告）

环境：WSL lxsyzd，`GOPATH=~/build/keydock/gopath`，全新 `GOCACHE=~/build/keydock/gocache_acc`，GOPROXY 阿里云。

| 项目 | 结果 |
|---|---|
| `go build ./...`（在 `app/` 下，全新缓存） | OK |
| `go vet ./...` | OK |
| `gofmt -l`（app、test、test_codebuddy、scripts） | 无输出（格式合规） |
| `go test -race -count=1 ./...` 连续 3 轮 | 3 轮全 OK，每轮 9 包 ok，无 FAIL |
| 测试方 Go 用例 `test_codebuddy/go`（独立 go.mod，-race） | OK（keydock/test 284s + backuppkg 19s） |
| `node --check` 全部 js（app/web、test、test_codebuddy、userscript） | OK |
| `node --test test/` | 32/32 OK |
| `node --test test_codebuddy/js/` | 62/62 OK |
| `node test/test_vault.js` | 首轮 FAIL（见 3.2），单独重跑 2 轮均 OK |
| `test/test_api.sh`、`test/test_sync.sh`、`test/test_backup.sh` | 全 OK |

说明：第一轮后台脚本因在项目根目录跑 Go 命令而全 FAIL（go.mod 在 `app/` 下），属验收脚本自身错误，修正后重跑；`test_vault.js` 与三个 `test_*.sh` 不能并行（都会自起临时服务/同名二进制），改为串行后全过。

## 2. 浏览器实测（`KD_TEST_PAGES=1`，端口 18001，自签证书，深/浅色）

临时服务：`keydock-acc`，独立 KD_ROOT，测试完成后清理（见第 5 节）。

| 用例 | 结果 |
|---|---|
| 初始化页：主密码预填（test-assist）、强度条、创建 | OK，恢复密钥页正常（复制/打印/勾选确认/完成） |
| 账号页：列表、分组侧栏、计数、「这个分组还没有账号」空态 | OK |
| 新增账号弹窗：字段、分组下拉、保存并同步 | OK（密码字段不预填属设计） |
| 编辑弹窗：双 Tab（基本信息/历史版本）、密码留空=不修改 | OK |
| 历史版本：改密后 (1)→操作后 (5)；reason 标签「手动修改/删除前/恢复前」；查看/隐藏切换；恢复此版本带确认 | OK，恢复后数据正确 |
| 删除账号：确认弹窗文案、列表移除 | OK |
| 设置 → 已删除：条目、删除时间、找回；找回归位、90 天提示 | OK |
| 新建分组「开发」、账号移入分组、分组计数 | OK |
| 搜索：gitlab 无匹配空态、github 命中 | OK |
| 锁定 → 解锁页（预填、填入错误密码按钮、忘记主密码链接） | OK |
| 错误密码：红字「主密码错误」 | OK |
| 正确密码解锁、找回数据完整 | OK |
| 忘记主密码：恢复密钥预填（sessionStorage kd.test.rk）、重设生成新恢复密钥、旧密钥作废提示 | OK |
| 重设后旧密码失效、新密码解锁、数据完整（toast「主密码已重设，其他电脑需重新解锁」） | OK |
| 深色主题（默认）与浅色主题（`prefers-color-scheme: light` 模拟） | 两套配色均正常，与 prototype 一致 |
| 页脚 `vdev by Mr lin`、油猴脚本链接、数据目录显示 | OK |

## 3. 疑问与说明（不阻塞验收）

### 3.1 stage3.md 写「四个 `test_*.sh`」，仓库只有 3 个
`test/` 下与 git 全历史均只有 `test_api.sh`、`test_sync.sh`、`test_backup.sh`；stage2d 验收报告也写「三个」。判断为 stage3.md 笔误（多写一个），不补造脚本。若后续想起第四个用例名称，可补入阶段 4a 任务。

### 3.2 test_vault.js 首轮失败：时钟回跳抖动，非代码缺陷
失败点：「两个 vault 实例模拟两设备冲突」中 A 实例（持最新版本）自己被服务端判 superseded。根因：本机 WSL 时钟回跳约 60 秒（`timedatectl` 显示 `System clock synchronized: no`，RTC 比系统时钟快约 61 秒），A 第二次写入的 `updatedAt` 按回跳后的时钟生成，小于已存版本的 `UpdatedAt`，被 `/sync/push` 的 `in.UpdatedAt > current.UpdatedAt` 规则（`app/internal/api/sync_api.go:341`）正确拒绝。单独重跑 2 轮均通过，实现符合规格。该坑已写回模板 `.agent/MULTI_AGENT.md` 第 8 节。

### 3.3 终止逻辑疑点（沿用本验收前置结论）
STATUS.md「23:58:13 测试第1次 已结束」在「23:57:18 测试第2次 已开始」之前的倒挂，为 WSL 时钟回跳造成的假重叠：按 append-only + flock 的物理行序，实际无进程重叠；`.pgid_3_测试第1次` 已被清理、wait 日志显示正确跳过。`.agent/bin/`（run_agent.sh 等）与模板逐字节一致，selftest 全 PASS，**不改脚本**。

### 3.4 与 demo 的差异
- 顶栏「导入 / 设备」页未实现（阶段 4a/4b 范围），点击为占位，符合 stage3.md 不做清单。
- 设置页「备份 / 永不保存的网站 / 修改主密码」显示「将在后续版本提供」，符合不做清单。

## 4. 代码改动核对
- r2（测试第 2 次）启动后无任何代码文件改动：app/、scripts/、test/ 最新代码 mtime 23:56:52，早于 23:57:18；其余为 Agent 自己写的测试与文档。
- `.agent/bin/` 与模板 `_template/.agent/bin/` 逐字节一致。
- git 状态：11 个已跟踪文件修改 + 22 个未跟踪新文件，验收通过后由总负责统一提交。

## 5. 验收环境清理（报告落盘后执行）
- 停临时服务 `keydock-acc`（端口 18001），删 `~/build/keydock/acc/`。
- 删项目根 `tmp_*.sh` 临时脚本。
- 删 Windows 用户证书库中的测试根证书 `CN=keydock-acc-delete-after-test`（certutil 删后计数为 0）。
- 删 `E:\app\kd-acc-test.crt`。

## 6. 待用户亲测清单（密码已预填，无需输入）
启动方式：`bash .agent/bin/run_agent.sh` 之外的正式入口（`app/cmd/keydock` 构建产物），或按 HANDOVER 第 6 节：在项目目录 `E:\app\password` 起 WSL 服务后访问 `https://localhost:10086`。测试辅助页（KD_TEST_PAGES=1）会自动预填：
- 主密码 `KeyDock-Test-2026`，重设后新主密码 `KeyDock-New-2026`（test-assist.js 下发）。
- 亲测路径建议：初始化 → 抄恢复密钥 → 新增账号 → 编辑改密 → 历史版本查看/恢复 → 删除 → 设置→已删除→找回 → 新建分组 → 搜索 → 锁定/解锁（含错误密码） → 忘记主密码重设 → 深浅色切换。
