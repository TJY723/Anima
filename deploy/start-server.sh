#!/bin/sh
# Run from a terminal on the host. The one-time code belongs only to this operator.
set -eu
cd "$(dirname "$0")/.."
if ! docker compose version >/dev/null 2>&1; then
    echo "需要 Docker Engine 和 Docker Compose v2。请查看 docs/product/server.md。" >&2
    exit 1
fi
docker compose up -d --build --wait
printf '\nAnima 已就绪。服务器本机地址为 http://127.0.0.1:%s/\n' "${ANIMA_PORT:-8730}"
echo '异地访问请使用 SSH 隧道或已经配置好的 HTTPS 域名。'
if [ -t 1 ] && [ -t 0 ]; then
    docker compose exec anima pair
else
    echo '请在服务器终端执行 docker compose exec anima pair 获取配对码。'
fi
