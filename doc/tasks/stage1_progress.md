# 阶段 1 编码进度

> 格式：时间 | 模块 | 编译结果 | 备注

| 时间 | 模块 | 编译结果 | 备注 |
|---|---|---|---|
| 2026-12-12 19:00 | C1-1 脚本打包 | OK | 新增 `scripts/gen_userscript.sh`（set -eo pipefail）；生成 `app/internal/userscript/embed/probe.user.js` 副本；`userscript` 包改 go:embed，删除 `Find()`；main 空脚本退出非 0；Dockerfile 删除 `/usr/share/keydock/probe.user.js` 拷贝；build.sh 先调用 gen。`go build/vet/test ./internal/userscript` 通过 |
| 2026-12-12 19:00 | C1-2 目录可写检查 | OK | `store.CheckWritable` + `ErrNotWritable`；main 在 `store.Open` 前检查 `cfg.DataDir()`，失败提示 `chown -R 10001:10001 <根目录>`。`go test ./internal/store` 通过（root 下用普通文件构造失败） |
| 2026-12-12 19:01 | C1-3 crypto.js | OK | `app/web/shared/crypto.js`：PBKDF2/HKDF/AES-GCM、VK 包装、条目加解密、恢复密钥、Base64、常数时间比较、`_test.encWithIV`；Node require 与 Web Crypto 双环境 |
| 2026-12-12 19:01 | C1-4 psl.js | OK | `app/web/shared/psl.js`：精简 PSL（含 34 个省级 cn 与托管域名）、`baseDomain`、`isIP`；接口样例表全部通过 |
| 2026-12-12 19:02 | C1-5 测试向量 | OK | `scripts/gen_vectors.js` 生成 `test/crypto.vectors.json`（V1/V2/V3，hex）；并用 Node 内置 pbkdf2Sync/hkdfSync/createCipheriv 独立复算一致 |
| 2026-12-12 19:02 | C1-6 Node 单元测试 | OK | `node --test test/`：23 / 23 通过（crypto 17、psl 6）；覆盖 T01–T04 |
| 2026-12-12 19:03 | C1-7 浏览器测试页 | OK | `test/crypto.test.html` 打开即自动运行，引用 `/shared/crypto.js`、`/shared/psl.js`；Node DOM 垫片执行 25 / 25 PASS |
| 2026-12-12 19:03 | C1-8 路由 | OK | `/shared/crypto.js`、`/shared/psl.js` 固定 `application/javascript; charset=utf-8`；`/test/*` 仅 `KD_TEST_PAGES=1` 且存在 test/ 时可用，否则 404；`go test ./internal/api` 通过 |
| 2026-12-12 19:04 | C1-9 冒烟（路由） | OK | 临时证书起服务：shared 两文件 200、测试页 200、user.js 200、穿越/白名单 404、SIGTERM 优雅退出 |
| 2026-12-12 19:05 | C1-9 冒烟（失败路径） | OK | 未设 KD_TEST_PAGES → 404；空脚本 → exit 1「油猴脚本未打包」；nobody + 只读 data → exit 1 含目录路径与 chown 提示 |
| 2026-12-12 19:06 | 整体校验 | OK | `go clean -testcache` 后 `go build ./...`、`go vet ./...`、`go test -count=1 ./...` 全部通过；gofmt 无差异 |
| 2026-12-12 19:07 | Docker 构建与容器冒烟 | OK | `keydock:dev-stage1` amd64 13.8 MB、UID 10001；scratch 镜像内无 userscript 目录，`/keydock.user.js` 200；容器已删除 |
| 2026-12-12 19:08 | C1-10 报告 | OK | `doc/tasks/stage1_report.md` |
