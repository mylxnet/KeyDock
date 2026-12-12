# 阶段 2c：同步、冲突、历史版本、修改主密码

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage2c_interfaces.md` 为准；冲突时以本文件为准。
> 基线：提交 `987970d`。预计 30 分钟。**本阶段不做**：完整备份管理（定时、列表、恢复，留 2d）、前端页面。pre_change 备份只做接口 3.1 所述最小实现。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C2c-1 | sync 包 | 接口 1.2 的冲突判定写成纯函数 `Decide(current *store.Item, in Incoming) (Status, historyReason string)`，表驱动单元测试覆盖表中每一行 |
| C2c-2 | GET /sync | 接口 1.1，含分页 `more` |
| C2c-3 | POST /sync/push | 接口 1.2；单事务；校验逐条 rejected；20 MB 上限仅此接口 |
| C2c-4 | 历史接口 | 接口第 2 节 |
| C2c-5 | rekey | 接口第 3 节；begin 生成 pre_change 备份；commit 完整性校验、单事务、吊销令牌；进行中 push 返回 423 |
| C2c-6 | 端到端脚本 | `test/test_sync.sh`（`set -eo pipefail`，临时证书与 KD_ROOT，结束清理，无需输入）：设备 A、B 登录 → A push 3 条 → B sync 拉到 3 条并解密 → A、B 各自修改同一条（A 的 updatedAt 较新）→ B 先 push、A 后 push → 两端 sync 后都是 A 的版本，B 的版本在历史中 → 同一条连续修改 12 次，历史只剩 10 → rekey begin/commit → 旧令牌 401、新主密码登录后解开全部条目与历史 → pre_change 备份文件存在且能用 SQLite 打开 |
| C2c-7 | 整体校验 | 清缓存 build / vet / `-race -count=1` / gofmt；构建 `keydock:dev-stage2c`；跑 `test/test_api.sh` 与 `test/test_sync.sh` 并贴输出 |
| C2c-8 | 报告 | `stage2c_progress.md` 逐模块；最后写 `stage2c_report.md`，**写完不得再改任何文件** |

## 测试任务（CodeBuddy）

依据 `stage2c_interfaces.md`，不看 `app/` 实现：

| 编号 | 用例 |
|---|---|
| S2c-T01 | 冲突判定：接口 1.2 表中每一行（含 edit / conflict / delete / unchanged / 删除恢复 / 删除来稿不写历史） |
| S2c-T02 | sync：since 缺省、非法、cursor 单调、含已删除、`more` 分页（构造 5001 条） |
| S2c-T03 | push 校验：id 长度、非法 cipher、iv 长度、64 KB 上限、CLOCK_SKEW、每类 1001 条 400、单条 rejected 不影响其他 |
| S2c-T04 | 历史：裁剪 10、restore 的 rev 校验 409、historyId 不属于该条 404、restore 后当前版本进历史 reason=restore |
| S2c-T05 | rekey：错误 authKey 401；begin 生成 pre_change 文件与 backups 记录；重复 begin 旧 rekeyId 作废；commit 缺 1 条 / 多 1 条 400；vaultVersion 不符 409；过期 409；成功后全部令牌失效、vault_version+1、items server_at 刷新；进行中 push 423、GET /sync 正常 |
| S2c-T06 | 事务：push 中途数据库错误整体回滚（可通过关闭 store 或注入失败构造，构造不了在报告中说明） |

## 验收清单（AWS Quick 独立核对）

1. 清缓存 build / vet / `-race` 全通过；测试方用例全部通过或缺陷已归属；连续 3 轮全量。
2. 我亲自运行 `test/test_api.sh`、`test/test_sync.sh`，无需输入。
3. 我另写脚本：两设备离线冲突、rekey 后用**新**主密码解开历史中的旧版本，用**旧**主密码无法登录。
4. 查库：rekey 后 sessions 为空（新令牌除外）、vault_version 递增、pre_change 备份可打开。
5. 文件修改时间不晚于「测试第2次 已开始」；规则遵守。
