# 阶段 4a 验收报告（AWS Quick 独立验收）

> 基线提交：`050af62`（阶段 3）。验收时间：2026-12-13。
> 验收方式：命令行回归全部亲自重跑；浏览器实测用 EvoX 浏览器自动化（`KD_TEST_PAGES=1`，端口 18001，临时 KD_ROOT）；代码抽查对照 `stage4a_interfaces.md` 与 `prototype/index.html` 逐段核对。编码（TRAE）与测试（CodeBuddy）报告仅作交叉参照，验收结论独立得出。

## 1. 结论

**通过**。阶段 4a（Edge CSV 导入页）功能、安全约定、界面标准均符合任务书与接口文档；未发现产品缺陷。4 条疑问已于 2026-12-13 由用户裁决「都按建议办」（见第 5 节），其中 api.go 白名单一行改动已获用户接受。

## 2. 命令行回归（全部亲自重跑，均通过）

| 项 | 结果 |
|---|---|
| 清缓存 `go build` / `go vet` / `gofmt -l`（app/ 下） | 通过 |
| `go test -race -count=1`（3 轮） | 通过 |
| `node --check` 全部 js | 通过 |
| `node --test test/`（32 例，含 test_csv.js） | 通过 |
| `node --test test_codebuddy/js/`（62 例，含 s4a_csv/s4a_static） | 通过 |
| `node test/test_vault.js`（两轮，真实服务端端到端） | 通过（首轮失败为 WSL 时钟回跳抖动，重跑即过） |
| 三个 `test_*.sh` 回归 | 通过 |

## 3. 浏览器实测（EvoX 浏览器自动化，https://172.25.209.179:18001，KD_TEST_PAGES=1）

### 3.1 初始化与种子数据

- 临时 KD_ROOT 全新初始化：主密码 `KeyDock-Test-2026` → 恢复密钥 → 密码库创建成功。
- 预置 2 个现有账号：淘宝/mylxnet（`Tb#2026old`）、知乎/mylxnet（`Zh#old11`），均同步成功。

### 3.2 示例数据演示（SAMPLE，10 行）

- 预览分类：2「密码不同」、1「文件内重复」（badge 带 title「只导入靠后的一行」）、1「缺少密码」（broken.example）、6 新增；默认勾选 6 条，「将导入 6 条」——与 prototype demo 语义一致。
- 批量覆盖：「密码不同的条目全部设为」= 用 CSV 覆盖后，两个 dup 行 select 同步变 over，计数 6→8。
- 执行：进度 100%，日志逐条列出覆盖 2 + 新增 6，「完成：成功 8 条，失败 0 条」；okbox「导入完成。CSV 里的密码是明文，请删除本地的 示例.csv。」+「查看账号」跳转账号页 ✓。

### 3.3 导入结果核对

- 账号页共 8 个账号，条目、用户名、网址与导入数据一一对应；知乎仍为 1 条（覆盖未另存）✓。
- 知乎编辑框：密码已覆盖为 CSV 的 `Zh#9981` ✓；「历史版本（1）」→「查看」明文为旧密码 `Zh#old11`，原因「手动修改」（服务端 Decide 决定，接口第 0 节已声明）✓——覆盖导入的旧密码正确进入历史。

### 3.4 真实 Edge CSV（BOM + CRLF + 引号内逗号/换行/成对双引号转义 + 末行无换行）

- 构造 8 行文件（含 fdup 对、ftp 坏行、缺密码行、引号内换行的密码字段），预览分类全对：新增 4、密码不同 1（淘宝/mylxnet 正确命中现有账号）、文件内重复 1 取靠后行（Fdup#222）、无法导入 2。
- 执行导入成功，条目内容与文件一致。

### 3.5 校验与交互

- 错表头（site,login,pwd）：选择文件后**立即**在 `#fierr` 提示，含当前表头原文，预览区清空 ✓。
- 非 .csv 后缀：立即提示「请选择 .csv 文件」✓。
- 同一文件重复选择：`input.value=''` 重置生效，第二次仍正常出预览 ✓。
- 「取消」：清空预览与导入状态 ✓。
- 深色 / 浅色（`prefers-color-scheme` 模拟切换）：导入页、预览表格、徽标两种主题下渲染均正常 ✓。

### 3.6 已核对的解析边界（不算缺陷，见疑问 2）

- 未加引号字段含裸引号（如 `Qw2"esc`）会使后续内容并入该字段——与 prototype `csvRows` 逐行为同构，属原型既有语义（RFC 4180 对此未定义，真实 Edge 导出会对含引号字段正确加引号转义）。

## 4. 代码抽查（对照接口文档逐段核对）

- `app/web/shared/csv.js`（190 行）：UMD 双端加载、hostOf 与 ui.js 同一定义、`KDPsl.baseDomain` 退回主机名、RFC 4180 风格 csvRows、BOM 兼容去除、表头 trim+lowerCase 校验（BAD_HEADER 含表头原文）、10000 上限（TOO_MANY）、七类分类（new/dup/same/fdup/bad 两类）、fdup 从后往前扫描取靠后行、默认勾选 new+dup——与接口第 2 节逐条一致，纯逻辑无 DOM 依赖 ✓。
- `app/web/js/app.js` 导入页（约 795–1138 行）：SAMPLE 与 IMP_ACT/IMP_STL 原样保留；无任何内联事件（全 addEventListener）；CSP 下用 CSSOM（setStyle）替代内联 style，间距/列宽（44px/18%/28%/20%/104px/140px）与 prototype 一致；readImportFile 立即校验后缀/大小/表头/条数；runImport 语义（导入集合过滤、over 用现有条目 id 仅改密码、both 加「（导入）」后缀、单条失败不中断、进度 90%→100%、okbox 提醒删 CSV、完成后清空 imp 状态）与接口第 4 节一致 ✓。
- `app/web/app.css`：`.drop/.drop.over/.prog/.prog i/.log/.st.fdup/.st.bad` 全部存在，`git diff` 确认**零删改既有类** ✓。
- `index.html`：`/shared/csv.js` 位于 api.js 之后、vault.js 之前 ✓。
- 内联事件全仓扫描（js/、index.html、shared/）：无 `on*=`、无内联 `<script>` 内容 ✓。
- 测试侧改动仅限测试文件与其 index 注册、`s3_static.test.js` 预期脚本列表（合理）；测试 Agent 未查看实现代码的约定无法直接验证，但其用例接口形状与接口文档一致。

## 5. 疑问（已裁决：2026-12-13 用户裁决「都按建议办」）

1. **服务端白名单一行改动（编码报告疑问 1，我核实属实且必要）**：`app/internal/api/api.go` 的 `sharedFiles` 增加 `"csv.js": true` 一行。没有它浏览器无法加载 `/shared/csv.js`，导入页必然失败，且 S4a-T02 要求该地址 GET 200。这是任务书「本阶段不做服务端改动」与接口第 1 节的内在矛盾，编码方处理正确。**用户已接受**。
2. **裸引号解析语义**：未加引号字段含裸引号时后续内容并入该字段——与 prototype 逐字节同构，非编码缺陷；真实 Edge 导出不受影响。**裁决：维持现状，不修**。
3. **`k` 的语义**：实现与 prototype 一致（表头移除后数据行 0 起序号）；接口「0 起，含表头偏移」表述有歧义。**裁决：接口文档已改为「数据行序号（0 起，表头不计入，与 prototype 一致）」**。
4. **验收临时文件 `monitor_report_4a.html`**：仓库根目录的监视器展示页（纯静态、无脚本、9.2 KB），派工时监视脚本生成、未在任务书中申报。内容无敏感信息，但**不属于本阶段交付物**。**裁决：不纳入提交，已删除**。

## 6. 清理确认（验收后已全部执行）

- 测试服务已停（pid 37416 已杀，18001 端口已释放）。
- `app/keydock` 临时二进制已删除；`/mnt/e/app/tmp_acc4a/` 已删除。
- Windows 信任库 `CurrentUser\Root` 中 5 个相关 thumbprint（本次 1 个 + 阶段 3 残留 4 个）全部删除，`kd-acc-test` 残留计数 0；`E:\app\kd-acc-test.crt` 已删除。
- 仓库内 12 个 `tmp_*` 验收脚本、仓库外 `E:\app\tmp_*.sh|ps1`、`tmp_edge_test.csv`、`tmp_setfile*.js`、`/tmp/kd_acc4a.log` 全部删除并核实。
- 浏览器 seed 标签页已关闭。
- 恢复密钥 `FYR9P-…` 仅本次临时 KD_ROOT 有效，随 KD_ROOT 删除自然作废。

## 7. 待提交清单（用户确认疑问后执行）

- 新增：`app/web/shared/csv.js`、`test/test_csv.js`、`test_codebuddy/js/s4a_csv.test.js`、`test_codebuddy/js/s4a_static.test.js`、`doc/tasks/stage4a*.md`（任务书/接口/进度/报告/测试报告/本验收报告）。
- 修改：`app/internal/api/api.go`（1 行，疑问 1）、`app/web/app.css`、`app/web/index.html`、`app/web/js/app.js`、`test/index.js`、`test_codebuddy/js/index.js`、`test_codebuddy/js/s3_static.test.js`、`doc/tasks/STATUS.md`。
- 不提交：`monitor_report_4a.html`（疑问 4，建议删除）。
