# 阶段 1 验收结论（AWS Quick，2026-12-12 19:27）

结论：**通过**。

| 验收项 | 结果 | 核对方式 |
|---|---|---|
| Go build / vet / 编码单测 | ✅ 6 包 ok | 清缓存、`-count=1` 重跑 |
| 测试 Agent Go 用例 | ✅ 40/40 | 重跑 |
| 编码 Node 测试 | ✅ 23/23 | `node --test test/` |
| 测试 Agent Node 测试 | ✅ 43/43 | `node --test test_codebuddy/js/` |
| 加密向量独立复算 | ✅ V1、V3 与 Node 内置 pbkdf2+hkdf 一致 | 自写脚本对照 |
| 恢复密钥 | ✅ 生成格式、容错解析、含 O 报 BAD_RECOVERY_KEY | 实际运行 |
| 脚本 embed | ✅ 项目目录外运行 `/keydock.user.js` 200；副本与源一致；`main.go:62` 空脚本时启动失败 | 运行 + 读代码 |
| 目录不可写 | ✅ 退出码 1，提示含路径与 chown 命令 | 实际运行 |
| 新路由 | ✅ `/shared/crypto.js`、`/shared/psl.js` 200 JS | curl |
| 浏览器测试页 | ✅ 用户 Edge 打开全部 PASS（无需输入） | 用户 19:26 确认 |
| 规则 | ✅ 无提交、无 npm、无违规文件 | find / git |

偏差（不阻塞，阶段 2 开头处理）：
1. `app/internal/userscript/embed/probe.user.js` 缺少「由 gen_userscript.sh 生成，勿手改」头注释（接口 3.1 要求）。
2. 测试页从运行目录 `test/` 读取，必须在项目目录启动服务；属开发期设计，可接受，写入 PROJECT_STATE。

过程问题：
- 测试第 1 次运行 20 分钟未退出、未写文件，与第 2 次重叠，19:17 由 AWS Quick 终止。改进：启动统一经 `scripts/run_agent.sh` 写 STATUS.md；第 1 次运行在编码报告出现时仍未退出则终止。
- 验收时旧服务进程占用端口导致误判 404，已查明，非代码问题。

清理：测试服务已停止；测试根证书已删除（核对剩余 0）；临时文件已清理。
