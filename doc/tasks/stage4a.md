# 阶段 4a：管理后台导入页（Edge CSV 导入）

> 先读 `doc/tasks/RULES.md`。界面以 `prototype/index.html` 的导入视图（`importView` 及相关函数）为准；接口以 `doc/tasks/stage4a_interfaces.md` 为准；冲突时以本文件为准。
> 基线：提交 `050af62`。预计 25 分钟。**本阶段不做**：设备页、设置页（备份/永不保存/修改主密码）、服务端任何改动（4b 及以后）。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C4a-1 | `app/web/shared/csv.js`（逻辑模块，UMD） | 接口第 2 节；Node 单测 `test/test_csv.js`：BOM、引号内逗号/换行/成对双引号转义、`\r\n`、末行无换行、空行过滤、表头缺失拒绝、>10000 条拒绝、行分类七种情况（new / dup / same / fdup / bad 两类） |
| C4a-2 | `app/web/app.css` 补样式 | 接口第 3 节列出的类从 `prototype/index.html` 的 `<style>` 移植（现缺 `st.fdup`、`st.bad`、`.drop`、`.prog` 等）；不改已有类 |
| C4a-3 | 导入页 UI（`app/web/js/app.js`） | 把 `state.page==='import'` 的占位页换成 `renderImportPage`；结构与文字按 `prototype/index.html` `importView`/`impPreview`：拖拽区 + 选择文件 + 示例数据演示按钮、预览表格（复选框/全选/状态徽标/逐条处理下拉/「全部设为…」/将导入 N 条/取消/加密并导入）、错误与提示；**禁止内联事件**，一律 `addEventListener`（见接口第 5 节映射表） |
| C4a-4 | 导入执行与进度 | 接口第 4 节：勾选行分类执行——新增/两个都保留 → `vault.saveItem` 新建；用 CSV 覆盖 → `vault.saveItem({id: 现有条目 id, …})` 更新密码（旧密码由服务端自动写入历史，前端不另行操作历史）；保留现有/未勾选/坏行不上传；进度条 + 实时日志 + 完成统计 + 「请删除本地 CSV」提示；进行中禁用按钮与输入 |
| C4a-5 | 整体校验 | 清缓存 `go build` / `go vet` / `go test -race -count=1` / gofmt（在 `app/` 下）；`node --check` 全部 js；`node --test test/`；`node test/test_vault.js`；三个 `test_*.sh` 回归；构建 `keydock:dev-stage4a` |
| C4a-6 | 报告 | `stage4a_progress.md` 逐模块；最后写 `stage4a_report.md`，**写完不得再改任何文件** |

## 测试任务（CodeBuddy）

依据 `stage4a_interfaces.md`，不看 `app/web/js/` 与 `app/web/shared/api.js` 的实现（可以 `require` 调用），不看编码方测试：

| 编号 | 用例 |
|---|---|
| S4a-T01 | `shared/csv.js` Node 单测（假数据 + 接口第 2 节每一条）：解析（BOM/引号/换行/空行/空字段）、表头校验（缺 url/username/password 拒绝并报当前表头）、条数上限、分类规则（主机名+用户名判定重复、文件内重复取靠后一行、缺密码/网址无效标 bad）、与现有账号比对（相同密码 same / 不同密码 dup / 新账号 new） |
| S4a-T02 | 静态检查：`index.html` 无内联 `<script>` 内容与 `on*=` 属性；所有 js `node --check` 通过；页面引用的每个 src/href 在 embed 中存在（GET 200）；`app.css` 含接口第 3 节全部类且未改动既有类定义 |

## 验收清单（AWS Quick 独立核对）

1. 清缓存 build / vet / `-race` 全通过；测试方用例全部通过或缺陷已归属。
2. `node test/test_csv.js`、`node test/test_vault.js` 与全部 `test_*.sh` 回归我亲自运行。
3. **浏览器实测**（我用浏览器自动化，`KD_TEST_PAGES=1`）：示例数据演示 → 预览表格（统计徽标与 demo 一致）→ 逐条三选与「全部设为…」→ 勾选/全选 → 导入 → 结果统计 → 账号页核对条数；真实 Edge CSV（含 BOM、引号、换行）：条数一致、重复逐条处理正确、文件内重复取靠后一行；非 CSV / 大文件 / 错表头在选择文件后立即提示；浅色 / 深色各看一遍。
4. 交给用户亲自看：密码全部预填，用户只需点击。
