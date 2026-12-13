# 阶段 4b 编码进度

| 时间 | 模块 | 编译结果 | 备注 |
|---|---|---|---|
| 2026-12-13 12:38 | C4b-4 shared/api.js rawBody | `node --check` 通过；`node --test test/api.test.js` 9/9 通过 | rawBody 自检通过（ArrayBuffer/Uint8Array、Content-Type、缺省 JSON 行为不变） |
| 2026-12-13 12:40 | C4b-2 vault.js 永不保存 | `node --check` 通过；真实服务端自检通过 | sync 应用 neverSave、固定 AAD、id 规则、add/remove 失败不保留本地变更 |
| 2026-12-13 12:40 | C4b-3 vault.js 修改主密码 | `node --check` 通过；真实服务端自检通过 | 旧密码失效/新密码解锁/第二设备旧 token 401/新恢复密钥可 recover/数据与历史完整 |
| 2026-12-13 12:40 | C4b-1 app.css 补类 | 人工核对通过 | 仅新增 .list .it.bad/.r-fail/.dirs .it/.dirs .it.on，未改既有类 |
| 2026-12-13 12:42 | C4b-5 设备页 UI | `node --check` 通过 | 列表/徽标/failCount、解锁记录弹窗与删除、改名、删除设备、退出所有设备；全部 addEventListener |
| 2026-12-13 12:47 | C4b-6 设置页补全 | `node --check` 通过；静态检查无内联事件/style | 备份设置/目录选择器/备份列表/导出/恢复/从文件恢复/永不保存/修改主密码/关于；已删除节保留 |
| 2026-12-13 12:52 | C4b-7 整体校验 | go clean -cache 后 build/vet/gofmt 通过；go test -race 全部 ok；node --test 43/43；test_vault 通过；test_api/test_sync/test_backup 全通过；镜像 keydock:dev-stage4b 构建成功 | node --check 全部 js 通过；无内联事件/style |
| 2026-12-13 13:29 | C4b-6 从文件恢复上限修订 | `node --test test_codebuddy/js/` 104/104；`node --check` 与 `git diff --check` 通过 | 按用户新裁决将前端上限与提示改为 20 MB；更新静态回归用例；服务端未改；覆盖原阶段文档 100 MB 说明 |
