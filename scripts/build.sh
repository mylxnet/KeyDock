#!/usr/bin/env bash
# 阶段 2c 构建脚本：先跑测试，再构建本机二进制与 Docker 镜像。
set -eo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
OUT=${KEYDOCK_OUT:-$HOME/build/keydock/out}
IMAGE=${KEYDOCK_IMAGE:-keydock:dev-stage2c}

export GOPATH=${GOPATH:-$HOME/build/keydock/gopath}
export GOCACHE=${GOCACHE:-$HOME/build/keydock/gocache}
export GOPROXY=${GOPROXY:-https://goproxy.cn,direct}

VERSION=$(cat "$ROOT/VERSION")
mkdir -p "$OUT"

echo "==> 生成油猴脚本打包副本"
"$ROOT/scripts/gen_userscript.sh"

cd "$ROOT/app"
echo "==> go test ./..."
go test ./...

echo "==> go build (linux/amd64, CGO_ENABLED=0)"
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath \
  -ldflags "-s -w -X main.version=$VERSION" \
  -o "$OUT/keydock" ./cmd/keydock

cd "$ROOT"
echo "==> docker build --platform linux/amd64 -f deploy/Dockerfile -t $IMAGE ."
docker build --platform linux/amd64 --build-arg GOPROXY="$GOPROXY" -f deploy/Dockerfile -t "$IMAGE" .

echo "==> 完成：$OUT/keydock，镜像 $IMAGE"
