# 密钥坞 KeyDock 多阶段构建：构建阶段使用 Go 官方镜像，运行阶段使用 scratch。
# 说明：本机环境访问 goproxy.cn 时存在 TLS 证书域名不匹配，构建时可覆盖 GOPROXY：
#   docker build --build-arg GOPROXY=https://proxy.golang.org,direct ...
ARG GOPROXY=https://goproxy.cn,direct

FROM golang:1.22 AS build
ARG GOPROXY
ENV GOPROXY=${GOPROXY} \
    CGO_ENABLED=0 \
    GOOS=linux \
    GOARCH=amd64

WORKDIR /src

# 先拷贝依赖清单，利用 Docker 层缓存。
COPY app/go.mod app/go.sum ./
RUN go mod download

COPY app/ ./
COPY VERSION ./VERSION
COPY userscript/ ./userscript/

RUN go build -trimpath -ldflags "-s -w -X main.version=$(cat VERSION)" -o /out/keydock ./cmd/keydock

FROM scratch

# CA 证书与上海时区数据（PROJECT.md 第 12 节）。
COPY --from=build /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
COPY --from=build /usr/share/zoneinfo/Asia/Shanghai /usr/share/zoneinfo/Asia/Shanghai

COPY --from=build /out/keydock /keydock
COPY --from=build /src/userscript/probe.user.js /usr/share/keydock/probe.user.js

EXPOSE 10086

# 时区（PROJECT.md 第 10 节），日志按 Asia/Shanghai 输出。
ENV TZ=Asia/Shanghai

# 非 root 运行；部署时需保证挂载的 /kd 目录对该 UID 可写。
USER 10001:10001

ENTRYPOINT ["/keydock"]
