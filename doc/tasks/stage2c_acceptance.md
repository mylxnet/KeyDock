# 阶段 2c 验收结论（AWS Quick，2026-12-12 22:25）

结论：**通过**。

| 验收项 | 结果 | 核对方式 |
|---|---|---|
| build / vet / gofmt | ✅ | 清缓存重跑 |
| 编码单测（-race） | ✅ 8 包 ok（新增 sync） | `-race -count=1` |
| 测试 Agent 用例（-race） | ✅ 99/99，连续 3 轮 0 FAIL | 重跑 |
| Node 回归 | ✅ 23/23、43/43 | 重跑 |
| `test/test_api.sh` | ✅ rc=0（2b 回归） | 亲自运行 |
| `test/test_sync.sh` | ✅ rc=0：两设备冲突、历史裁剪、rekey、新主密码解全部数据、pre_change 备份可打开 | 亲自运行 |
| 独立流程脚本 18 项 | ✅ 全部 PASS：A/B 离线修改 → 较新者胜、较旧稿件 superseded 并返回当前版本；历史含 v1、B改、B旧稿；rekey begin 生成 pre_change 备份；**rekey 期间 push 423**；少 1 条历史 commit 被拒 REKEY_INCOMPLETE；commit 后 B 旧令牌 401、旧主密码 401、新主密码 200；**新主密码解开历史中的旧版本、旧库密钥解不开**；rekey 后 push 恢复；连续改 12 次历史剩 10 | 自写 Node 脚本对真实服务调用 |
| 查库 | ✅ vault_version 1→2；sessions 只剩 commit 新令牌与新主密码登录的 2 个；backups 表有 pre_change 1 条；备份 integrity_check=ok | SQL |
| 报告后无改动 | ✅ 测试第 2 次开始（21:48:13）后 app/ scripts/ test/ 无修改 | find -newermt |
| 镜像 | ✅ keydock:dev-stage2c 14.4 MB、UID 10001 | docker inspect |
| 规则 | ✅ 无提交、无违规文件、无令牌残留 | find / git |

## 编码 Agent 的 3 个疑问（我的处理建议，待用户确认）

| # | 疑问 | 当前实现 | 建议 |
|---|---|---|---|
| 1 | push 逐条 rejected 的 code 未规定 | `BAD_ID`、`BAD_CIPHER`、`CLOCK_SKEW` | 接受，更细的错误码便于前端提示；补入接口文档 |
| 2 | groups / neverSave 冲突规则 | groups 按 updatedAt 新者胜；neverSave 无时间字段，按内容覆盖 | 接受（两者不保留历史，与设计一致）；补入接口文档 |
| 3 | rekey commit 中已删除条目密文为空 | 允许 items/groups/neverSave 空密文，历史仍要求合法密文 | 接受，已删除条目本无可加密内容；补入接口文档 |

清理：临时服务已停止，临时库、证书、构建缓存已删除。
