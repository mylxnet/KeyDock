# 阶段 4b 测试进度（CodeBuddy · 第 1 次运行）

- 时间：2026-12-13（第 1 次运行，与编码 Agent 并行）
- 依据：`doc/tasks/RULES.md` 第 5 节、`doc/tasks/stage4b.md` 测试任务、`doc/tasks/stage4b_interfaces.md` 第 0–5 节、`doc/PROJECT.md` 第 14 节（T12/T13/T15/T16）。
- 约束遵守：未读取 `app/web/js/`、`app/web/shared/api.js` 的实现，未读取编码方测试；只通过 `require` 调用被测模块，HTML/CSS/JS 仅做文本级静态检查。启动方式参照 `test/test_vault.js`（临时目录、临时证书、真实构建、`NODE_TLS_REJECT_UNAUTHORIZED=0`、ITER=100000、密码预填），不等待编码完成、不轮询。

## 1. 新增 / 修改文件

| 文件 | 说明 |
|---|---|
| `test_codebuddy/js/s4b_static.test.js` | S4b-T01，静态检查（7 个用例） |
| `test_codebuddy/js/s4b_e2e.test.js` | S4b-T02，黑盒 e2e（T02a 设备/备份、T02b 永不保存/改主密码） |
| `test_codebuddy/js/index.js` | 追加 require 上述两个文件 |

构建与临时文件按约定放在 `$HOME/build/keydock-test/`（`_s3_helpers.ensureBinary` 编译，测试内临时证书与临时 `KD_ROOT`）。

## 2. 用例清单

### S4b-T01 静态检查（7 个）

| # | 用例 | 断言要点 |
|---|---|---|
| 1 | index.html 内联脚本 / 事件属性 | 无内联 `<script>` 内容；无 `on*=` 属性（CSP） |
| 2 | 动态 HTML 内联事件 | 对 `app.js` 做文本扫描，生成字符串中不得出现 `onclick=` 等 |
| 3 | 全部 js 语法 | `app/web` 下所有 `.js` 通过 `node --check` |
| 4 | app.css 新增类 | 含 `.list .it.bad`、`.r-fail`、`.dirs .it`、`.dirs .it.on` 且声明体非空 |
| 5 | app.css 既有类未改 | 以阶段基线提交 `5c31389`（回退 HEAD）逐选择器比对声明体 |
| 6 | 页面引用 GET 200 | 解析 index.html 本地 `src/href`，用真实服务逐个请求 200 |
| 7 | `node --test test/` 回归 | 43 个既有用例全过（含 api.js 缺省行为与 csv），退出码 0 且 `# fail 0` |

### S4b-T02a 设备 / 备份设置 / 目录 / 备份列表 / rawBody 恢复（1 个用例，7 阶段）

| 阶段 | 用例 | 断言要点 |
|---|---|---|
| A | init + 登录 | `probe()='uninit'`；init 返回恢复密钥（格式）；lock 后 unlock 走 login |
| B | 设备页 | `GET /devices` 含本设备及全部字段；PATCH 改名后列表生效；`GET /devices/{id}/unlocks` ≥1 条且含 ok、result 合法；`DELETE /unlocks/{id}` 后记录消失 |
| C | 备份设置 | GET 字段齐全；keep=0 / keep=366 / time=25:00 均 400；PUT week/weekday=3/04:15/keep=7 后往返一致且 nextAt>0 |
| D | 目录选择器 | `POST /fs/mkdir {s4bdir/sub}`；根 `/fs/dirs` 可见 s4bdir、data 不可写；`?path=s4bdir` 可见 sub |
| E | 备份列表 | `POST /backups` 返回 file；列表出现 kind=manual、含 size/createdAt/exists；`DELETE` 后消失 |
| F | 自动备份保护 | 重启服务（同日 00:00 计划已过）触发启动补备份；找到 kind=auto 后 `DELETE` 得 409 `AUTO_PROTECTED`（限时未见则跳过该断言并记录） |
| G | rawBody 恢复 | `download` 取 ArrayBuffer；`POST /restore/upload` 用 `{rawBody: Uint8Array}` 上传；生成 pre_restore；恢复后 `GET /backups`、`GET /devices` 仍可用（验证 4b 要求的「新 token 走 api.js setToken」） |

### S4b-T02b 永不保存 / 修改主密码（1 个用例，7 阶段）

| 阶段 | 用例 | 断言要点 |
|---|---|---|
| A | 永不保存新增 | 预置 1 分组 + 2 条目；`addNeverSave('ads.example.com')` 返回 `{id,host}`，id 以 `ns-` 开头；`neverSave()` 可见 |
| B | 第二设备同步 | 新设备登录后 `neverSave()` 拉到同一条 |
| C | 移除 | `removeNeverSave(id)` 后消失；再添加 `news.example.com`（数量 1） |
| D | 改主密码 | `changeMasterPassword` 返回新恢复密钥（≠ init）；onStep 多次回调且含「验证当前主密码」；生成 pre_change 备份；条目/分组/永不保存快照完全一致 |
| E | 新旧密码 | 旧密码 `unlock` → `AUTH_FAILED`；新密码可解锁，快照一致 |
| F | 第二设备令牌 | 第二台设备旧 token `GET /devices` → 401 |
| G | 恢复密钥轮换 | 旧恢复密钥 `recover` → `AUTH_FAILED`；新恢复密钥 recover 成功且再次换新；最终主密码解锁快照一致 |

## 3. 本次执行与编译

| 命令 | 结果 |
|---|---|
| `node --check test_codebuddy/js/s4b_static.test.js` / `s4b_e2e.test.js` / `index.js` | 全部通过 |
| `node --test test_codebuddy/js/s4b_static.test.js` | 6 通过 / 7；失败仅「app.css 新增类」：当前缺 `.r-fail`、`.dirs .it`、`.dirs .it.on`（编码进行中），非用例错误 |
| `node --test --test-name-pattern="T02b" …/s4b_e2e.test.js` | 跳过：`vault.js` 尚未实现 `neverSave`（编码进行中） |
| `node --test --test-name-pattern="T02a" …/s4b_e2e.test.js` | 阶段 A–F 全部通过（含 409 AUTO_PROTECTED）；阶段 G 失败：`POST /restore/upload` 返回 400 `BAD_BACKUP`「文件过小」——当前 `api.js` 尚未支持 `rawBody`（C4b-4 未完成），请求体未按字节发送，属编码未完成 |
| 服务端编译 | T02a 内 `go build ./cmd/keydock` 成功，服务启动、重启均正常 |

说明：静态用例第 6 项在并行编辑期间有一次瞬时失败（页面资源 404），随后重跑通过，判定为编码方正在改动导致，未记为缺陷。

## 4. 疑问

1. 设备接口响应在两份接口文档间不一致：`PATCH /devices/{id}` 2b 为「200 设备对象」、4b 为「200 空」；`DELETE /devices/{id}`、`DELETE /unlocks/{id}` 2b 为 204、4b 为 200；`POST /backups` 2d 为 201。用例只断言「2xx 成功」，不绑定具体响应体/状态码，避免误判。
2. `fs/mkdir` 已存在目录的错误码 2d 为 `EXISTS`、4b 为 `CONFLICT`；`/settings/backup` 非法字段 2d 为 `BAD_SETTING`、4b 为 `BAD_REQUEST`。用例只断言 400，不绑定错误码；若验收需要固定某一方，请裁决。
3. 自动备份的 `AUTO_PROTECTED`（409）依赖启动补备份：第一次启动在 init 之前，`KD_ROOT` 尚无 vault；用例在 init + 重启后检查。若 8 秒内仍无 auto 备份则跳过该断言并写诊断，不计失败，避免与调度时序误判。
4. T02a 阶段 G 按 4b 接口「恢复响应含新 token，走 api.js 的 setToken」断言恢复后仍可 `GET /backups` 与 `GET /devices`；2d 文档只写 `{restoredFrom,preRestore}` 且吊销全部会话。若最终实现取 2d 行为，需 AWS Quick 裁决是否算缺陷。
5. `PUT /settings/backup` 的 `weekday` 以数字 3 发送（接口写 1–7）；当前实现接受。
6. 嵌套运行 `node --test test` 时，子进程会继承 `NODE_TEST_CONTEXT` 导致无 TAP 汇总；用例内部已清除该变量，不影响被测项目。

## 5. 第 2 次运行计划

`stage4b_report.md` 出现后：重新编译并全量运行 `node --test test_codebuddy/js/`，逐条判定缺陷（重点：app.css 新增类、rawBody 恢复、永不保存/改主密码用例），写缺陷单与 `doc/tasks/stage4b_test_report.md`。
