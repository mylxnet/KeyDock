# 阶段 4a 接口约定（管理后台 · 导入页）

> 界面标准：`prototype/index.html` 的导入视图（`importView` / `readF` / `csvRows` / `parseCSV` / `impPreview` / `runImport` 及配套常量）——布局、文字、按钮顺序、列宽、配色以它为准，不得自行改动。加密与同步接口沿用 `stage2c/2d_interfaces.md` 与 `stage3_interfaces.md`（无服务端改动）。
> 前端零依赖、无构建工具；CSP 为 `default-src 'self'`，**禁止内联脚本与内联事件属性（on*=…）**，事件一律 `addEventListener`。

## 0. 范围

- 新增 `app/web/shared/csv.js`（逻辑模块）与 `app/web/test/test_csv.js`；修改 `app/web/app.css`（补类）与 `app/web/js/app.js`（导入页）。
- **不改**：服务端、`index.html` 脚本加载顺序之外的结构、`shared/crypto.js`、`shared/api.js`、`shared/psl.js`、`js/vault.js`、`js/ui.js` 的既有签名。
- 「用 CSV 覆盖」的旧密码进历史由服务端既有机制完成（`/sync/push` 接受较新版本时自动写历史）；前端**不需要也不得**直接操作历史接口。历史 reason 由服务端 Decide 决定（视为编辑），前端不传 reason。

## 1. 文件结构（新增部分）

```
app/web/
├── shared/csv.js     KDCsv（逻辑模块，Node 可测；UMD：root.KDCsv / module.exports）
├── js/app.js         renderImportPage（本阶段主要改动）
├── app.css           补第 3 节所列类
└── test/test_csv.js  编码方自测（Node --test 可发现）
```

`index.html` 增加 `<script src="/shared/csv.js"></script>`，放在 `shared/api.js` 之后、`js/vault.js` 之前（逻辑模块不得访问 `document` / `window.localStorage`）。

## 2. `KDCsv`（shared/csv.js）

```js
KDCsv.parse(text, fname, existing) → { fname, rows }
// text：CSV 全文（调用方已去 BOM；parse 内不再处理 BOM 也允许兼容处理，以不破坏首列数据为准）
// fname：文件名，原样放入返回值
// existing：现有账号数组，元素含 { url, username, password }（来自 vault.items()）
// 校验失败抛 Error，err.code ∈ 'BAD_FORMAT' | 'BAD_HEADER' | 'TOO_MANY'，message 为界面文案
```

- **解析**（RFC 4180 风格，与 prototype `csvRows` 一致）：`,` 分列；`"…"` 包裹的字段可含逗号、换行；`""` 转义为 `"`；行分隔支持 `\r\n` / `\n` / `\r`；末行无换行符也算一行；所有单元格都为空的行丢弃。
- **表头校验**：首行 `trim().toLowerCase()` 后必须含 `url`、`username`、`password` 列（`name` 可缺省）。不满足抛 `BAD_HEADER`，message 须含当前表头原文（逗号连接）。
- **条数上限**：数据行 > 10000 抛 `TOO_MANY`（界面文案「超过 10,000 条上限，请分批导入」）。
- **行记录**：`{ k, title, url, user, pw, st, act, on }`；`k` 为数据行序号（0 起，表头不计入，与 prototype `parseCSV` 一致），供界面 `data-k` 关联。
- **分类规则**（与 prototype `parseCSV` 一致，主机名提取与现有代码同一定义，即 `js/ui.js` 的 `hostOf`）：
  1. 网址不以 `http://` / `https://` 开头，或密码为空 → `st='bad'`（界面显示：有网址为「缺少密码」，否则「网址无效」）。
  2. 文件内重复：`baseDomain(主机名) + '\n' + username` 相同视为同键，**只保留文件中靠后的一行**，靠前的行 `st='fdup'`（键计算允许用 `KDPsl.baseDomain` 或与 prototype 相同的主机名定义，二选一并在代码注释说明）。
  3. 与现有账号比对（host + username 相同）：密码完全相同 → `st='same'`；不同 → `st='dup'` 且 `act='keep'`。
  4. 其余 → `st='new'`。
  5. 默认勾选：`new` 与 `dup` 的 `on=true`；`same` / `fdup` / `bad` 的 `on=false`。
- 纯逻辑函数，不得依赖 DOM。

## 3. `app.css` 补充类

从 `prototype/index.html` 的 `<style>` 移植（变量名两侧一致，均 `--k-*`），不得改动既有类：

```
.drop          拖拽区虚线框
.drop.over     拖入高亮
.prog / .prog i  进度条
.log           实时日志框（等宽字体、150px 高、pre-wrap）
.st.fdup       「文件内重复」徽标
.st.bad        「无法导入」徽标
```

## 4. 导入页（js/app.js · renderImportPage）

路由：`state.page==='import'` 时调 `renderImportPage($('#main'))`，替换现有占位页；`vault.state!=='unlocked'` 的处理与其它页面一致。

### 4.1 选择文件区（区域 A）

与 prototype `importView` 一致：拖拽区（`drop` / `dragover` / `dragleave`）+「选择文件」（隐藏 `<input type="file" accept=".csv">`）+「用示例数据演示」按钮（prototype 的 `SAMPLE` 数据原样保留）+ 说明文字。

- `readF` 语义：非 `.csv` 后缀、文件 > 20 MB、`BAD_HEADER`、`TOO_MANY` 均在**选择文件后立即**在 `#fierr`（errbox）提示，不等到点击导入；`BAD_HEADER` 的提示含当前表头。选文件后 `input.value=''` 以便重复选同一文件。
- 文件内容 `FileReader.readAsText(f,'utf-8')`，去除 BOM（`\uFEFF`）后调 `KDCsv.parse`，现有账号取 `vault.items()`。

### 4.2 预览区（区域 B）

与 prototype `impPreview` 一致：标题「预览：文件名」；统计徽标行（新增 / 密码不同 / 完全相同 / 文件内重复 / 无法导入 各计数）；`dup` 存在时右侧「密码不同的条目全部设为」下拉（保留现有 / 用 CSV 覆盖 / 两个都保留，选后应用到全部 dup 行并同步各行下拉，批量下拉自身复位为「选择…」）；表格（列宽按 prototype：44px / 18% / 28% / 20% / 104px / 140px）：全选框、名称（空显示「—」）、网址（title 提示完整网址）、用户名、状态徽标、处理列（仅 `dup` 行有下拉）。

- 行勾选只对 `new` / `dup` 可用，其余 disabled。
- `#selc` 实时显示「将导入 N 条」；N=0 时「加密并导入」禁用。
- 「取消」清空导入状态并重渲染导入页。
- 状态徽标 title：`fdup` 行加「同一账号在文件里出现多次，只导入靠后的一行」。

### 4.3 执行（加密并导入）

与 prototype `runImport` 语义一致：

1. 导入集合 = 勾选且（`new` 或（`dup` 且 `act!=='keep'`））。进入进行中状态：`D.busy=true` 重渲染外壳、禁用区域 B 全部输入与按钮、显示进度条与日志框。
2. 逐条执行并写日志（时间戳 + 标签 + 主机名 + 用户名 + 结果）：
   - `new` → `vault.saveItem({ title: r.title || hostOf(r.url), url, username, password, groupId:'' })`
   - `dup + both`（两个都保留）→ 新建账号，标题 = `r.title || hostOf(r.url)`，后缀「（导入）」
   - `dup + over`（用 CSV 覆盖）→ `vault.saveItem({ id: 现有条目id, title/url/username/groupId 取现有值, password: r.pw })`
3. 进度条宽度 = 已完成数 / 总数 × 90%；全部执行完后「上传收尾」阶段推到 100%。
4. 单条失败（含 KDConflict）**不中断**：日志记失败原因，继续下一条；结束统计「完成：成功 X 条，失败 Y 条」。
5. 完成后 `D.busy=false`、显示 okbox：「导入完成。CSV 里的密码是明文，请删除本地的 文件名。」+「查看账号」链接（切到账号页）。
6. `duplicate key` 类错误不该出现（bad 行不导入）；服务端返回的其他错误按 KDApiError 原文记录。

### 4.4 内联事件 → addEventListener 映射（禁止 on*=）

| prototype 内联 | 实现 |
|---|---|
| `dr.ondragover/ondragleave/ondrop` | `addEventListener('dragover'|'dragleave'|'drop', …)`，`preventDefault` |
| `$('#fi').onchange` | `addEventListener('change', …)` |
| 示例数据按钮 / 选择文件 / 取消 / 查看账号 | `addEventListener('click', …)`（链接用既有路由函数） |
| `#ca` / 行复选框 / 行下拉 / `#dupall` / `#go` | `addEventListener('change'/'click', …)` |

## 5. 测试要求（CodeBuddy · 不看实现）

- `S4a-T01`：只依据本文件第 2 节，`require('…/shared/csv.js')` 验证每一条规则；构造含 BOM、引号内逗号/引号/换行、`\r\n`、末行无换行、空行、缺密码行、坏网址行的 CSV，并用 `vault.items()` 形状的数据验证三类比对结果与 fdup 取靠后一行。
- `S4a-T02`：静态检查——`index.html` 无内联 `<script>` 内容与 `on*=` 属性（导入页相关新增部分同样受检）；全部 js `node --check`；页面引用的 src 在 embed 中 GET 200；`app.css` 含第 3 节全部类且既有类定义未被改动。
- 不看 `app/web/js/`、`app/web/shared/api.js` 的实现（可 require）；不看编码方测试。
