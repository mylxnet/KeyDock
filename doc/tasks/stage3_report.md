# 阶段 3 编码报告

> 基线：`8f08c4c`。范围：管理后台前端（初始化、解锁、账号、分组、编辑、历史、已删除）与 C3-0/C3-1 服务端小修复。
> 本报告按 `doc/tasks/RULES.md` 第 6 节格式编写。报告写完即视为阶段结束，之后未再修改任何文件。

## 1. 做了什么（按任务编号）

| 编号 | 完成内容 |
|---|---|
| C3-0 | `backup.Service` 增加启动首次 Tick 标记；首次 Tick 时若最近计划点早于启动时刻且 `backup.last_at` 早于该计划点，补做一次 `Run(auto)+Prune`，只补最近一次。新增 3 个注入时钟单测：跨 1 个计划点补 1 次、跨 3 个计划点只补 1 次、已备份过不补。 |
| C3-1 | 新增 `app/web/test-assist.js` 并 `go:embed`；新增 `GET /test-assist.js`：`KD_TEST_PAGES=1` 时返回脚本内容，否则 200 + `application/javascript` + 长度 0。新增开关两态 Go 单测。 |
| C3-2 | 新增 `shared/api.js`（UMD）：`KDApi.create` / `client.call`、设备头、JSON 头、Bearer、204、raw、错误映射、NETWORK/超时、401 回调、24 小时内静默续签且并发只触发一次。逻辑路径自动挂到 `/api/v1`。新增 `test/api.test.js` 假 fetch 单测 9 项。 |
| C3-3 | 新增 `js/vault.js`（UMD，零 DOM 依赖）：状态机、probe、init/unlock/recover/lock、sync 循环、items/deleted/groups/filter/counts、saveItem/deleteItem/undeleteItem、saveGroup/deleteGroup、history/restoreHistory、KDConflict。新增 `test/test_vault.js`：脚本自建临时目录/证书、构建并启动真实 HTTPS 服务、`iter=100000`，覆盖要求的全部流程。 |
| C3-4 | `app.css` 从 prototype 移植管理后台部分，去掉 demo 切换条与油猴演示样式；四页 980px 居中、导航居中、跟随系统深浅色。 |
| C3-5 | 初始化、解锁、忘记主密码、恢复密钥展示；主密码最少 12 位、强度条、错误提示、LOCKED 按 `ceil(retryAfter/60)` 分钟提示并禁用按钮到时间结束。 |
| C3-6 | 账号页：分组栏（全部/各分组/未分组/新建/改名/删除）、搜索、计数、表格（网站、用户名、分组、修改时间、编辑、删除）、新增账号。 |
| C3-7 | 编辑弹窗两个页签、密码显示/隐藏、网址校验、历史版本查看与恢复；冲突时提示并刷新。 |
| C3-8 | 设置页只实现「已删除」列表、找回与 90 天说明；备份、永不保存、修改主密码显示占位；导入/设备页显示标题与占位。 |
| C3-9 | 顶栏同步状态（刚刚/N 分钟前、红点无法连接）、锁定按钮；页脚左侧 `location.host`，右侧 `v<status.version> by Mr lin`。 |
| C3-10 | 清缓存 build/vet/`-race`/gofmt、Node 语法与单测、真实服务 vault 测试、3 个现有 shell 回归、Docker 镜像；另用 Playwright 跑通浏览器全流程。 |
| C3-11 | 本报告。 |

## 2. 文件清单

新增：
- `app/internal/api/test_assist_test.go`
- `app/web/shared/api.js`
- `app/web/js/vault.js`
- `app/web/js/ui.js`
- `app/web/js/app.js`
- `app/web/test-assist.js`
- `test/api.test.js`
- `test/test_vault.js`
- `doc/tasks/stage3_progress.md`
- `doc/tasks/stage3_report.md`

修改：
- `app/internal/api/api.go`：`/test-assist.js` 路由与处理；`/shared/` 白名单增加 `api.js`
- `app/internal/api/api_v1.go`：`GET /recover/prelogin` 增加 `wrappedVKRk`（见「疑问」）
- `app/internal/backup/backup.go`：启动首次 Tick 标记
- `app/internal/backup/scheduler.go`：启动补做错过的自动备份
- `app/internal/backup/scheduler_test.go`：新增 3 个子测试与辅助函数
- `app/web/web.go`：embed 增加 `test-assist.js`、`js`
- `app/web/app.css`：管理后台样式重写
- `app/web/index.html`：后台骨架与脚本引用（顺序符合接口第 1 节）
- `test/index.js`：汇总入口加入 `api.test.js`

未改动但出现在 `git status` 的文件（由启动脚本/测试 Agent 写入，不属于本报告范围）：`doc/tasks/STATUS.md`、`doc/tasks/stage3.md`、`doc/tasks/stage3_interfaces.md`、`doc/tasks/stage3_test_progress.md`、`test_codebuddy/`。

## 3. 命令与真实输出摘要

### 3.1 Go：清缓存、build、vet、gofmt、race

```
== gofmt ==
（无输出，表示无未格式化文件）
== clean cache ==
== build ==
== vet ==
== race test ==
?   keydock/cmd/keydock  [no test files]
ok  keydock/internal/api        29.620s
ok  keydock/internal/auth        8.799s
ok  keydock/internal/backup     25.105s
ok  keydock/internal/config      1.021s
ok  keydock/internal/logx        1.035s
ok  keydock/internal/store      75.384s
ok  keydock/internal/sync        1.023s
ok  keydock/internal/tlsreload   1.307s
ok  keydock/internal/userscript  1.021s
?   keydock/web  [no test files]
```

分模块编译记录见 `doc/tasks/stage3_progress.md`。C3-0 单测单独运行：

```
ok  keydock/internal/backup  14.793s
```

### 3.2 Node 语法与单测

```
node --check OK
# tests 32
# suites 0
# pass 32
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

`node test/test_vault.js` 末尾：

```
==> 删除、已删除列表、找回
==> 两个 vault 实例模拟两设备冲突
==> 恢复密钥重设主密码
==> 旧主密码失效，新主密码可用
==> 旧恢复密钥失效，新恢复密钥可用
==> 全部通过：init/lock/unlock/saveItem/groups/delete/undelete/history/restore/冲突/recover
```

### 3.3 Shell 回归

```
=== test/test_api.sh ===
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all

=== test/test_sync.sh ===
==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据

=== test/test_backup.sh ===
==> 全部通过：手动备份 → 恢复回滚数据 → 旧令牌 401 → 上传坏文件 → 目录越界 → bk2 备份 → auto 保护 → 证书热加载
```

仓库现有 `test_*.sh` 为 3 个；另有 `test/test_vault.js`，本次共回归 4 个测试脚本。

### 3.4 静态资源与测试辅助

真实服务下逐个 GET：

```
/                      200 text/html; charset=utf-8 1906
/app.css               200 text/css; charset=utf-8 11332
/icon.svg              200 image/svg+xml 392
/shared/crypto.js      200 application/javascript; charset=utf-8 14468
/shared/psl.js         200 application/javascript; charset=utf-8 9077
/shared/api.js         200 application/javascript; charset=utf-8 7106
/js/vault.js           200 text/javascript; charset=utf-8 21637
/js/ui.js              200 text/javascript; charset=utf-8 3924
/js/app.js             200 text/javascript; charset=utf-8 35180
/test-assist.js        200 application/javascript; charset=utf-8 497
```

`KD_TEST_PAGES` 未设置时：

```
HTTP/2 200
content-type: application/javascript; charset=utf-8
content-length: 0
0
```

### 3.5 浏览器全流程

用 Playwright（Chromium，忽略自签名证书）在 `KD_TEST_PAGES=1` 下执行：

```
BROWSER SMOKE OK
```

覆盖：测试辅助预填初始化 → 恢复密钥展示与确认 → 新增 3 个账号 → 新建分组并分组 → 搜索 → 编辑密码 → 历史版本页签 → 删除 → 设置「已删除」找回 → 锁定 → 「填入错误密码」→ 错误提示 → 正确密码解锁 → 导入/设备占位页。除一次预期的 401 资源错误外无页面脚本错误。

### 3.6 Docker

```
naming to docker.io/library/keydock:dev-stage3
keydock:dev-stage3 14.7MB d5bf58329bfe
```

## 4. 统计

- Go 编译：清缓存后 11/11 个包首次通过（含无测试的 `cmd/keydock`、`web`）。
- Go 测试：9/9 个有测试的包通过（含 `-race -count=1`）。
- Node 单测：32/32 通过。
- KDVault 真实服务端到端：1/1 通过。
- Shell 回归：3/3 通过（另有 `test_vault.js` 也通过）。
- 浏览器冒烟：1/1 通过。
- Docker 镜像：构建成功，14.7 MB。

## 5. 问题

1. **恢复流程缺少解包 VK 的密文**：`stage2b_interfaces.md` 的 `GET /recover/prelogin` 只返回 `rkSalt`、`kdfIter`，客户端无法用恢复密钥解出 VK，`KDVault.recover` 无法实现。处理：在响应中增加当前 `wrappedVKRk`（只增加字段，不改请求签名），`KDVault.recover` 用旧恢复密钥解包 VK 后再提交新密码/新恢复密钥。真实服务测试已覆盖。
2. **错误恢复密钥的报错位置**：恢复密钥错误时，客户端在解包 VK 阶段即可判定，不会请求 `/recover`。为了给出与接口一致的错误码，`KDVault.recover` 将解包失败映射为 `KDError code='AUTH_FAILED'`。
3. **测试辅助密码映射**：按 demo 的测试辅助逻辑，初始化页预填 `KD_TEST.password`（`KeyDock-Test-2026`），恢复页预填 `KD_TEST.newPassword`（`KeyDock-New-2026`），解锁页预填 `password` 并提供「填入错误密码」。首次实现时初始化误用 `newPassword`，已在浏览器冒烟中发现并修正。
4. **KDApi 路径前缀**：`KDVault` 按接口写作 `GET /status`、`POST /init` 等逻辑路径，因此 `KDApi` 统一在 `baseURL` 后补 `/api/v1`；若传入的路径已以 `/api/v1` 开头则不重复拼接。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. `GET /recover/prelogin` 增加 `wrappedVKRk` 属于服务端响应字段变更（向后兼容）。这是实现 `vault.recover` 的必要条件，请 AWS Quick 确认是否接受；如需改为其他接口形式，请告知。
2. C3-10 写「四个 `test_*.sh` 回归」，但仓库当前只有 `test/test_api.sh`、`test/test_sync.sh`、`test/test_backup.sh` 三个。本次回归了这 3 个并额外运行 `test/test_vault.js`（共 4 个脚本）。是否需要再补一个 `test_*.sh`？
3. 启动补做策略：实现为「`backup.last_at > 0` 且早于最近计划点」才补做；`last_at=0`（从未备份过）按首次使用处理，不补做，以保持阶段 2d 既有「未到计划点不备份」的测试语义。是否符合预期？
4. `KDVault` 的 `items/deleted/groups/filter/counts` 在 locked 状态按接口「所有方法在 locked 状态调用抛 `KDError code='LOCKED'`」处理为抛错；页面只在 unlocked 时调用。请确认读方法也需要抛错。
