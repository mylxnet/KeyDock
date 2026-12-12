# 阶段 3：管理后台前端（初始化、解锁、账号、分组、编辑、历史、已删除）

> 先读 `doc/tasks/RULES.md`。界面以 `prototype/index.html` 为准；接口以 `doc/tasks/stage3_interfaces.md` 为准；冲突时以本文件为准。
> 基线：提交 `8f08c4c`。预计 35 分钟。**本阶段不做**：导入、设备、备份设置、修改主密码界面（4a/4b）。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C3-0 | 服务端：补做错过的备份 | 按 `stage2d_interfaces.md` 第 7 节；注入时钟单测：停机跨过计划点后启动 → 补 1 次；跨过 3 个计划点 → 只补 1 次；已备份过不补 |
| C3-1 | `/test-assist.js` 路由与文件 | 接口第 4 节；单测：开关两种状态 |
| C3-2 | shared/api.js | 接口第 2 节；Node 单测用假 fetch 覆盖：头部、204、错误映射、NETWORK、超时、静默续签只触发一次 |
| C3-3 | js/vault.js | 接口第 3 节；Node 测试**对真实服务**（`test/test_vault.js`，脚本内自起临时服务、临时证书、`NODE_TLS_REJECT_UNAUTHORIZED=0`、iter=100000）：init → lock → unlock → saveItem×3 → 分组增改删 → 删除 → deleted() → 找回 → history → restoreHistory → 两个 vault 实例模拟两设备冲突 → recover |
| C3-4 | app.css | 从 prototype 移植，去掉 demo 专用部分；四页同宽 980px 居中、导航居中、跟随系统深浅色 |
| C3-5 | 初始化 / 解锁 / 忘记主密码 / 恢复密钥展示 | 与 demo 一致；错误、锁定倒计时按接口第 6 节 |
| C3-6 | 账号页 | 分组栏（全部、各分组、未分组、新建、改名、删除）、搜索、计数、表格（网站、用户名、分组、修改时间、编辑、删除）、新增 |
| C3-7 | 编辑弹窗 + 历史版本 | 两个页签、密码显示/隐藏、网址校验、历史查看与恢复 |
| C3-8 | 设置页「已删除」与占位页 | 接口第 6 节 |
| C3-9 | 顶栏与页脚 | 同步状态、锁定按钮、版本署名 |
| C3-10 | 整体校验 | 清缓存 build / vet / `-race -count=1` / gofmt；`node --check` 全部 js；`node --test test/`；`node test/test_vault.js`；四个 `test_*.sh` 回归；构建 `keydock:dev-stage3` |
| C3-11 | 报告 | `stage3_progress.md` 逐模块；最后写 `stage3_report.md`，**写完不得再改任何文件** |

## 测试任务（CodeBuddy）

依据 `stage3_interfaces.md`，不看 `app/web/js/` 与 `app/web/shared/api.js` 的实现（可以 `require` 调用），不看编码方测试：

| 编号 | 用例 |
|---|---|
| S3-T01 | C3-0 补备份：三种情况（Go，注入时钟） |
| S3-T02 | `/test-assist.js` 开关、Content-Type、关闭时长度 0 |
| S3-T03 | KDApi：用假 fetch 验证接口第 2 节每一条 |
| S3-T04 | KDVault 对真实服务（自建临时服务）：init/lock/unlock 状态流转、错误主密码 KDApiError AUTH_FAILED、filter/counts、saveItem 校验（BAD_URL、空标题取主机名）、分组重名与长度、deleteGroup 后组内账号变未分组、delete/undelete、history 与 restoreHistory、两实例冲突抛 KDConflict 且缓存更新为服务端版本、recover 后旧 RK 失效 |
| S3-T05 | 静态检查：`index.html` 无内联 `<script>` 内容与 `on*=` 属性；所有 js `node --check` 通过；页面引用的每个 src/href 在 embed 中存在（GET 200） |

## 验收清单（AWS Quick 独立核对）

1. 清缓存 build / vet / `-race` 全通过；测试方用例全部通过或缺陷已归属。
2. `node test/test_vault.js` 与全部 `test_*.sh` 回归我亲自运行。
3. **浏览器实测**（我用浏览器自动化，`KD_TEST_PAGES=1`）：初始化 → 恢复密钥 → 新增 3 个账号 → 分组 → 搜索 → 编辑 → 历史恢复 → 删除 → 找回 → 锁定 → 错误密码 → 解锁；逐页与 demo 截图对比布局；浅色 / 深色各看一遍。
4. 交给用户亲自看：密码全部预填，用户只需点击。
5. 文件修改时间不晚于「测试第2次 已开始」；规则遵守。
