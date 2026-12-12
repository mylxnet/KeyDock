# 阶段 2d：备份设置、定时备份、目录浏览、导出、恢复

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage2d_interfaces.md` 为准；冲突时以本文件为准。
> 基线：提交 `0b748fd`。预计 30 分钟。**本阶段不做**：前端页面（3+）。完成后服务端接口全部就绪。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C2d-1 | `SafeRel` 路径校验 | 接口第 3 节；表驱动单测：`..`、`a/../../x`、绝对路径、`\`、`:`、超长段、指向 root 外的符号链接、`data`、`data/x` |
| C2d-2 | backup.Run / Prune / NextAt | 接口第 2 节；NextAt 单测覆盖 day / week / month、正好到点、跨月、跨年、Asia/Shanghai |
| C2d-3 | 调度器 Tick | 注入时钟单测：到点执行一次、同一分钟不重复、失败写 last_error 后下次成功清空；每天 03:30 清理任务 |
| C2d-4 | 备份设置接口 | 接口第 1 节；单事务；DIR_NOT_WRITABLE 预检 |
| C2d-5 | 目录浏览接口 | 接口第 3 节 |
| C2d-6 | 备份列表 / 手动 / 删除 / 下载 | 接口第 4 节；auto 不可删 |
| C2d-7 | 恢复 | 接口第 5 节；互斥、503、423、回滚；用 2c 的 pre_change 能力生成的文件也能恢复 |
| C2d-8 | main | 启动调度器；移除 2c 中 rekey 自带的 VACUUM 代码，改为调用 `backup.Run(pre_change)`（行为不变） |
| C2d-9 | 端到端脚本 | `test/test_backup.sh`（`set -eo pipefail`，临时证书与 KD_ROOT，结束清理，无需输入）：init → push 2 条 → 手动备份 → push 第 3 条 → 从手动备份恢复 → 旧令牌 401、登录后只有 2 条 → 列表中有 pre_restore → 上传一个随机字节文件恢复返回 BAD_BACKUP 且数据不变 → 设置 dir=`../x` 返回 PATH_DENIED → mkdir `bk2` 并设为备份目录 → 手动备份落在 bk2 → 删除 auto 返回 409 → 证书替换后 `KD_CERT_CHECK=2s` 内生效 |
| C2d-10 | 整体校验 | 清缓存 build / vet / `-race -count=1` / gofmt；构建 `keydock:dev-stage2d`；跑 `test_api.sh`、`test_sync.sh`、`test_backup.sh` 并贴输出 |
| C2d-11 | 报告 | `stage2d_progress.md` 逐模块；最后写 `stage2d_report.md`，**写完不得再改任何文件** |

## 测试任务（CodeBuddy）

依据 `stage2d_interfaces.md`，不看 `app/` 实现：

| 编号 | 用例 |
|---|---|
| S2d-T01 | SafeRel：接口第 3 节全部规则 + 符号链接越界（在临时 root 内建指向外部的链接） |
| S2d-T02 | NextAt：day/week/month 各 4 个时刻样例、off、跨年；时区为 Asia/Shanghai 时 UTC 换算正确 |
| S2d-T03 | 调度：注入时钟逐分钟 Tick，到点只执行一次；keep=3 时第 5 次后只剩 3 份 auto，manual 不受影响；失败与恢复后 last_error 变化 |
| S2d-T04 | 设置接口：每个字段非法值 400（含字段名）、PATH_DENIED、DIR_NOT_WRITABLE（用普通文件冒充目录）、GET 的 nextAt |
| S2d-T05 | 目录与备份列表：dirs 隐藏 `.` 目录、data 不可写、mkdir 409；列表降序、exists；name 正则不符 400；auto 删除 409；download 头部 |
| S2d-T06 | 恢复：非 SQLite / 损坏 / 无 vault / schema 过高 → BAD_BACKUP 且当前数据不变；成功后 sessions 清空、数据等于备份、生成 pre_restore；恢复期间其他请求 503；rekey 进行中 423 |

## 验收清单（AWS Quick 独立核对）

1. 清缓存 build / vet / `-race` 全通过；测试方用例全部通过或缺陷已归属；连续 3 轮。
2. 我亲自运行 `test_api.sh`、`test_sync.sh`、`test_backup.sh`。
3. 我另做：把调度时间设为 1 分钟后，真实等待自动备份生成；恢复过程中强制让 rename 后的 Open 失败（用不兼容的备份），确认自动回滚、数据不丢。
4. 路径越界我另试 5 种写法。
5. 文件修改时间不晚于「测试第2次 已开始」；规则遵守。
