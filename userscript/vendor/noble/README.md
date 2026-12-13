# vendor/noble

油猴脚本专用的纯 JS 加密库打包副本。**不要手改 `noble.bundle.js`。**

| 项 | 值 |
|---|---|
| 来源 | `@noble/hashes@1.8.0`（pbkdf2、sha2、hkdf、hmac）+ `@noble/ciphers@1.3.0`（aes/gcm） |
| 上游 | https://github.com/paulmillr/noble-hashes 、https://github.com/paulmillr/noble-ciphers |
| 许可证 | MIT，见同目录 `LICENSE-hashes.txt`、`LICENSE-ciphers.txt` |
| 产物 | `noble.bundle.js`：esbuild IIFE 单文件，全局名 `KDNoble`，未压缩源码、已 minify |
| 用途 | HTTP 页面没有 `crypto.subtle` 时，为脚本提供 PBKDF2 / HKDF / AES-256-GCM |

重新生成（版本变更时）：

```bash
npm install --no-audit --no-fund @noble/hashes@1.8.0 @noble/ciphers@1.3.0 esbuild@0.24.2
# entry.js 内容：
#   export { pbkdf2 } from '@noble/hashes/pbkdf2';
#   export { sha256 } from '@noble/hashes/sha2';
#   export { hkdf } from '@noble/hashes/hkdf';
#   export { hmac } from '@noble/hashes/hmac';
#   export { gcm } from '@noble/ciphers/aes';
./node_modules/.bin/esbuild entry.js --bundle --format=iife --global-name=KDNoble \
  --minify --target=es2020 --legal-comments=none \
  --banner:js='/*! KDNoble bundle | @noble/hashes 1.8.0 & @noble/ciphers 1.3.0 | MIT License */' \
  --outfile=noble.bundle.js
```

生成后必须重跑 `bash scripts/gen_userscript.sh` 并在浏览器里复测（`node --test test/` 会校验与原生后端逐字节一致）。
