# 阶段 3 测试进度（第 1 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）。本轮只写用例并做编译，不等实现、不轮询；
> 依据仅 `doc/tasks/stage3_interfaces.md`、`doc/tasks/stage3.md`（测试任务表）、`doc/PROJECT.md` 第 2、14 节，
> 以及被引用的 `stage2d_interfaces.md` 第 7 节；未查看 `app/web/js/`、`app/web/shared/api.js` 的实现与编码 Agent 的测试。

## 1. 文件清单

| 文件 | 性质 | 内容 |
|---|---|---|
| `test_codebuddy/go/backuppkg/catchup_test.go` | 新增 | S3-T01 补备份（6 个用例） |
| `test_codebuddy/go/stage3_testassist_test.go` | 新增 | S3-T02 `/test-assist.js` 开关（2 个用例） |
| `test_codebuddy/js/_s3_helpers.js` | 新增 | Node 侧辅助：加载 KDApi/KDVault、编译并启动真实服务（临时证书/临时 KD_ROOT）、client/vault 装配、断言工具 |
| `test_codebuddy/js/s3_api.test.js` | 新增 | S3-T03 KDApi 假 fetch（9 个用例） |
| `test_codebuddy/js/s3_vault.test.js` | 新增 | S3-T04 KDVault 对真实服务（4 个用例，覆盖任务表全部场景） |
| `test_codebuddy/js/s3_static.test.js` | 新增 | S3-T05 静态检查（4 个用例） |
| `test_codebuddy/js/index.js` | 修改 | 汇总入口增加 3 个阶段 3 测试文件 |

所有构建产物、临时证书、临时库均落在 `$HOME/build/keydock-test/`（`KD_TEST_TMP`/`KD_TEST_BUILD` 可覆盖），未写入项目目录。

## 2. 用例清单

### S3-T01 停机补备份（Go，注入时钟，`backuppkg/catchup_test.go`）

依据 `stage2d_interfaces.md` 第 7 节：启动后首次 Tick，最近计划时刻 `dueAt` 早于启动时刻且 `backup.last_at < dueAt` → 立即 `Run(auto)+Prune`，只补最近一次。

| 用例 | 场景 | 断言 |
|---|---|---|
| `TestS3T01CatchUpOneMissed` | 6-09 03:00 后停机，6-10 10:00 启动 | auto 记录 1、文件 1、`last_at` 更新；同进程再 Tick 不重复 |
| `TestS3T01CatchUpOnlyLatest` | 6-07 后停机，跨过 6-08/09/10 三个计划点 | 只补 1 份（记录 1、文件 1） |
| `TestS3T01StartupBeforeTodaysDue` | 6-08 03:00 后停机，6-10 02:00 启动（当天 03:00 未到、6-09 已错过） | 补 1 份 |
| `TestS3T01NoCatchUpWhenBackedUp` | 当天 03:00:05 已备份 | 不补（记录 0、文件 0） |
| `TestS3T01CatchUpRespectsKeep` | 已有 2 份 auto、keep=1 | 补做后 Prune → 只剩 1 份记录与文件 |
| `TestS3T01FreqOffNoCatchUp` | `freq=off` | 不产生任何备份记录 |

### S3-T02 `/test-assist.js`（Go，真实二进制 + 自签 HTTPS）

| 用例 | 断言 |
|---|---|
| `TestS3T02TestAssistEnabled` | `KD_TEST_PAGES=1`：200、`Content-Type: application/javascript`（可带 charset）、长度 >0；内容含 `window.KD_TEST`、`KeyDock-Test-2026`、`KeyDock-New-2026`、`wrong-pass-0000` |
| `TestS3T02TestAssistDisabled` | 未设置 `KD_TEST_PAGES`：200（路由存在）、javascript 类型、body 长度 0、`Content-Length` 为 0 或空 |

### S3-T03 KDApi（Node，假 fetch，`s3_api.test.js`）

| 用例 | 断言 |
|---|---|
| 请求头 | `X-KD-Device`、`Content-Type: application/json`、`Authorization: Bearer <token>`；URL 含 `/api/v1` 且以 `/status` 结尾；返回解析后的 JSON |
| auth=false / 无令牌 | 均不带 `Authorization` |
| 204 | 返回 `null` |
| raw=true | 返回 `ArrayBuffer`，字节一致 |
| 错误映射 | 401 `AUTH_FAILED` → `name=KDApiError, status, code, message`；429 `LOCKED` → `retryAfter=42` |
| 网络失败 | `status=0, code=NETWORK` |
| 超时 | 30ms 超时 → `status=0, code=NETWORK`（假 fetch 监听 abort signal） |
| onUnauthorized | 已登录收到 401 回调一次 |
| 静默续签 | 同一时刻至多 1 次；若发生：POST `/token/refresh`、`setToken(新令牌)`、后续请求使用新令牌 |

### S3-T04 KDVault（Node，真实临时服务，`s3_vault.test.js`）

`iter=100000`、`now` 注入、`NODE_TLS_REJECT_UNAUTHORIZED=0`，每用例独立临时服务。

| 用例 | 覆盖点 |
|---|---|
| 状态流转与错误密码 | 初始 `unknown` → `probe()` `uninit` → `init` 返回合规 RK、`unlocked`、items 空；`lock()` 后 `locked` 且 `sync/saveItem/history` 抛 `LOCKED`；错误主密码 `KDApiError AUTH_FAILED`，状态保持 locked；`probe()` 返回 `locked`；正确密码解锁 |
| 条目/分组/历史/删除 | 分组名去空白、重名 `DUP_GROUP_NAME`、空/全空白/21 字 `BAD_GROUP_NAME`；新建 id 22 位 base64url、rev=1、updatedAt=注入时钟；空标题取主机名；`BAD_URL` 五种非法网址；`filter` 的 q 大小写不敏感匹配 title/url/username、`all/none/<gid>`、updatedAt 降序；`counts` 三项；编辑 rev+1、`history` 含旧密码与 historyId、`restoreHistory` 恢复明文且 rev 递增；`deleteGroup` 后组内条目 groupId 置空；`deleteItem` 进 `deleted()`（deletedAt>0）、`undeleteItem` 往返 |
| 两实例冲突 | A 创建 → B 解锁同步看到 → A 用较新时钟编辑 → B 用较旧时钟覆盖 → 抛 `KDConflict`；B 缓存变为服务端版本（title/password/rev） |
| recover | 返回新 RK（格式合规、与原 RK 不同）且 `unlocked`；旧主密码 `AUTH_FAILED`、新密码可解锁；另一实例用旧 RK `AUTH_FAILED`，用新 RK 可恢复 |

### S3-T05 静态检查（Node，`s3_static.test.js`）

| 用例 | 断言 |
|---|---|
| 无内联脚本/事件 | 所有 `<script>` 要么有 src 且 body 空白；全文无 `on<event>=` 属性 |
| 脚本顺序 | `shared/crypto.js → shared/psl.js → shared/api.js → js/vault.js → test-assist.js → js/ui.js → js/app.js` |
| 语法 | `app/web/**/*.js` 逐个 `node --check` 通过 |
| 引用可访问 | index.html 中所有本地 `src`/`href`（忽略外部/锚点/data URI）经真实服务 GET 均 200 |

## 3. 编译、静态检查与冒烟结果（真实输出）

```
$ gofmt -l .            # test_codebuddy/go
（无输出）

$ go test -run '^$' -count=1 .
ok  	keydock/test	0.005s [no tests to run]

$ go test -run '^$' -count=1 ./backuppkg
ok  	keydock/test/backuppkg	0.004s [no tests to run]
```

```
$ node --check test_codebuddy/js/_s3_helpers.js
$ node --check test_codebuddy/js/s3_api.test.js
$ node --check test_codebuddy/js/s3_vault.test.js
$ node --check test_codebuddy/js/s3_static.test.js
$ node --check test_codebuddy/js/index.js
（全部无输出，退出码 0）
```

写作期间 `app/web/shared/api.js`、`app/web/js/vault.js`、`index.html`、`js/ui.js`、`js/app.js`、
`/test-assist.js` 路由与 C3-0 补备份先后就绪，因此 25 个阶段 3 用例全部做了冒烟执行：

```
$ go test -run 'TestS3T01' -count=1 ./backuppkg
ok  	keydock/test/backuppkg	2.939s     # 6/6 通过

$ go test -run 'TestS3T02' -count=1 .
ok  	keydock/test	2.195s            # 2/2 通过

$ node --test test_codebuddy/js/s3_api.test.js
# pass 9  # fail 0                    # 续签调用次数 = 0（见疑问 1）

$ node --test test_codebuddy/js/s3_vault.test.js
# pass 4  # fail 0

$ node --test test_codebuddy/js/s3_static.test.js
# pass 4  # fail 0

$ node --test test_codebuddy/js/       # 汇总入口（含阶段 1 用例）
# tests 60  # pass 60  # fail 0
```

冒烟过程中修正了**测试自身**的问题（不是缺陷）：
1. `BAD_URL` 曾用 `http://exa mple.com`，接口正则 `^https?://[^\s/]+` 未在尾部锚定，该串按约定实际合法；改为 `http:// example.com`（`//` 后紧跟空格）。
2. 注入时钟未推进时，`deleteGroup`/`deleteItem`/`undeleteItem` 重新加密写入的 `updatedAt` 与服务端当前版本相同，被正确判为 superseded 而抛 KDConflict；已在每次写操作前推进时钟。
3. `node --test test_codebuddy/js/` 并行运行多个文件时，各进程曾把二进制编译到同一路径导致偶发「服务未就绪」；已改为按 `process.pid` 生成独立二进制并在退出时删除，复跑 60/60 通过。

## 4. 疑问（待第 2 次运行确认与归属）

1. **KDApi 如何得知「令牌剩余有效期 < 24 小时」**：`create` 只注入 `getToken/setToken`，令牌本身（stage2b）是无过期信息的随机串，接口未说明到期时间的来源。
   冒烟中续签调用次数为 0；用例对续签采用兼容断言：只验证「同一时刻至多一次」及「若续签则用 POST、写回新令牌、后续请求使用新令牌」，并在结果里打印次数。
2. **`call(method, path)` 的路径拼接**：用例只断言 URL 含 `/api/v1` 且以调用方给的 path 结尾，未绑定 `baseURL` 与 `path` 之间是否补斜杠。
3. **KDVault 注入的 `api` 是否就是 KDApi 客户端**：接口只写 `KDVault.create({api, ...})`；login/recover 后需要更新令牌，若实现依赖 `api` 上的额外方法，用例统一传 `KDApi.create` 返回的客户端。
4. **`restoreHistory` 返回值**：接口未规定返回值，用例只调用后重新读 `items()` 校验明文与 rev。
5. **`deleteGroup` 后 groupId 的表示**：接口写「置空」，用例接受 `null` 与 `''`。
6. **`test-assist.js` 的 Content-Type**：用例接受 `application/javascript` 与带 `; charset=utf-8` 两种写法。

## 5. 说明

- 未修改 `app/`、`doc/`（本文件除外）、`prototype/` 下任何文件；未执行 git 命令。
- 测试用临时证书、临时数据库、编译产物全部位于 `$HOME/build/keydock-test/`。
- 冒烟结果仅说明当前实现可满足已写用例，第 2 次运行将重新编译、全量执行 `node --test test_codebuddy/js/`、Go 两个包，并输出缺陷单与 `stage3_test_report.md`。
