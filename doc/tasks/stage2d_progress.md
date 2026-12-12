# 阶段 2d 编码进度

时间 | 模块 | 编译结果 | 备注
---|---|---|---
2026-12-12 22:33 | C2d-1 SafeRel | go build/vet/test 通过 | 表驱动覆盖 ..、a/../../x、绝对路径、\、:、NUL、超长段、符号链接越界、data；含 ErrPathDenied
2026-12-12 22:33 | C2d-2 backup.Run/Prune/NextAt | go build/vet/test 通过 | NextAt 覆盖 day/week/month、正好到点、跨月跨年、Asia/Shanghai UTC 换算；Run 写入 backups 相对路径，Prune 仅 auto
2026-12-12 22:40 | C2d-3 调度器 Tick | go build/vet/test 通过 | 到点一次、同分钟不重复、失败写 last_error、成功清空、keep 清理、03:30 每日清理；早于启动时刻的执行点不补跑
2026-12-12 22:40 | C2d-4..7 备份/目录/恢复接口 | go build/vet/test 通过 | 设置单事务+DIR_NOT_WRITABLE 预检；fs/dirs 隐藏点目录/data 只读；备份列表/手动/删除 auto 409/下载；恢复互斥 423、恢复中 503、坏备份 BAD_BACKUP 不影响数据、回滚与 pre_restore 记录
2026-12-12 22:40 | C2d-8 main 与 rekey | go build/vet/test 通过 | main 启动调度器并注入 cfg.TZ；rekey begin 改用 backup.Run(pre_change)，移除自带 VACUUM/备份记录代码
2026-12-12 22:54 | C2d-9 端到端脚本 | test/test_backup.sh 通过 | init→push2→手动备份→push3→恢复→旧令牌 401→重新登录 2 条→列表含 pre_restore→上传坏文件 BAD_BACKUP 数据不变→dir=../x PATH_DENIED→mkdir bk2 并备份到 bk2→删除 auto 409→证书热加载生效
2026-12-12 22:54 | C2d-10 整体校验 | 通过 | gofmt 0 项；清缓存 build/vet 通过；go test -race -count=1 ./... 全部包通过（98 个 Test 函数）；镜像 keydock:dev-stage2d 14565319 字节；test_api.sh/test_sync.sh/test_backup.sh 全通过
