# 密钥坞 KeyDock 部署手册

> 版本：v1.6.1 · by Mr lin
> 适用：飞牛 fnOS（x86_64）或任何支持 Docker 的 Linux；镜像为 `linux/amd64` 单二进制，基于 `scratch`，以 UID 10001 非 root 运行。

部署目标是：一个 HTTPS 服务（默认端口 10086），管理后台与脚本分发都由它提供；数据只存在挂载目录里，容器可随时重建。

> **访问控制（v1.6.1 起）**：启用内网通道时，**公网监听端口（容器 10086 / 宿主机 10000）始终只提供脚本与脚本 API**，管理后台页面、静态资源与管理类接口（初始化、恢复、改主密码、设备、备份、历史恢复等）在该端口上一律 403，即使来源 IP 被端口映射或反向代理改写成私网地址也无效；**管理后台只在内网监听端口（容器 10087 / 宿主机如 20000）提供**，供家里局域网访问。外网仅保留公网版油猴脚本所需的状态、登录、令牌刷新、同步（仅密文）与离线补传接口。未启用内网通道时退回按 TCP 源地址（RFC1918 私网/回环，不信任 `X-Forwarded-For`）限制后台。首次初始化与后台管理请用内网地址（见第 6 节）。

## 1. 前提

- 一台常开的 NAS 或 Linux 主机，能运行 Docker / Docker Compose。
- 一个域名，解析到这台主机（IPv4 或 IPv6 均可），并有一张覆盖该域名的证书。
- 放行对外端口（示例宿主机 `10000/tcp`，映射到容器 `10086`）：NAS 本机防火墙、路由器端口映射、IPv6 防火墙都要放行；内网通道的 `10087` 只需局域网内可达，**不要**在路由器上做外网映射。
- 客户端浏览器已信任该证书（否则后台打不开、脚本也连不上接口）。

## 2. 目录与权限

建议两个宿主机目录：

| 用途 | 容器内路径 | 权限 |
|---|---|---|
| 数据（库、日志、备份） | `/kd` | 读写，属主必须是 `10001:10001` |
| 证书 | `/certs` | 只读，文件对 UID 10001 可读 |

```bash
# 以飞牛常见路径为例，按实际卷名调整
mkdir -p /vol1/1000/docker/keydock /vol1/1000/docker/keydock-certs
chown -R 10001:10001 /vol1/1000/docker/keydock
chmod 755 /vol1/1000/docker/keydock-certs
chmod 644 /vol1/1000/docker/keydock-certs/fullchain.pem /vol1/1000/docker/keydock-certs/privkey.pem
```

容器内目录布局（由程序自动创建）：

```
/kd/
├── data/
│   ├── keydock.db          密码库（SQLite，WAL）
│   ├── keydock.db-wal
│   ├── keydock.db-shm
│   └── logs/keydock-YYYY-MM-DD.log    按天滚动，保留 14 天
└── backup/                 默认备份目录（可在设置页改为 /kd 下其它子目录）
```

权限不对时容器会直接退出并打印「数据目录不可写……请执行 chown -R 10001:10001」，不会带病运行。

## 3. 证书

- 需要证书链 `fullchain.pem` 与私钥 `privkey.pem` 两个文件，默认路径 `/certs/fullchain.pem`、`/certs/privkey.pem`（可用 `KD_CERT` / `KD_KEY` 改）。
- 服务只提供 HTTPS，证书缺失、不可读或公私钥不配对时拒绝启动，不会降级为 HTTP。
- 证书热加载：每 `KD_CERT_CHECK`（默认 6 小时）检查文件变化，续期后只需替换文件，无需重启容器。
- 证书的域名必须与 `KD_PUBLIC_URL` 的主机名一致，否则脚本请求会被证书校验拦下。

## 4. 环境变量

| 变量 | 默认值 | 说明 |
|---|---|---|
| `KD_ROOT` | `/kd` | 根目录，库、日志、备份都在其下 |
| `KD_LISTEN` | `:10086` | 容器内 HTTPS 监听地址 |
| `KD_CERT` | `/certs/fullchain.pem` | 证书链路径 |
| `KD_KEY` | `/certs/privkey.pem` | 私钥路径 |
| `KD_PUBLIC_URL` | 开发期示例域名 | 对外访问地址（含 scheme 与端口），脚本注入与 `@connect` 用它；**部署时必须显式设置** |
| `KD_LOG_LEVEL` | `INFO` | `DEBUG` / `INFO` / `WARN` / `ERROR`，非法值拒绝启动 |
| `KD_CERT_CHECK` | `6h` | 证书检查间隔，必须大于 0 |
| `KD_TOKEN_TTL` | `168h` | 公网来源令牌有效期，必须不小于 `1m` |
| `KD_LAN_LISTEN` | 不设置 | 内网 http 监听地址（如 `:10087`，**必须与 `KD_LISTEN` 不同**）；为空表示不启用内网免密通道 |
| `KD_LAN_TTL` | `2160h` | 内网来源令牌有效期（90 天），必须不小于 `1m` |
| `KD_LAN_DOWNLOAD_ONLY_PRIVATE` | `1` | 内网版脚本是否只允许私网来源下载；只接受空、`0`、`1` |
| `KD_TEST_PAGES` | 不设置 | 只接受空、`0`、`1`；`1` 时挂载 `/test/*`，**正式部署保持关闭** |
| `TZ` | `Asia/Shanghai` | 时区，影响日志与备份调度时间 |

## 5. 启动容器

部署文件位于仓库 `deploy/` 目录（`deploy/compose.yaml`、`deploy/Dockerfile`）。示例内容如下，按实际路径与域名修改 `deploy/compose.yaml` 后，在仓库根目录执行 `docker compose -f deploy/compose.yaml up -d`（示例中挂载源路径按 `deploy/` 目录书写：`../keydock-data`、`../certs/...` 即仓库根目录下）。下文 `docker compose` 命令若在仓库根目录执行，请加 `-f deploy/compose.yaml`。

```yaml
services:
  keydock:
    image: registry.cn-hangzhou.aliyuncs.com/mylxnet/keydock:v1.2.0   # 自建镜像可改为 keydock:v1.2.0
    container_name: keydock
    platform: linux/amd64
    restart: unless-stopped
    environment:
      TZ: Asia/Shanghai
      KD_ROOT: /kd
      # 外网 HTTPS：容器内固定 10086，由 ports 映射到宿主机的对外端口
      KD_LISTEN: ":10086"
      # 内网 HTTP：必须与 10086 不同；访问地址 http://<NAS 局域网 IP>:10087
      KD_LAN_LISTEN: ":10087"
      # 换成你真实使用的访问地址（含端口），决定脚本里注入的接口地址与 @connect
      KD_PUBLIC_URL: "https://<你的NAS域名>:10000"
      KD_CERT: /certs/fullchain.pem
      KD_KEY: /certs/privkey.pem
      KD_LOG_LEVEL: INFO
      # 可选：内网令牌有效期（默认 2160h = 90 天）、内网版脚本仅私网可下载（默认 1）
      # KD_LAN_TTL: "2160h"
      # KD_LAN_DOWNLOAD_ONLY_PRIVATE: "1"
    ports:
      - "10000:10086"   # 外网：宿主机 10000 -> 容器 10086
      - "10087:10087"   # 内网 http：左右两侧都写 10087
    volumes:
      - type: bind
        source: ./keydock-data
        target: /kd
        bind:
          create_host_path: false
      - type: bind
        source: ./certs/fullchain.pem
        target: /certs/fullchain.pem
        read_only: true
        bind:
          create_host_path: false
      - type: bind
        source: ./certs/privkey.pem
        target: /certs/privkey.pem
        read_only: true
        bind:
          create_host_path: false
```

上面这份全部是写死的值，**不需要 `.env`**。只有你想用 `${变量}` 写法时才需要在 compose 同目录建 `.env`（属可选），可填的键是 `KD_PUBLIC_URL`、`KEYDOCK_PORT`（宿主机对外端口）、`KEYDOCK_LAN_PORT`（宿主机内网端口）、`KEYDOCK_CERT_DIR`。

```bash
docker compose up -d
docker compose logs -f keydock
```

注意：内网通道是**独立监听**，`KD_LAN_LISTEN` 的端口必须与 `KD_LISTEN` 不同——同一个端口不能同时承载 HTTPS 与 HTTP（容器内 HTTPS 已占用 10086，再监听 `:10086` 会因端口被占而启动失败）。因此要多映射一条 `10087:10087`，内网访问地址是 `http://<NAS 的内网 IP>:10087`。

不使用 compose 时等价命令：

```bash
docker run -d --name keydock --restart unless-stopped --platform linux/amd64 \
  -e TZ=Asia/Shanghai -e KD_ROOT=/kd -e KD_PUBLIC_URL="https://<你的NAS域名>:10000" \
  -e KD_LAN_LISTEN=":10087" \
  -p 10000:10086 -p 10087:10087 \
  -v $(pwd)/keydock-data:/kd \
  -v $(pwd)/certs/fullchain.pem:/certs/fullchain.pem:ro \
  -v $(pwd)/certs/privkey.pem:/certs/privkey.pem:ro \
  registry.cn-hangzhou.aliyuncs.com/mylxnet/keydock:v1.2.0
```

启动成功的日志形如：

```
密钥坞启动: version=1.2.0 listen=:10086 root=/kd
内网通道已启用: listen=:10087 ttl=2160h0m0s（探测地址 http://192.168.1.10:10087，容器内可能不准；实际以下内网访问地址为准）
油猴脚本已打包: <字节数>
```

验证（在任何能访问该主机的机器上）：

```bash
curl -k https://<你的NAS域名>:10000/api/v1/status
# 期望：{"inited":false,...,"lan":{"enabled":true,...}}，初始化后 inited 变 true

curl -k https://<你的NAS域名>:10000/                 # 公网来源访问后台：期望 403「管理后台仅允许内网访问」
curl http://192.168.1.10:10087/api/v1/status        # 内网 http 通道
curl http://192.168.1.10:10087/                     # 内网来源访问后台：期望 200
curl http://192.168.1.10:10087/keydock.lan.user.js  # 内网版脚本（公网来源会 403）
```

## 6. 首次初始化

1. 在**内网**浏览器打开后台：启用内网通道时用 `http://<NAS的局域网IP>:10087`（本手册部署示例）；未启用时用内网可达的 HTTPS 地址。公网来源打开会返回 403，看不到后台页面。
2. 设置主密码（两次）。PBKDF2 迭代 60 万次，客户端上可能要一两秒。
3. 界面显示恢复密钥（30 个 Base32 字符，分 6 组 × 5 位）：**打印或抄写并离线保存**，勾选「我已离线保存」后才能继续（只显示这一次）。
4. 进入后台后在「导入」页导入 Edge 导出的 CSV，处理重复项，完成后删除本地 CSV。
5. 在「设置」页确认备份设置（默认每天 03:00、保留 30 份、目录 `/kd/backup`）。

主密码与恢复密钥都不经过网络传输：主密码只在本机派生密钥，服务端仅保存派生后的校验值与密文。

## 7. 客户端（油猴脚本）

1. 每台电脑安装 Tampermonkey（同一浏览器只保留一个脚本管理器，不要与暴力猴同时装同名脚本）。
2. 打开 `https://<你的NAS域名>:10000/keydock.user.js`，在脚本管理器里确认安装。
3. 打开任意网站的登录页，首次填写时输入主密码解锁；浏览器开着期间所有标签页与 iframe 共享解锁状态。
4. 升级脚本：服务端脚本内容带版本号，`VERSION` 升版并重新构建部署后，脚本管理器会通过 `/keydock.meta.js` 提示更新，覆盖安装即可。

脚本的接口地址与 `@connect` 域名由服务端按 `KD_PUBLIC_URL` 注入，因此改域名后需要重新安装一次脚本。

### 内网版脚本（v1.2.0，可选）

1. 容器设置了 `KD_LAN_LISTEN` 后，在**内网**打开 `http://<NAS的局域网IP>:10087`，顶栏会显示「内网免密模式」。
2. 进入「设置 → 油猴脚本」，点「安装内网版」；地址形如 `http://192.168.1.10:10087/keydock.lan.user.js`。
3. 内网版首次使用仍需输入一次主密码，之后令牌 90 天并自动续签，刷新、重开浏览器、重启 NAS 都不用再输。
4. 内网版与公网版**二选一安装**：两者都匹配所有网站，家里装内网版、公司装公网版；同时装会在同一页面跑两份脚本。
5. 想立刻让所有内网设备重新输主密码：设置页点「吊销内网会话」。
6. 只在可信网络启用：内网走 HTTP 明文，同网段可抓包；访客 Wi-Fi 环境请清空 `KD_LAN_LISTEN` 停用内网通道。

## 8. 升级与回滚

```bash
# 1) 升级前先做一次备份（后台「设置 → 立即备份」，或记录当前版本 tag）
# 2) 拉取新镜像并切换 tag
docker compose pull            # 或 docker pull <镜像>:<新版本>
# 3) 修改 compose 中的 image tag 后重建
docker compose up -d
# 4) 核对版本
docker compose logs --tail=20 keydock   # 应出现 密钥坞启动: version=<新版本>
```

- 数据在挂载目录，重建容器不影响。
- 数据库迁移在启动时自动执行，且只向前迁移。若需回滚到旧镜像，先用升级前的备份恢复数据，再切换旧 tag，否则旧版本可能因结构不识别而拒绝启动。
- 浏览器里的脚本会检测到新版本提示更新；管理后台版本号随镜像变化（页脚 `vX.Y.Z by Mr lin`）。

## 9. 备份、恢复与迁移

**备份**

- 后台「设置」页可立即备份、查看列表、下载 `.db` 文件；自动备份按设定频率执行，失败会在后台显示红色提醒并写日志。
- 备份文件名形如 `keydock-auto-20261214-030000.db`，类型包括 `auto`（自动）、`manual`（手动）、`pre_restore`（恢复前）、`pre_change`（修改主密码前）；只有 `auto` 会按保留份数清理。
- 备份内容本身是密文库，可以放心放到其它位置，但请与主密码分开保存。

**手工搬迁（换机器 / 换卷）**

```bash
docker compose stop keydock
# 停容器后整目录复制，包括 -wal / -shm
rsync -a /vol1/1000/docker/keydock/ /新的/数据目录/
docker compose start keydock
```

不要只复制 `keydock.db` 而漏掉 `-wal` / `-shm`，否则可能丢最近写入；更稳妥的方式是用后台备份产出的 `.db` 文件。

**恢复**

- 后台「设置 → 备份列表」选择一份恢复，或上传备份文件恢复。
- 流程：校验文件是 KeyDock 库且结构版本不高于当前 → 自动备份当前库（`pre_restore`）→ 原子替换 → 重新打开并做完整性检查 → 吊销所有令牌。
- 恢复失败会自动回滚到恢复前的库。
- 恢复后所有设备需用**该备份对应的主密码**重新解锁。

## 10. 日常运维

**日志**

```bash
docker compose logs -f keydock             # 标准输出
tail -f /vol1/1000/docker/keydock/data/logs/keydock-$(date +%F).log   # 当天文件日志，保留 14 天
```

日志不含请求体、令牌、密文；需要更详细时把 `KD_LOG_LEVEL` 调为 `DEBUG`，排查完改回。

**端口与连通性**

```bash
ss -tlnp | grep :10086                    # 宿主机是否已有监听
docker compose port keydock 10086         # 容器端口映射
```

**时间**

备份调度使用 `TZ` 指定的时区（默认 Asia/Shanghai）。宿主机时间漂移会让脚本提示「与服务端时间相差过大」，请开启 NTP。

**清理**

- 旧镜像可定期清理：`docker image prune`，或只保留最近 2–3 个 `keydock` 标签。
- 已删除账号在 90 天后由每日维护任务彻底清除（连同历史版本），无需手工清理。
- 日志按天滚动保留 14 天，自动清理。

## 11. 排障速查

| 现象 | 根因 | 处理 |
|---|---|---|
| 容器启动后马上退出，日志提示「数据目录不可写」 | 挂载目录属主不是 UID 10001 | `chown -R 10001:10001 <数据目录>` 后重启 |
| 启动报「证书路径 cert=… key=…」 | 证书/私钥路径不存在、不可读、公私钥不配对 | 核对挂载与 `KD_CERT`/`KD_KEY`，确认文件权限与配对 |
| 端口冲突启动失败 | 宿主已有服务占用 10086 | `ss -tlnp | grep :10086` 找到占用进程，改映射端口并同步改 `KD_PUBLIC_URL` |
| 浏览器提示证书不受信任 | 自签证书未导入 / 证书域名不符 | 导入信任，或换受信任且覆盖该域名的证书 |
| 能看到状态接口但脚本不工作 | `KD_PUBLIC_URL` 与浏览器地址不一致（scheme/域名/端口），或域名未在 `@connect` 内 | 改 `KD_PUBLIC_URL` 为实际访问地址并重建容器，重新安装脚本 |
| 每个标签页都要解锁 | 浏览器拦截跨站 cookie，服务端会话 cookie 未生效；或浏览器并未真正退出（Edge 启动增强常驻） | 放行该站点的 cookie；关闭浏览器启动增强后重试；安全不受影响 |
| 自动备份失败，后台红字提醒 | 备份目录不可写、磁盘满、目录被设为 `data` | 在设置页换回 `/kd` 下可写目录，检查磁盘与目录权限 |
| 启动报「数据库结构异常，请从备份恢复」 | 库损坏或迁移失败 | 从最近备份恢复（见第 9 节） |
| 脚本提示时间相差过大 | 客户端与 NAS 时钟偏差超过 5 分钟 | 两端开启 NTP 校时 |
| 断网时保存的账号没同步 | 离线解锁不带令牌，需重新登录才补传 | 联网后在岛内点「同步」按提示输一次主密码（或刷新页面重新解锁），补传完成后当前页面即可见 |
| 恢复备份后所有设备退出登录 | 恢复会吊销全部令牌 | 预期行为，用该备份对应的主密码重新解锁 |
| 页面出现「缺少加密束」 | 同时装了篡改猴与暴力猴的同名脚本，或脚本被部分注入 | 只保留一个脚本管理器，删除重复脚本后重装 |

## 12. 卸载

```bash
docker compose down            # 停止并删除容器
# 数据目录是否删除由你决定：里面是密文库、日志与备份
```

删除数据目录即删除密码库本体，操作前确认已有可用备份，并保留对应的主密码与恢复密钥。

---

v1.2.0 by Mr lin
