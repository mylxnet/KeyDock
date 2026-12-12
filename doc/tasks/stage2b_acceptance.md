# 阶段 2b 验收结论（AWS Quick，2026-12-12 21:20）

结论：**通过**。

| 验收项 | 结果 | 核对方式 |
|---|---|---|
| build / vet / gofmt | ✅ | 清缓存重跑 |
| 编码单测（-race） | ✅ 7 包 ok（新增 auth） | `-race -count=1` |
| 测试 Agent 用例（-race） | ✅ 87/87，**连续 3 轮**均 0 FAIL | 专门复查报告中的「全量时登录 5 秒超时」，3 轮未复现 |
| Node 回归 | ✅ 23/23、43/43 | 重跑 |
| `test/test_api.sh` | ✅ rc=0，13 秒，11 步全部通过，无需输入 | 亲自运行 |
| 迁移缺陷 D-2a-AQ1 | ✅ 已修复：预置错误结构的 devices 表后启动，退出码 1，提示「migration failed … table devices already exists；数据库结构异常，请从备份恢复」，schema 仍为 1，原有数据保留 | 复现 2a 场景 |
| 独立 API 流程 | ✅ init 201；login 200 且 wrappedVK 一致；5 次错误后正确凭证也 429、Retry-After 900；devices kind=Edge、failCount=5；refresh 后旧令牌 401；伪造令牌 401；revoke-all 后 401 | 自写 Node 脚本对真实服务调用（用 crypto.js 生成真实凭证） |
| 敏感信息 | ✅ authKey、rkAuth、令牌原文在服务日志、日志目录、数据库文件（含 WAL）中出现 0 次；auth_hash 为 32 字节哈希；revoke-all 后 sessions 表为空 | grep -F 二进制搜索 + SQL |
| 报告后无改动 | ✅ 测试第 2 次开始（20:40:37）后 app/ scripts/ test/ 无文件修改 | find -newermt |
| 模板工具 | ✅ STATUS.md 无丢行、无误记「已终止」 | 查 STATUS.md |
| 镜像 | ✅ keydock:dev-stage2b 14.2 MB、UID 10001 | docker inspect |
| 规则 | ✅ 无提交、无违规文件 | find / git |

## 观察项（不阻塞）

| # | 事项 | 处理 |
|---|---|---|
| 1 | LOCKED 响应体中 `retryAfter` 同时出现在 `error` 内与顶层 | 接口写法有歧义；保持两处兼容，阶段 3 前端统一读 `error.retryAfter`，接口文档补注 |
| 2 | 测试 Agent D2b-T-03「全量运行时登录超时」 | 3 轮 -race 全量未复现，判定为测试并发时序问题，维持测试错 |
| 3 | 本次验收脚本中 node / test_api 在错误目录执行（我的脚本问题），已直接重跑补齐 | 无 |

清理：临时服务已停止，临时库、证书、构建缓存已删除。
