# 阶段 2b：认证、令牌、限流、恢复密钥、设备接口（含迁移缺陷修复）

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage2b_interfaces.md` 为准；冲突时以本文件为准。
> 基线：提交 `ff0e6f3`。预计 30 分钟。**本阶段不做**：同步、条目接口、修改主密码（2c），备份（2d），前端页面（3+）。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C2b-1 | 修复迁移缺陷 D-2a-AQ1 | 按接口第 0 节；单元测试：预置同名错误结构表 → Open 失败、schema 不变；列名不符 → ErrSchemaMismatch；正常新库与 schema 1 升级仍通过 |
| C2b-2 | auth 包 | 按接口第 1 节；单元测试用注入时钟验证：令牌过期、Refresh 旧令牌作废、第 6 次失败返回 LOCKED、15 分钟后解锁、成功后计数清零、全局 21 次返回 RATE_LIMITED、锁定期间正确凭证也 429 |
| C2b-3 | init / prelogin / login | 按接口第 2 节；参数校验逐条 |
| C2b-4 | recover | 单事务；吊销全部令牌；旧 rkAuth 之后失效 |
| C2b-5 | token / logout / revoke-all | |
| C2b-6 | devices / unlocks 接口 | 含 failCount、loggedIn；删除当前设备后当前令牌 401 |
| C2b-7 | 安全检查 | 中间件：认证、1 MB 上限、X-KD-Device 校验；日志经 Redact，确认不出现敏感字段 |
| C2b-8 | 端到端冒烟脚本 | `test/test_api.sh`（`set -eo pipefail`，curl + Node 调用 `app/web/shared/crypto.js` 生成真实 authKey / wrappedVK，iter=100000 加速）：init → prelogin → login → devices → 错误密码 5 次后 LOCKED → refresh → recover → 旧令牌 401 → revoke-all。脚本不需要任何人工输入；用临时证书与临时 KD_ROOT，结束后停服务并删临时目录 |
| C2b-9 | 整体校验 | 清缓存 build / vet / `go test -race -count=1` / gofmt；`scripts/build.sh` 构建 `keydock:dev-stage2b`；**跑 `test/test_api.sh` 并贴输出** |
| C2b-10 | 报告 | `stage2b_progress.md` 逐模块；最后写 `stage2b_report.md`，**写完不得再改任何文件** |

## 测试任务（CodeBuddy）

依据 `stage2b_interfaces.md` 写黑盒测试（Go 放 `test_codebuddy/go/`，可用 `net/http/httptest` + `api.New`；需要真实 crypto 输出时用 Node 调 `/shared/crypto.js` 或 Go 自行按 PROJECT.md 第 3 节计算），**不看 `app/` 实现**：

| 编号 | 用例 |
|---|---|
| S2b-T01 | 迁移修复：同名错误表 → 打开失败且 schema 不变；正常升级 |
| S2b-T02 | init：成功 201；重复 409；各字段非法 400；缺 X-KD-Device 400；未初始化时 prelogin / login 404 |
| S2b-T03 | login：正确 200 返回 wrappedVK；错误 401 且写 fail 记录；第 6 次 429 带 Retry-After；注入时钟 15 分钟后恢复；锁定期间正确凭证也 429；全局限流 |
| S2b-T04 | 令牌：过期 401；refresh 后旧令牌 401；logout 后 401；revoke-all 后全部 401；无效与不存在同为 401 |
| S2b-T05 | recover：成功后旧主密码、旧 rkAuth、旧令牌均失效，新凭证可登录；vault_version+1 |
| S2b-T06 | devices：新设备 kind 判断、改名边界 0/31 字符、删除连带记录与令牌、failCount、loggedIn、unlocks 降序、offline 补传上限与时间校验 |
| S2b-T07 | 安全：响应体与日志文件中搜索 authKey / token 原文均不存在；请求体 1 MB+1 字节 413 |

## 验收清单（AWS Quick 独立核对）

1. 清缓存 build / vet / `-race` 测试全通过；测试方用例全部通过或缺陷已归属。
2. 我自己运行 `test/test_api.sh`，全程无需输入，输出与报告一致。
3. 我另用 SQL 查库：auth_hash、token_hash 不是原文；日志中 grep 不到 authKey、token。
4. 复现 D-2a-AQ1 场景，确认已修复。
5. 对比文件修改时间与 STATUS.md「测试第2次 已开始」时间，之后不得有代码改动。
6. 规则：无提交、无违规文件、无系统改动。
