# 阶段 1 测试报告（第 2 次运行）

> 测试 Agent：CodeBuddy（deepseek-v4.1-flash）  
> 运行日期：2026-12-12  
> 代码基线：提交 `951fe88`（阶段 0）+ 编码报告 `doc/tasks/stage1_report.md`  
> 依据：`doc/tasks/RULES.md`、`doc/tasks/stage1.md`、`doc/tasks/stage1_interfaces.md`、`doc/PROJECT.md` 第 3、14 节  
> 约束：未读取 `app/` 实现源码，未读取 `test/` 下编码 Agent 的测试与向量文件；仅通过 `require()` / 黑盒 HTTP / 公开包 API 调用被测对象。

## 1. 做了什么（按任务编号）

| 编号 | 本次工作 |
|---|---|
| S1-T01 | 修正 V2 用例对 `_test.encWithIV` 返回值的错误假设（接口规定返回「密文 hex」，不是 JSON）。V1/V2/V3 均用 Node 内置 `pbkdf2Sync` / `hkdfSync` / `createCipheriv('aes-256-gcm')` 独立复算并比对；V2 额外验证 unwrapVK 能还原 `0x20..0x3f`；V3 额外验证 NFC/NFD 等价密码结果一致。 |
| S1-T02 | 常量逐项断言；新增「省略 iter 时确为 600000」；新增 `deriveWrapKey` 为不可导出 AES-GCM-256、`newVaultKey` 可导出 32 字节；密文 JSON 键顺序 `v,iv,ct`；1000 次加密 IV 无重复；`itemAAD`、`bytesEqual`；任意对象往返（中文、emoji、空串字段、嵌套、极值、超长字符串）。 |
| S1-T03 | 错误密钥、篡改 IV/ct/tag、AAD 不符、`v=2`、非法 Base64、空密码、salt 长度 14/15/17/0、iter 99999 的 `code`；新增 `unwrapVK` 的 IV 篡改与 `v=2` 两条失败路径；`b64decode` 非法输入统一 `BAD_BASE64`。 |
| S1-T04 | 1000 次生成格式/字符集/唯一性；300000 字符分布（每个字母 ±30%，比要求的 10000 字符更严格）；大小写/空格/换行/连续 `-`/制表符容错；含 `0 O 1 I`、长度 29/31/0、非字符串报 `BAD_RECOVERY_KEY`；不同写法 `deriveFromRecovery` 结果一致，并与独立 PBKDF2+HKDF 及 `deriveMaster(parseRecoveryKey(rk))` 双重对照。 |
| S1-T05 | 接口样例表 13 条全部断言；补充 25 条（`a.b.co.uk`、`x.sh.cn`、`pages.dev`、`::1`、大写 IPv6、带括号 IPv6、多级域名、大小写与端口等）；34 个省级 `xx.cn` 全量断言；`isIP` 正反例；`SUFFIXES` 类型/小写/冻结/内容抽检；空串与非字符串 `BAD_HOST`。 |
| S1-T06 | Go 黑盒新增/补强 8 项：`CheckWritable` 成功与失败（root 下用普通文件制造失败）、`-version`、`/shared/crypto.js`/`/shared/psl.js` 的 Content-Type 与安全头、白名单外 `/shared/other.js` 404、`KD_TEST_PAGES` 未设时 404（特意让 `test/` 存在，证明由开关控制）、设 `KD_TEST_PAGES=1` 时测试页 200、数据目录不可写时启动失败且 stderr 含路径与 chown 提示、无 `userscript/` 源目录时 `/keydock.user.js` 仍 200、`Raw()` 非空且等于入库副本、入库副本与源脚本一致（允许生成标记行）。 |
| 运行方式 | 新增 `test_codebuddy/js/index.js` 汇总入口，解决本机 Node 22 把 `node --test <目录>` 按 CommonJS 目录模块解析、不扫描 `*.test.js` 的问题；现在 `node --test test_codebuddy/js/` 与 `node --test test_codebuddy/js/*.test.js` 均为 43/43。 |

## 2. 文件清单

### 新增

```
test_codebuddy/js/index.js
doc/tasks/stage1_test_report.md
```

### 修改

```
test_codebuddy/js/t01_vectors.test.js
test_codebuddy/js/t02_format.test.js
test_codebuddy/js/t03_failures.test.js
test_codebuddy/js/t04_recovery.test.js
test_codebuddy/js/t05_psl.test.js
test_codebuddy/go/stage1_test.go
```

未修改 `app/`、`test/`、`userscript/`、`scripts/`、`Dockerfile`、`doc/DESIGN.md`、`doc/PROJECT.md`、`prototype/` 及 `doc/tasks/` 下其他文件；未执行 `git commit`/`git push`/`git tag`。测试产物均在 `$HOME/build/keydock-test/`，项目目录内未产生二进制、证书、`*.db`、`node_modules`。

## 3. 命令与真实输出摘要

### 3.1 JS（目录参数，验收清单第 2 条的命令）

```
$ node --test test_codebuddy/js/
1..43
# tests 43
# suites 0
# pass 43
# fail 0
# cancelled 0
# skipped 0
# todo 0
# duration_ms 1102.853917
```

### 3.2 JS（显式 glob，交叉核对）

```
$ node --test test_codebuddy/js/*.test.js
1..43
# tests 43
# pass 43
# fail 0
# skipped 0
```

### 3.3 Go 测试模块编译与静态检查

```
$ go build ./...
BUILD_OK
$ go vet ./...
VET_OK
```

### 3.4 Go 清缓存全量运行

```
$ go clean -testcache
$ go test -count=1 -v ./...
--- PASS: TestCheckWritableOK (0.00s)
--- PASS: TestCheckWritableFail (0.00s)
    stage1_test.go:69: 制造不可写目标: .../not-a-dir（以 root 运行=true，用普通文件=true）
--- PASS: TestCheckWritableMissingDir (0.00s)
--- PASS: TestStage1BinaryVersion (0.54s)
--- PASS: TestStage1SharedJSContentType (0.76s)
--- PASS: TestStage1TestPagesDisabledByDefault (0.75s)
--- PASS: TestStage1TestPagesEnabled (0.75s)
--- PASS: TestStage1DataDirNotWritableStartupFails (0.55s)
--- PASS: TestStage1UserJSWithoutUserscriptDir (0.76s)
--- PASS: TestStage1RawEmbeddedScript (0.00s)
--- PASS: TestStage1EmbeddedScriptMatchesSource (0.00s)
...
ok  	keydock/test	7.715s
```

统计行：`--- PASS` 40 条，`--- FAIL` 0 条。

### 3.5 关键失败路径的实际输出（手工复核，与自动化断言一致）

```
exit code: 1
stderr: 密钥坞启动失败: 数据目录不可写: <root>/data（创建失败: mkdir <root>: not a directory；
        请执行 chown -R 10001:10001 <root>）
```

## 4. 统计

| 项 | 结果 |
|---|---|
| 被测 Go 模块首次编译通过数 / 总数 | 1 / 1（`keydock`，含全部子包） |
| 测试 Go 模块编译 / vet | 1 / 1 通过 |
| `test_codebuddy/js` 通过数 / 总数 | **43 / 43** |
| `test_codebuddy/go` 通过数 / 总数 | **40 / 40** |
| 跳过（skip） | 0 |
| 实现缺陷（代码错） | **0** |
| 测试侧缺陷（已修正） | 1（见 5.1 D-01） |

JS 用例分布：T01 4、T02 12、T03 16、T04 6、T05 5。  
Go 用例分布：阶段 0 回归 29、阶段 1 新增/补强 11。

## 5. 缺陷单与问题

### 5.1 缺陷单

| 编号 | 用例 | 现象 | 期望 | 初步判断 |
|---|---|---|---|---|
| D-01 | S1-T01 V2 | 初次运行 `JSON.parse` 报 `Unexpected non-whitespace character after JSON at position 1`；V2 交叉用例 `unwrapVK` 报 `密文不是合法 JSON` | 接口第 1 节规定 `_test.encWithIV(key, plain, iv, aad)` 返回「密文 hex」（密文+tag，共 96 个 hex 字符），测试应直接比对 hex，并自行包装成 `{v,iv,ct}` 后再调用 `unwrapVK` | **测试错**（已修正，非实现缺陷） |

> 除 D-01 外，本轮未发现实现缺陷。所有 S1-T01～S1-T06 用例及补充用例均通过。

### 5.2 问题：现象 / 根因 / 处理

1. **`node --test test_codebuddy/js/` 未执行任何用例**
   - 现象：`node --test test_codebuddy/js/` 报 `not ok 1 - test_codebuddy/js`，退出码 1，0 个用例。
   - 根因：本机 Node v22.23.2 把目录参数按 CommonJS 目录模块解析，不递归扫描 `*.test.js`；与编码报告 5.1 的现象相同。
   - 处理：新增 `test_codebuddy/js/index.js` 显式 `require` 5 个测试文件。目录参数与 glob 参数现在都是 43/43。

2. **V2 测试向量用例误判测试钩子返回值**
   - 现象：见 D-01。
   - 根因：测试按「密文 JSON 字符串」解析 `_test.encWithIV` 返回值，接口实际规定为密文 hex。
   - 处理：改为直接与独立计算的 48 字节密文 hex 比对；交叉用例把 hex 包装成标准密文 JSON 后再 `unwrapVK`。实现输出与独立复算一致，说明实现正确。

3. **未发现实现缺陷**
   - 说明：`decItem` 对非法 Base64 返回 `DECRYPT_FAILED`（而非 `BAD_BASE64`）、`v=2`/`v="abc"` 返回 `BAD_VERSION`，均在接口允许范围内；`baseDomain` 对非法主机 `foo..com` 返回 `.com` 属接口未规定的边缘输入，未计入缺陷（见第 7 节疑问 3）。

## 6. 需要确认的系统改动

无。

## 7. 疑问

1. **`decItem` 内部 Base64 解码失败的 `code` 口径**：接口只规定 `b64decode` 非法输入抛 `BAD_BASE64`，未规定 `decItem` 包装后的 code；实现返回 `DECRYPT_FAILED`。测试同时接受 `BAD_BASE64` / `DECRYPT_FAILED`。建议确认是否统一为 `DECRYPT_FAILED`（更不易泄露内部细节）。
2. **`_test.encWithIV` 的返回形态**：已按接口「密文 hex」断言并通过。是否还需要它同时返回 `{v,iv,ct}` 以便直接对照 V2 的完整向量？当前实现与 `test/crypto.vectors.json` 的 `V2.cipherHex` 一致，无需改动。
3. **psl 非法主机输入**：接口只要求空串/非字符串抛 `BAD_HOST`。实测 `baseDomain('foo..com')` → `.com`、`baseDomain('[::1].')` → `BAD_HOST`、`baseDomain('  taobao.com  ')` → `taobao.com`。这些边缘输入未在接口中规定，本轮未断言；如需严格拒绝畸形主机，请补充规则后加测。
4. **`/test/*` 的页面来源**：接口未规定从运行目录还是可执行文件相邻目录查找 `test/`。本测试把二进制与自造的 `test/crypto.test.html` 放在同一临时目录并以该目录为工作目录，两种查找方式均可命中，未绑定具体实现。验收时请确认启动方式。
5. **浏览器实测（验收清单第 4 条）**：真实 Edge 打开测试页由 AWS Quick/用户执行，本轮未运行；JS 侧已由 43 条 Node 用例覆盖同一批密码学与 psl 断言。
6. **`SUFFIXES` 只读语义**：接口写「只读」，实现为 `Object.isFrozen === true`，测试按冻结断言。若后续改为返回副本而非冻结数组，请告知。
