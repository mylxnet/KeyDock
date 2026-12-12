# 阶段 2d 测试进度（第 1 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）。本轮只写用例并做编译，不等待、不轮询实现；
> 依据仅 `doc/tasks/stage2d_interfaces.md`、`doc/tasks/stage2d.md`（测试任务表）与 `doc/PROJECT.md` 第 4、5、6.5、6.6、7、14 节，未查看 `app/` 实现与编码 Agent 的测试。

## 1. 新增文件

| 文件 | 内容 |
|---|---|
| `test_codebuddy/go/backuppkg/helpers_test.go` | 包级测试辅助：临时目录、Asia/Shanghai 时区、打开 store、设置写入、直接查库 |
| `test_codebuddy/go/backuppkg/safe_rel_test.go` | S2d-T01 SafeRel |
| `test_codebuddy/go/backuppkg/nextat_test.go` | S2d-T02 NextAt |
| `test_codebuddy/go/backuppkg/service_test.go` | S2d-T03 Run / Prune / Tick / 失败与恢复 |
| `test_codebuddy/go/stage2d_helpers_test.go` | HTTP 用例辅助：设置、备份列表、下载、原始上传、目录列表 |
| `test_codebuddy/go/stage2d_settings_test.go` | S2d-T04 设置接口 |
| `test_codebuddy/go/stage2d_fs_backups_test.go` | S2d-T05 目录与备份列表/删除/下载 |
| `test_codebuddy/go/stage2d_restore_test.go` | S2d-T06 恢复 |

`backuppkg` 独立成子包，原因：`keydock/internal/backup` 可能与编码任务并行开发，
放独立包可让 HTTP 黑盒用例在包级用例暂时无法编译时照常编译。

## 2. 用例清单

### S2d-T01 SafeRel（`backuppkg/safe_rel_test.go`）

非法：`..`、`a/../../x`、`backup/../../x`、`/etc`、`/`、`a\b`、`\`、`a:b`、`C:`、含 NUL、`data`、
`data/x`、`data/a/b`、`./data`、单段 65 字符、总长 259（4×64+3）。
符号链接越界：`escape`→root 外目录、`escape/sub`、`escape/../escape` 均须报错。
合法：空串/`.`（root 本身）、`backup`、`a/b/c`、`a/./b`、`a/b/`、64 字符单段、
总长 255（4×63+3）、`database`（仅前缀相同）、`backup/2026`；断言返回 root 内绝对路径。
另测：不存在的合法深层路径应正常返回；root 内符号链接（指向内部目录）应允许。

### S2d-T02 NextAt（`backuppkg/nextat_test.go`）

- off → 零值。
- day 4+ 个时刻：01:00 当天、03:00:30 正好到点顺延次日、12:00 次日、23:59 次日、跨月、年末当天。
- week：周六→周一、周一 02:00、周一 04:00 顺延下周、周日 23:00→周一、weekday=7 周六→周日、weekday=3 跨周。
- month：月中→次月 1 号、1 号 01:00 当天、1 号 04:00 顺延次月、monthday=28 二月跨三月、12 月 31 日跨年、7 月 5 日。
- Asia/Shanghai 换算：`2026-12-11T19:00Z`（上海 12-12 03:00 正好到点）→ 次日 03:00 = `2026-12-12T19:00Z`；
  另测上海 20:00 的场景与 UTC 期望值。

### S2d-T03 调度（`backuppkg/service_test.go`）

- Run(auto)/Run(manual)：文件名正则、不含目录、文件存在于 `root/backup`、`backups.file` 为相对 root 路径、
  同一秒重名加 `-1`。
- Prune：5 份 auto + 1 份 manual，`Prune(3)` 返回 2，剩 3 条 auto 记录与 3 个文件，manual 记录与文件都保留，
  保留的 3 条记录对应文件真实存在。
- Tick：到点执行 1 次；同一分钟 0s/1s/30s/59s 重复 Tick 不增加；未到点（当天 02:00）不执行；次日再执行 1 次。
- keep=3：daily 连续 5 次 Tick 后 auto 只剩 3 份、目录 4 个 .db（含 manual）、manual 不受影响。
- 失败与恢复：备份目录被普通文件占用时 Tick 报错、`backup.last_error` 非空、`last_at` 不变；
  恢复目录后下次 Tick 成功、`last_error` 清空、`last_at` 更新。

### S2d-T04 设置接口（`stage2d_settings_test.go`）

- 默认值 day/1/1/03:00/30/backup，lastAt=0、lastError 空、nextAt 在 25 小时内。
- 每字段非法值 400 + `BAD_SETTING` + message 含字段名，且非法值不落库：
  freq（空/hourly/DAY）、weekday（0/8/-1）、monthday（0/29）、time（24:00/3:00/03:60/0300/03:00:00/空）、
  keep（0/366/-3）。类型不符（weekday 字符串、keep 布尔、freq 数字）同样 400。
- `dir` 非法 400 `PATH_DENIED`：`..`、`../x`、`a/../../x`、`/etc`、`/`、`a\b`、`a:b`、`data`、`data/x`、
  `data/a/b`、含 NUL、65 字符段、总长 259、root 外符号链接；且不落库。
- `DIR_NOT_WRITABLE`：普通文件冒充目录。
- 合法写入回显 + GET 一致、只读字段被忽略、week 的 nextAt 在 8 天内、off 时 nextAt=0、
  边界 keep 1/365、weekday 7、monthday 28、time 00:00/23:59。
- 认证：无令牌 401；缺 `X-KD-Device` 400。

### S2d-T05 目录与备份（`stage2d_fs_backups_test.go`）

- `fs/dirs` 根：隐藏 `.` 目录、不列普通文件、按名称升序、`data` 的 writable=false、普通目录 true、path 非空。
- 子目录 `alpha`：path/parent/唯一子项 `alpha/sub`。
- 非法 path 400 `PATH_DENIED`：`..`、`../x`、`a/../../x`、`/etc`、`a\b`、`a:b`、越界符号链接、`data`。
- `fs/mkdir`：单级/多级 200 且真实创建；已存在 409 `EXISTS`；非法路径 400 `PATH_DENIED` 且不在 root 外建目录。
- 备份列表：两次手动备份（间隔 1.1s），createdAt 降序、exists/size/createdAt 合理、首条为最新；
  文件真实存在；下载 200 + `application/octet-stream` + `attachment; filename="<name>"` + SQLite 文件头。
- 文件名不符正则（`bad.db`、日期格式错、kind 非法、`..%2F`）DELETE 与 download 均 400；
  合法但不存在 404；删除 manual 204 且记录与文件消失。
- `auto` 不可删：直接向 backups 表插入 auto 记录（HTTP 只产生 manual），DELETE 返回 409 `AUTO_PROTECTED` 且文件保留。

### S2d-T06 恢复（`stage2d_restore_test.go`）

- 坏备份均 400 `BAD_BACKUP` 且 message 非空、当前数据不变、settings 仍可读：
  随机字节、空文件、只有 SQLite 文件头、无 vault 表、vault 0 行、schema_migrations=9999。
- 超过 20 MB 上传 413；之后数据仍不变。
- 成功恢复：先 2 条 → manual 备份 → 推第 3 条 → 恢复；`restoredFrom`/`preRestore` 正确；
  旧令牌 401（sessions 清空）；主密码重新登录成功；条目等于备份（2 条，无第 3 条）；
  列表含恢复源与 `pre_restore`（kind、exists、文件非空）。
- 恢复文件名非法 400、不存在 404。
- rekey begin 后恢复 423 `REKEY_IN_PROGRESS`，且数据不变。
- 恢复期间 503 `RESTORING`：8 个并发探测协程 + 15 MB 备份拉长窗口；若整段恢复过快探测不到则 Skip 并在报告说明。

## 3. 编译结果

| 包 | 命令 | 结果 |
|---|---|---|
| `keydock/test`（HTTP 黑盒） | `go test -run '^$' -count=1 .` | **通过**（`ok keydock/test 0.003s [no tests to run]`） |
| `keydock/test/backuppkg` | `go test -run '^$' -count=1 ./backuppkg` | **失败**：`undefined: backup.Service / backup.New / backup.Kind / backup.NextAt / backup.SafeRel`（编码 Agent 尚未产出 `keydock/internal/backup` 导出符号） |

`gofmt -l` 无输出（格式已统一）。未运行任何用例（第 1 次运行约定）。

## 4. 疑问 / 待第 2 次运行确认

1. **NextAt「正好到点」**：接口未说明 `now` 恰为执行分钟时返回当天还是次日。用例取 03:00:30
   （当日 03:00 已过）规避歧义，断言顺延到次日。
2. **Logger 参数**：`backup.New` 的第 4 个参数 `Logger` 未给出定义，用例统一传 `nil`（`newService` 一处集中）。
   若实现要求非 nil，需在第 2 次运行调整并在报告归属「方案不清」。
3. **`fs/dirs` 的 `path`/`parent` 表示**：根目录允许 `""`/`"/"`/`"."`，一级子目录的 parent 同样放宽；
   若实现采用其他约定（如绝对路径），需与接口补充说明后统一。
4. **PUT `dir` 指向不存在的目录**：接口未规定自动创建还是拒绝，用例只断言不得 5xx。
5. **恢复 503 的可观测性**：黑盒无法精确插桩，只能并发探测；探测不到时 Skip，不计为缺陷。
6. **auto 备份的构造**：HTTP 接口只能产生 manual，S2d-T05 的「auto 删除 409」用直接向 `backups` 表插入
   `kind=auto` 记录（表结构取自 PROJECT.md 第 4 节）实现。
