# 阶段 4b 编码报告（管理后台设备页与设置页）

> 编码 Agent：TRAE（DeepSeek-V4.1-Flash） · 日期：2026-12-13 · 基线提交：`5c31389`

## 1. 做了什么（按任务编号）

- **C4b-1 `app/web/app.css` 补样式**：仅新增 `.list .it.bad`、`.r-fail`、`.dirs .it`、`.dirs .it.on` 四个类，未改动任何既有类定义。
- **C4b-2 `vault.js` 永不保存**：sync 应用服务端 `neverSave`（含 `deleted` 语义）；新增 `neverSave()`、`addNeverSave(host)`、`removeNeverSave(id)`；固定 AAD `keydock-never-save`；id 按 `ns-` + base64url(host 去 `www.`) 生成并补齐/截断到 8–64 位；缓存只驻内存，`lock()` 即丢弃；解密失败 `console.warn` 后跳过单条。
- **C4b-3 `vault.js` 修改主密码**：`changeMasterPassword(oldPw, newPw, onStep)` 完成 prelogin → `rekey/begin` → 旧 VK 解密 items/history/groups/neverSave → 生成新 salt/VK/authKey/恢复密钥 → 新 VK 全量重加密 → `rekey/commit`；`onStep` 依次上报验证、备份文件名、生成密钥、逐条重加密、提交、其他设备令牌失效；成功返回新恢复密钥（旧恢复密钥作废，按用户 2026-12-13 裁决）；本地缓存按新 VK 重建且保留 cursor。
- **C4b-4 `shared/api.js` 新增 `rawBody`**：`options.rawBody` 为 ArrayBuffer/TypedArray 时直接作为请求体，`Content-Type: application/octet-stream`，与 JSON body 互斥且 rawBody 优先；缺省行为逐字节保持原样。这是 api.js 唯一改动。
- **C4b-5 设备页 UI**：`renderDevicesPage` 替换占位页，`render()`/`syncNow()` 补 `devices` 分支；列表展示名称、首次/最近时间、IP、保持登录/已退出徽标、失败次数红字与 `bad` 行；解锁记录弹窗（成功/失败/离线、逐条删除并局部刷新）、改名（maxlength=30、空值行内提示）、删除设备（当前设备走既有登出）、退出所有设备；全部 `addEventListener`。
- **C4b-6 设置页补全**：保留既有「已删除」节；实现备份设置（GET/PUT、freq 联动、`nextAt`、`lastError` 红字）、目录选择器（`/fs/dirs` + `/fs/mkdir`、返回上级、进入子目录、新建、data 禁止）、备份列表（立即备份/导出/恢复/删除、auto 无删除按钮且占位对齐）、从文件恢复（隐藏 `.db` 输入、rawBody 上传、前端 20 MB 上限及对应提示）、永不保存列表与移除、修改主密码（强度条、进度日志、新恢复密钥页）、关于（真实油猴脚本链接、数据目录、版本）。
- **C4b-7 整体校验**：清 Go 缓存后 build/vet/gofmt、`go test -race -count=1`、全部 js `node --check`、`node --test test/`、`node test/test_vault.js`、三个 `test_*.sh` 回归、`keydock:dev-stage4b` 镜像构建均通过。
- **C4b-8 文档**：`stage4b_progress.md` 逐模块记录；本报告最后写入。

> **用户裁决后续修订（2026-12-13）**：从文件恢复的前端大小上限已改为 20 MB，超限提示同步为「备份文件超过 20 MB」。本裁决覆盖本阶段文档原有的 100 MB 说明。

## 2. 文件清单

新增：

- `doc/tasks/stage4b_progress.md`
- `doc/tasks/stage4b_report.md`（本文件）

修改：

- `app/web/app.css`（+4 行）
- `app/web/js/app.js`（设备页 + 设置页）
- `app/web/js/vault.js`（永不保存 + 修改主密码）
- `app/web/shared/api.js`（rawBody）
- `test_codebuddy/js/s4b_static.test.js`（增加 20 MB 恢复上限回归检查）

未修改：`index.html`、`shared/crypto.js`、`shared/psl.js`、`shared/csv.js`、`js/ui.js`、服务端全部代码。

## 3. 命令与真实输出摘要

### 3.1 Go（`app/` 下，`GOPATH=$HOME/build/keydock/gopath`、`GOCACHE=$HOME/build/keydock/gocache`）

```text
$ go clean -cache
CACHE_CLEARED
$ go build ./...
BUILD_OK
$ go vet ./...
VET_OK
$ test -z "$(gofmt -l .)"
GOFMT_OK
```

```text
$ go test -race -count=1 ./...
?   	keydock/cmd/keydock	[no test files]
ok  	keydock/internal/api	28.166s
ok  	keydock/internal/auth	8.437s
ok  	keydock/internal/backup	24.697s
ok  	keydock/internal/config	1.023s
ok  	keydock/internal/logx	1.033s
ok  	keydock/internal/store	75.424s
ok  	keydock/internal/sync	1.022s
ok  	keydock/internal/tlsreload	1.055s
ok  	keydock/internal/userscript	1.025s
?   	keydock/web	[no test files]
GO_TEST_CLEAN_OK
```

### 3.2 前端静态与单元测试

```text
$ 全部 js node --check（git 内 *.js + shared/csv.js）
JS_CHECK_OK
```

```text
$ node --test test/
# tests 43
# pass 43
# fail 0
```

```text
$ node test/test_vault.js
==> 全部通过：init/lock/unlock/saveItem/groups/delete/undelete/history/restore/冲突/recover
```

编码方临时 e2e 自检（脚本在 `$HOME/build/keydock/tmp/verify4b_vault.js`，不进入项目目录）：

```text
==> 永不保存：新增、幂等、第二设备可见、移除
==> 修改主密码：进度、数据完整、新恢复密钥
==> 旧主密码失效、新主密码可用、第二设备旧 token 401
==> 新恢复密钥可用、旧恢复密钥作废
==> 自检全部通过
```

### 3.3 接口回归脚本

```text
$ bash test/test_api.sh
==> 全部通过：init → prelogin → login → devices → LOCKED → refresh → recover → 旧令牌 401 → revoke-all

$ bash test/test_sync.sh
==> 全部通过：A/B 登录 → 推送解密 → 离线冲突 → 历史裁剪 → rekey → 旧令牌 401 → 新主密码解全部数据

$ bash test/test_backup.sh
==> 全部通过：手动备份 → 恢复回滚数据 → 旧令牌 401 → 上传坏文件 → 目录越界 → bk2 备份 → auto 保护 → 证书热加载
ALL_SHELL_OK
```

### 3.4 镜像

```text
$ docker build --build-arg GOPROXY='https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct' -t keydock:dev-stage4b .
#16 naming to docker.io/library/keydock:dev-stage4b
sha256:e67251cb0a2973e9cc047975b1e815c01f84f0344edd53816b0821b5add2ee8b 14762300
```

### 3.5 静态约束自检

```text
index.html 无内联脚本内容与事件
无内联事件
app/web/js/app.js、app/web/index.html 中 style= 数量：0 / 0
无 DOM on* 赋值
git diff --check：ALL_DIFF_CHECK_OK
```

### 3.6 用户裁决后的前端恢复上限验证

```text
$ node --test test_codebuddy/js/
# tests 104
# pass 104
# fail 0
# skipped 0
# duration_ms 86791.247912
```

```text
$ git diff --check && node --check app/web/js/app.js && node --check test_codebuddy/js/s4b_static.test.js
DIFF_AND_JS_CHECK_OK
```

## 4. 统计

- 首次编译通过模块数 / 总数：JS 模块 **5 / 5**（api、永不保存、修改主密码、设备页、设置页）首次 `node --check` 全部通过；CSS 模块 **1 / 1** 静态核对通过。
- Go：build、vet、gofmt 通过；`go test -race -count=1` 全部包通过。
- 前端测试：`node --test test/` **43 / 43** 通过；`test/test_vault.js` 通过；编码方 4b 临时 e2e **全部通过**。
- 用户裁决后全量重跑 `node --test test_codebuddy/js/`：**104 / 104** 通过，新增静态用例检查恢复处理函数的严格大于 20 MB 判断与对应提示。
- 接口回归：`test_api.sh`、`test_sync.sh`、`test_backup.sh` **3 / 3** 通过。
- 镜像：`keydock:dev-stage4b` 构建成功，约 14.1 MB（14762300 字节）。

## 5. 问题

1. **现象**：`stage4b_interfaces.md` 第 1 节写恢复接口“响应含新 token，走 api.js 的 setToken”，但阶段 2d 服务端实际返回 `{restoredFrom, preRestore}`，恢复流程会吊销全部会话、不签发新 token。<br>
   **根因**：接口文档与既有服务端实现不一致。<br>
   **处理**：按 `stage4b.md` 优先且以真实服务端为准：恢复成功后 `vault.lock()`、清空令牌并回到解锁页，提示「恢复完成，请重新解锁」；不依赖响应 token。
2. **现象**：`stage4b_interfaces.md` 写目录已存在返回 `CONFLICT`，服务端 `fs/mkdir` 实际返回 `409 EXISTS`。<br>
   **根因**：文档与实现错误码不一致。<br>
   **处理**：前端同时识别 `EXISTS` 与 `CONFLICT`，统一提示「目录已存在」。
3. **现象**：`GET /devices` 不返回每台设备的解锁记录条数，但设备页按钮需要「解锁记录（N）」。<br>
   **根因**：服务端设备列表字段只含 `failCount`。<br>
   **处理**：进入设备页时逐台调用 `GET /devices/{id}/unlocks` 取条数（最多 100 条/台）；失败时该台按 0 显示，不阻断列表。
4. **现象**：`rekey/begin` 校验旧主密码失败返回 401 `AUTH_FAILED`，会被 api.js 的全局 401 处理触发登出，导致“当前主密码错误”无法在表单内展示。<br>
   **根因**：rekey/begin 是带 Bearer 的认证接口，但密码错误复用 401。<br>
   **处理**：修改主密码期间用 `suppressUnauthorized` 临时屏蔽全局登出，捕获后恢复表单并显示「当前主密码错误」；其他请求的 401 行为不变。
5. **用户新裁决（2026-12-13）**：阶段文档原写从文件恢复超过 100 MB 时拒绝；用户明确要求前端上限改为 **20 MB**。已同步更新 `onRestoreFilePicked` 的大小检查和「备份文件超过 20 MB」提示，并添加针对该处理函数的静态回归用例；**未改服务端**。本裁决覆盖 `stage4b.md` C4b-6 与 `stage4b_interfaces.md` 第 5.3 节的 100 MB 说明。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **目录选择器交互**：真实接口是分层目录，为满足验收中的“进出子目录”，实现为单击目录即进入并选中、首行「返回上级」回退；prototype 的 `dirDlg` 是扁平列表点击选中。请确认该交互可接受。
2. **`RATE_LIMITED` 文案**：接口第 2.2 节写“沿用既有 lockedMinutes 文案”，但 `RATE_LIMITED` 不带 `retryAfter`，沿用会显示默认 60 分钟。当前实现使用既有文案「登录尝试过于频繁，请稍后再试」。请确认是否需要改为分钟提示。
