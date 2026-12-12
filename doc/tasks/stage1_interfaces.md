# 阶段 1 接口约定（编码与测试共同依据）

> 加密参数以 `doc/PROJECT.md` 第 3 节为准；本文件给出精确签名与格式。签名变更须经 AWS Quick 确认。

## 0. 模块形式（crypto.js / psl.js 共同）

- 纯 ES2020，无 `import`/`export`、无第三方依赖，只用 `globalThis.crypto`（Web Crypto）、`TextEncoder`/`TextDecoder`、`btoa`/`atob`（Node 中用 `Buffer` 兜底）。
- 文件形态（UMD 风格），保证同一份文件可被：①管理后台 `<script>` 加载；②油猴脚本构建时直接拼接；③Node 18+ `require()` 测试：
  ```js
  (function (root) { 'use strict'; const api = { /* ... */ };
    root.KDCrypto = api;                       // psl.js 为 root.KDPsl
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
  })(typeof globalThis !== 'undefined' ? globalThis : this);
  ```
- 所有异步函数返回 Promise；参数非法抛 `KDError`（`err.name === 'KDError'`，`err.code` 取值见各函数）。

## 1. `app/web/shared/crypto.js` → `KDCrypto`

常量（只读，测试会断言）：
```
KDF_ITER = 600000          SALT_LEN = 16       IV_LEN = 12
INFO_AUTH = "keydock-auth-v1"     INFO_WRAP = "keydock-wrap-v1"
RK_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"   // 32 个字符，去掉 0 O 1 I
RK_GROUPS = 6   RK_GROUP_LEN = 5                    // 30 字符 = 150 位
CIPHER_VERSION = 1
```

| 函数 | 说明 |
|---|---|
| `randomBytes(n) → Uint8Array` | `crypto.getRandomValues` |
| `b64encode(u8) → string` / `b64decode(s) → Uint8Array` | 标准 Base64（带 `=`）；非法输入抛 `code="BAD_BASE64"` |
| `async deriveMaster(password, salt, iter=KDF_ITER) → MasterKey` | `password` 为字符串，先 `normalize('NFC')` 再 UTF-8；PBKDF2-HMAC-SHA256 输出 32 字节，导入为 **不可导出** 的 HKDF 基键。`password` 为空串抛 `code="EMPTY_PASSWORD"`；`salt` 长度不为 16 抛 `code="BAD_SALT"`；`iter < 100000` 抛 `code="BAD_ITER"`（测试可用 100000 加速） |
| `async deriveAuth(mk) → Uint8Array(32)` | HKDF-SHA256，salt 为 32 字节全 0，info=`INFO_AUTH`，输出 32 字节 |
| `async deriveWrapKey(mk) → CryptoKey` | HKDF-SHA256，同 salt，info=`INFO_WRAP`，得到 AES-GCM 256 **不可导出** 键 |
| `async newVaultKey() → CryptoKey` | 随机 AES-GCM 256，**可导出**（包装需要） |
| `async wrapVK(wk, vk) → string` | 导出 vk 原始 32 字节，用 wk AES-GCM 加密，AAD=`"keydock-vk"`；返回密文格式 JSON 字符串（见下） |
| `async unwrapVK(wk, s) → CryptoKey` | 逆过程；密钥错或被篡改抛 `code="DECRYPT_FAILED"` |
| `async encItem(vk, obj, aad) → string` | `JSON.stringify(obj)` → UTF-8 → AES-GCM，随机 12 字节 IV，AAD=`aad`（字符串，UTF-8）；返回密文格式 |
| `async decItem(vk, s, aad) → object` | 逆过程；AAD 不符、IV/密文被改、版本不符均抛 `code="DECRYPT_FAILED"`（版本不符可为 `code="BAD_VERSION"`） |
| `itemAAD(id, rev) → string` | 返回 `id + ":" + rev` |
| `newRecoveryKey() → string` | 30 个 `RK_ALPHABET` 字符，均匀随机（拒绝采样或取 5 位），格式 `XXXXX-XXXXX-XXXXX-XXXXX-XXXXX-XXXXX` |
| `parseRecoveryKey(s) → string` | 容错：去掉空格、`-`、换行，转大写，把 `O→0` 不做替换而是**报错**；结果须为 30 个合法字符，返回规范格式（带 5 个 `-`）；否则抛 `code="BAD_RECOVERY_KEY"` |
| `async deriveFromRecovery(rk, salt, iter=KDF_ITER) → MasterKey` | 对 `parseRecoveryKey(rk)` 的规范格式字符串调用 `deriveMaster` 同样流程 |
| `bytesEqual(a, b) → boolean` | 常数时间比较 |

**密文格式**（字符串化 JSON，键顺序固定为 v、iv、ct）：
```json
{"v":1,"iv":"<base64 12 字节>","ct":"<base64 密文+16 字节 tag>"}
```

**固定测试向量**（编码 Agent 必须在 `test/crypto.vectors.json` 中提供，由 Node 运行生成后**人工不可改**；测试 Agent 独立用 Node 内置 `crypto.pbkdf2Sync` / `hkdfSync` 计算对照）：
- V1：password=`"KeyDock-Test-2026"`，salt=16 字节 `0x00..0x0f`，iter=100000 → `deriveAuth` 输出（hex）
- V2：同 V1 的 mk，`deriveWrapKey` 后对 VK 原始字节 `0x20..0x3f`、IV `0x40..0x4b` 加密（需提供内部可注入 IV 的测试钩子 `KDCrypto._test.encWithIV(key, plain, iv, aad)`，仅供测试）→ 密文 hex
- V3：password=`"密钥坞🔑"`（含中文和 emoji，NFC），其余同 V1 → `deriveAuth` 输出

## 2. `app/web/shared/psl.js` → `KDPsl`

| 函数 | 说明 |
|---|---|
| `baseDomain(host) → string` | 输入主机名（可带端口，可大小写混合，可带结尾 `.`）；输出小写、无端口的「主域名」。IPv4、IPv6（含 `[::1]`）、`localhost`、单标签主机名原样返回（去端口、小写）。其余按内置公共后缀表取「后缀 + 1 级」 |
| `isIP(host) → boolean` | IPv4 / IPv6 |
| `SUFFIXES` | 内置后缀数组（只读）。至少包含：所有通用顶级域（com net org info biz xyz top io dev app cn ...）、`com.cn net.cn org.cn gov.cn edu.cn ac.cn` 及 34 个省级 `xx.cn`（如 `bj.cn sh.cn gd.cn`）、`com.hk com.tw co.jp co.uk org.uk ac.uk com.au co.kr com.sg`、`github.io gitee.io vercel.app netlify.app pages.dev`。来源：Mozilla PSL 精简，文件头注明来源与 MPL-2.0 许可 |

必须满足的样例（测试会逐条断言）：

| 输入 | 输出 |
|---|---|
| `login.taobao.com` | `taobao.com` |
| `WWW.TaoBao.COM.` | `taobao.com` |
| `passport.jd.com:443` | `jd.com` |
| `a.com.cn` / `b.com.cn` | `a.com.cn` / `b.com.cn` |
| `x.y.gov.cn` | `y.gov.cn` |
| `mylxnet.github.io` | `mylxnet.github.io` |
| `nas.example.com:5667` | `3222094.xyz` |
| `192.168.1.1:8080` | `192.168.1.1` |
| `[240e:335::a784]:10086` | `240e:335::a784` |
| `localhost:18090` | `localhost` |
| `nas` | `nas` |
| `com.cn`（本身是后缀） | `com.cn` |
| 空串 / 非字符串 | 抛 `KDError` `code="BAD_HOST"` |

## 3. Go 侧修改

### 3.1 `keydock/internal/userscript`
```go
// Raw 返回打包进二进制的探针/正式脚本模板（go:embed，来自 userscript/ 构建拷贝或 app 内的 embed 目录）。
func Raw() []byte
func Render(raw []byte, publicURL, version string) []byte   // 保持阶段 0 行为
```
删除运行时读磁盘的 `Find()`；`main` 启动时若 `len(Raw()) == 0` 则退出码非 0，stderr 含「油猴脚本未打包」。
> embed 只能引用 `app/` 目录内文件：构建时由 `scripts/gen_userscript.sh` 把 `userscript/probe.user.js` 拷贝到 `app/internal/userscript/embed/probe.user.js`（该拷贝**入库**，并在文件头注明「由 gen_userscript.sh 生成，勿手改」），`scripts/build.sh` 先执行它。测试会断言两者内容一致。

### 3.2 `keydock/internal/store` 新增
```go
// CheckWritable 在 dir 下创建并删除探测文件 .kd_write_test；失败返回 ErrNotWritable 包装（含目录路径）。
func CheckWritable(dir string) error
var ErrNotWritable = errors.New("store: directory not writable")
```
`main` 在 `store.Open` 前对 `cfg.DataDir()`（不存在先创建）调用；失败时退出码非 0，stderr 含目录路径和提示 `chown -R 10001:10001 <根目录>`。

### 3.3 `GET /shared/crypto.js`、`GET /shared/psl.js`
由 `Web` 文件系统提供，`Content-Type: application/javascript; charset=utf-8`，带阶段 0 的安全头。
