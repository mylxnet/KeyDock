# 阶段 0 验收结论（AWS Quick，2026-12-12 18:40）

结论：基本合格，以下事项按用户决定处理（2026-12-12 18:38 确认「全部按建议」）。

| # | 事项 | 归属 | 处理 |
|---|---|---|---|
| 1 | 油猴脚本运行时从磁盘读取，未 go:embed；单独运行二进制时 `/keydock.user.js` 返回 500 且启动不报错 | 代码缺陷 | 退回编码 Agent，阶段 1 第一项修复：改为 embed，脚本缺失时启动失败 |
| 2 | 数据目录不可写时容器启动即退出，提示不明确 | 部署风险 | DEPLOY 要求 `chown 10001:10001`（已写入 PROJECT.md 13 节）；阶段 1 增加启动前可写检查与明确报错 |
| 3 | modernc.org/sqlite 使用 v1.35.0 | 版本取舍 | 接受 |
| 4 | goproxy.cn 一度证书不匹配 | 环境 | 改用 `https://mirrors.aliyun.com/goproxy/,https://goproxy.cn,direct`，18:39 实测均可用 |
| 5 | 新增 /app.css、/app.js、/icon.svg 路由 | 接口未列 | 接受，已补入 stage0_interfaces.md |
| 6 | tlsreload.Start 阻塞 | 接口不清 | 补入接口文档，代码不改 |
| 7 | status 的 sess 字段未列入接口 | 文档疏漏 | 已补入接口文档 |

独立核对：build/vet 通过；编码单测 6 包 ok；测试 Agent 用例 29/29；镜像 amd64 13.8 MB、UID 10001；冒烟与证书热更新复现通过；无提交、无违规文件、无系统改动。

## 浏览器实测（2026-12-12 18:45–18:51，用户操作，未输入任何密码）

| 浏览器 | 跨域连接 | 会话内 sess | 完全关闭后重开 | GM_cookie |
|---|---|---|---|---|
| Chrome | ✅ HTTP 200 | kept | new ✅ | ❌ localhost 下 set 失败 |
| Edge | ✅ | kept | new ✅ | 未测 |
| Firefox | ✅ | kept | new ✅ | 未测 |

结论：「浏览器开着保持解锁、关闭即锁定」采用**服务端会话 cookie `kd_sess`**（无 Expires、Secure、HttpOnly、SameSite=None），不使用 GM_cookie。测试服务已停止，测试根证书已从当前用户根证书库删除（核对计数 0），临时文件已清理。

阶段 0 验收通过。
