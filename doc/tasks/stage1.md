# 阶段 1：加密模块与域名识别（含阶段 0 遗留修复）

> 先读 `doc/tasks/RULES.md`。接口以 `doc/tasks/stage1_interfaces.md` 为准；加密参数以 `doc/PROJECT.md` 第 3 节为准；冲突时以本文件为准。
> 已有代码见提交 `951fe88`。预计 30 分钟。Node 已在 WSL 中可用（`/usr/local/node/bin`），只用 Node 内置模块，**禁止 npm install**。

## 编码任务（TRAE）

| 编号 | 任务 | 要求 |
|---|---|---|
| C1-1 | 修复：脚本打包 | 按接口 3.1：新增 `scripts/gen_userscript.sh`（`set -eo pipefail`），`userscript` 包改为 go:embed，删除 `Find()` 及从磁盘读取的逻辑；`main` 脚本为空时启动失败；Dockerfile 去掉拷贝 `probe.user.js` 到 `/usr/share/keydock` 的一行；`scripts/build.sh` 先调用 gen 脚本 |
| C1-2 | 修复：目录可写检查 | 按接口 3.2，含单元测试（只读目录用 `chmod 0555` 构造；以 root 运行时 chmod 无效，测试中检测到 `os.Geteuid()==0` 则改为让 dir 指向一个**普通文件**来制造失败） |
| C1-3 | crypto.js | 按接口第 1 节，放 `app/web/shared/crypto.js`；中文注释说明每个函数 |
| C1-4 | psl.js | 按接口第 2 节，放 `app/web/shared/psl.js` |
| C1-5 | 测试向量 | `scripts/gen_vectors.js`（Node）调用 crypto.js 生成 `test/crypto.vectors.json`（V1/V2/V3，hex） |
| C1-6 | Node 单元测试 | `test/crypto.test.js`、`test/psl.test.js`，只用 `node:test` + `node:assert`；`node --test test/` 全部通过。覆盖 T01–T04：向量一致、往返加解密、错误密钥/篡改 IV/篡改密文/AAD 不符抛 DECRYPT_FAILED、恢复密钥生成 1000 次格式与字符集、解析容错（小写、空格、多余 `-`、换行）与报错（含 O/0/I/1、长度不对）、psl 样例表全部 |
| C1-7 | 浏览器测试页 | `test/crypto.test.html`：引用 `/shared/crypto.js`、`/shared/psl.js`（通过服务端访问）并在页面上运行与 C1-6 相同的断言子集（向量 V1–V3、往返、篡改、psl 样例），逐条显示 PASS/FAIL 和汇总；**不需要用户输入任何内容**，打开即自动运行。服务端在 `KD_TEST_PAGES=1` 时额外提供 `GET /test/crypto.test.html`（默认关闭，正式镜像不开） |
| C1-8 | 路由 | `/shared/crypto.js`、`/shared/psl.js` 按接口 3.3；`/test/*` 仅 `KD_TEST_PAGES=1` 时可用，否则 404 |
| C1-9 | 冒烟 | 本机启动（临时证书，`KD_TEST_PAGES=1`），curl 验证新路由和 Content-Type；用 Node 跑 C1-6；验证缺脚本、目录不可写两种启动失败的退出码与 stderr。结果原样写入报告 |
| C1-10 | 报告 | `doc/tasks/stage1_progress.md`（逐模块）与 `doc/tasks/stage1_report.md`（最后写） |

## 测试任务（CodeBuddy）

依据 `stage1_interfaces.md` 写黑盒测试，**不看 `app/` 实现、不看 `test/` 下编码 Agent 的测试与向量文件**：

| 编号 | 用例 |
|---|---|
| S1-T01 | 向量独立计算：用 Node 内置 `crypto.pbkdf2Sync`、`crypto.hkdfSync`、`createCipheriv('aes-256-gcm')` 自行算出 V1/V2/V3，与 `KDCrypto` 实际输出比对（V2 通过 `_test.encWithIV`） |
| S1-T02 | 常量值、密文 JSON 格式与键顺序、IV 每次不同（1000 次无重复）、往返任意对象（含中文、emoji、空字符串字段） |
| S1-T03 | 失败路径：错误密钥、改 1 位 IV、改 1 位 ct、AAD 不符、v=2、非法 Base64、空密码、salt 长度 15、iter 99999 —— 各自的 `code` |
| S1-T04 | 恢复密钥：格式、字符集、分布粗检（10000 个字符每个字母出现次数在期望的 ±30% 内）、解析容错与报错、`deriveFromRecovery` 对同一密钥的不同写法结果一致 |
| S1-T05 | psl：接口样例表全部 + 补充 15 条（如 `a.b.co.uk`→`b.co.uk`、`x.sh.cn`→`x.sh.cn`、`user.pages.dev`→`user.pages.dev`、`::1`、大写 IPv6） |
| S1-T06 | Go：`CheckWritable` 成功/失败；二进制 `-version` 正常；`/shared/crypto.js` Content-Type；`KD_TEST_PAGES` 未设置时 `/test/crypto.test.html` 为 404 |

测试代码放 `test_codebuddy/js/`（Node `node:test`）与 `test_codebuddy/go/`。

## 验收清单（AWS Quick 独立核对）

1. Go：清缓存后 build / vet / test 全部通过；不带 `userscript/` 目录单独运行二进制，`/keydock.user.js` 返回 200。
2. `node --test test/` 与 `node --test test_codebuddy/js/` 全部通过；我另用 Node 内置 crypto 独立复算 V1。
3. 缺脚本、目录不可写两种情况启动失败且提示明确。
4. 浏览器：用户在 Edge 打开测试页，**无需任何输入**，全部 PASS（AWS Quick 负责起临时服务与证书，测完清理）。
5. 规则：无提交、无 npm 依赖、无 `node_modules`、项目目录无二进制/证书/db。
