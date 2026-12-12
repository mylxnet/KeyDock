# 阶段 0 编码进度

> 格式：时间 | 模块 | 编译结果 | 备注

| 时间 | 模块 | 编译结果 | 备注 |
|---|---|---|---|
| 2026-12-12 18:07:45 | C0-1 环境检查 | OK | go1.27.0 linux/amd64；Docker 29.8.0；已创建 $HOME/build/keydock/{gopath,gocache,out,tmp,logs} |
| 2026-12-12 18:07:45 | C0-2 Go 模块 | OK | module keydock，go 1.22；modernc.org/sqlite v1.35.0（最新稳定 v1.64.0 要求 go 1.26，与规定 go 1.22 冲突，故选最新的兼容版本） |
| 2026-12-12 18:07:45 | C0-3 config | OK | go build/vet/test ./internal/config 通过 |
| 2026-12-12 18:07:45 | C0-4 store | OK | 三表 + WAL/foreign_keys + integrity_check；go build/vet/test 通过 |
| 2026-12-12 18:07:45 | C0-5 logx | OK | 按天文件、级别过滤、Cleanup；go build/vet/test 通过 |
| 2026-12-12 18:07:45 | C0-6 tlsreload | OK | 热加载/损坏保留旧证书；go build/vet/test 通过 |
| 2026-12-12 18:07:45 | C0-7 api | OK | status/首页/脚本/404/405/安全头/kd_sess；go build/vet/test 通过 |
| 2026-12-12 18:07:45 | C0-8 web 占位页 | OK | index.html/app.css/app.js/icon.svg，go:embed |
| 2026-12-12 18:07:45 | C0-9 油猴探针 | OK | userscript/probe.user.js + internal/userscript 注入；go test 通过 |
| 2026-12-12 18:07:45 | C0-10 main | OK | -version、TLS1.2+、GetCertificate、SIGTERM 优雅退出 |
| 2026-12-12 18:07:45 | 整体构建 | OK | go build ./...、go vet ./...、go test ./... 全部通过 |
| 2026-12-12 18:10:10 | C0-11 本机冒烟 | OK | status/首页/user.js/meta.js/404/405/安全头/kd_sess 全部通过；证书 serial 0A→0B 热更新生效；SIGTERM 优雅退出 |
| 2026-12-12 18:17:13 | C0-12 Dockerfile + build.sh | OK | 多阶段 golang:1.22 → scratch；CA+zoneinfo；非 root 10001:10001；镜像 keydock:dev-stage0 13.8MB |
| 2026-12-12 18:17:13 | C0-13 容器冒烟 | OK | 端口 18086 映射，status/首页/user.js 200，UID=10001，容器已删除（镜像保留） |
