# 阶段 2c 接口约定（编码与测试共同依据）

> 依据：`doc/PROJECT.md` 第 4、5、6.1、6.4 节；`stage2a_interfaces.md`（store）、`stage2b_interfaces.md`（auth、通用 HTTP 规则）。签名变更须经 AWS Quick 确认。
> 时间：Unix 毫秒。所有接口需 `Authorization: Bearer` 与 `X-KD-Device`，沿用 2b 的通用规则（401、400、413、错误体格式）。

## 1. 同步（`keydock/internal/sync` + HTTP）

### 1.1 GET `/api/v1/sync?since=<cursor>`
- `since` 缺省为 0；非整数或负数 → 400 `BAD_REQUEST`。
- 响应 200：
```json
{"cursor":<本次返回的最大 server_at；无变化时等于 since>,
 "serverTime":<Now>,
 "items":[{"id","cipher","rev","updatedAt","serverAt","deleted","deletedAt"}],
 "groups":[{"id","cipher","sort","updatedAt","serverAt","deleted"}],
 "neverSave":[{"id","cipher","serverAt","deleted"}]}
```
- 三类均返回 `server_at > since` 的记录（含已删除），各自按 server_at 升序；单次最多 5000 条（三类合计），超出时 `"more":true`，客户端用新 cursor 继续拉。

### 1.2 POST `/api/v1/sync/push`
请求：`{"items":[…],"groups":[…],"neverSave":[…]}`，每类 ≤ 1000 条，请求体 ≤ 20 MB（本接口单独放宽）。
- item：`{id, cipher, rev, updatedAt, deleted}`；group：`{id, cipher, sort, updatedAt, deleted}`；neverSave：`{id, cipher, deleted}`。
- `id`：8–64 位 `[A-Za-z0-9_-]`；`cipher`：合法密文 JSON（`{"v":1,"iv","ct"}`，iv 解码 12 字节）且 ≤ 64 KB；`deleted=true` 时 cipher 可为空串；`updatedAt` 不得晚于 Now+5min（否则该条 `rejected`，code `CLOCK_SKEW`）。
- 冲突规则（仅 items 保留历史；groups / neverSave 直接按规则覆盖或忽略）：

| 情况 | 结果 | 历史 |
|---|---|---|
| 服务端无此 id | 插入，`accepted` | — |
| `incoming.updatedAt > current.updatedAt` | 覆盖，`accepted` | 旧版本写入历史，reason=`edit`（来稿 rev = current.rev+1）或 `conflict`（其他情况）；删除时 reason=`delete` |
| `incoming.updatedAt <= current.updatedAt` | 不覆盖，`superseded` | 来稿写入历史 reason=`conflict`（删除来稿不写历史） |
| 完全相同（cipher、deleted、updatedAt 均同） | `unchanged` | — |

- 删除：`deleted=true` 设置 `deleted_at=Now`；从删除恢复（来稿 deleted=false 且胜出）清空 `deleted_at`。
- 响应 200：`{"cursor":<本次写入后的最大 server_at>,"results":[{"kind":"item|group|neverSave","id","status":"accepted|superseded|unchanged|rejected","serverAt","current":<superseded 时返回服务端当前版本对象>,"code":<rejected 时>}]}`
- 全部写入在**单个事务**中；任一条导致数据库错误 → 整体回滚，500 `INTERNAL`。校验类问题只让该条 `rejected`，不影响其他条。
- 每条接受的写入都用 `NextServerAt` 生成 server_at。

## 2. 历史版本

| 方法 路径 | 说明 |
|---|---|
| GET `/api/v1/items/{id}/history` | 200 `[{id,cipher,rev,updatedAt,replacedAt,reason}]` replacedAt 降序；条目不存在 404 |
| POST `/api/v1/items/{id}/restore` `{historyId, cipher, rev, updatedAt}` | 客户端已用历史密文重新加密（AAD 对应新 rev），服务端：校验 historyId 属于该条目 → 当前版本写入历史 reason=`restore` → 写入新 cipher → 200 `{serverAt}`；historyId 不属于该条目 404；`rev` 必须等于 current.rev+1，否则 409 `CONFLICT` |

> 历史裁剪到 10 条（2a 已实现）在本阶段所有写入路径上都要生效。

## 3. 修改主密码（rekey）

### 3.1 POST `/api/v1/rekey/begin` `{authKey}`
- 用当前主密码的 authKey 再次校验（走 2b 限流）；失败 401 / 429。
- 成功：在 `<KD_ROOT>/backup/` 下用 `VACUUM INTO` 生成 `keydock-pre_change-YYYYMMDD-HHMMSS.db`（目录不存在则创建；文件已存在则加 `-1`、`-2` 后缀），写入 `backups` 表 kind=`pre_change`。
- 返回 200 `{"rekeyId":<随机 22 位>,"expiresAt":<Now+10min>,"backup":<文件名>,"vaultVersion":<当前>,"items":[{id,cipher,rev,updatedAt,deleted,deletedAt}],"history":[{id,itemId,cipher,rev,updatedAt,replacedAt,reason}],"groups":[…],"neverSave":[…]}`（全部数据，含已删除）。
- 同一时刻只允许一个未过期的 rekeyId；再次 begin 使旧的作废。

### 3.2 POST `/api/v1/rekey/commit`
请求：
```json
{"rekeyId","vaultVersion",
 "vault":{"kdfSalt","kdfIter","authKey","wrappedVK","rkSalt","rkAuth","wrappedVKRk"},
 "items":[{id,cipher}], "history":[{id,cipher}], "groups":[{id,cipher}], "neverSave":[{id,cipher}]}
```
- rekeyId 不存在 / 过期 → 409 `REKEY_EXPIRED`；`vaultVersion` 与当前不符 → 409 `CONFLICT`。
- **必须覆盖全部**：四类的 id 集合与 begin 时完全一致（不多不少），否则 400 `REKEY_INCOMPLETE`，message 含缺失 / 多余数量。
- 单事务：替换 vault 全部字段（server_salt 重新随机、`vault_version+1`）、逐条替换 cipher（rev、updatedAt、deleted 等保持不变，items 的 server_at 用 NextServerAt 刷新以触发其他设备拉取）、**删除全部 sessions**，再为当前设备签发新令牌。
- 200 `{token, expiresAt, vaultVersion}`。
- 任何错误整体回滚；begin 期间若有 sync/push 写入，commit 因 vaultVersion 不变但数据变化——为避免这种情况，**begin 到 commit / 过期之间，sync/push 返回 423 `REKEY_IN_PROGRESS`**（GET /sync 不受影响）。

## 4. 测试辅助
沿用 `test/test_api.sh` 的方式，新增 `test/test_sync.sh`：用 Node + crypto.js 生成真实密文，覆盖两设备离线修改冲突、历史裁剪、rekey 全流程（新主密码可解开所有条目和历史），无需人工输入。

## 5. 验收补充（2026-12-12，用户确认接受编码 Agent 的 3 个疑问）

1. push 逐条 `rejected` 的 code：`BAD_ID`（id 不合规）、`BAD_CIPHER`（密文格式 / iv 长度 / 超 64 KB）、`CLOCK_SKEW`（updatedAt 晚于 Now+5min）。
2. groups 按 `updatedAt` 新者胜、相同为 unchanged；neverSave 无时间字段，按内容覆盖、相同为 unchanged；二者均不写历史。
3. rekey commit：items / groups / neverSave 中已删除条目的 cipher 允许为空串；history 的 cipher 必须为合法密文。
