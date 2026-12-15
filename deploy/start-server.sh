#!/bin/sh
# Run from a terminal on the host. The one-time code belongs only to this operator.
set -eu
cd "$(dirname "$0")/.."
if ! docker compose version >/dev/null 2>&1; then
    echo "需要 Docker Engine 和 Docker Compose v2。请查看随包服务器说明。" >&2
    exit 1
fi
if ! docker info >/dev/null 2>&1; then
    echo '暂时无法连接 Docker。请确认引擎已启动，当前用户有访问权限。' >&2
    exit 1
fi
if [ -f deploy/image-id.txt ]; then
    expected=$(cat deploy/image-id.txt)
    image=$(docker compose config --images)
    case "$image" in
        anima-local:*-amd64-*) ;;
        *) echo '部署清单与离线包不一致，已停止。' >&2; exit 1 ;;
    esac
    target=$(docker info --format '{{.OSType}}/{{.Architecture}}')
    if [ "$target" != "linux/x86_64" ] && [ "$target" != "linux/amd64" ]; then
        echo '这个离线包适用 Linux x86-64。其他架构请参考源码包说明。' >&2
        exit 1
    fi
    if ! command -v sha256sum >/dev/null 2>&1 || ! sha256sum -c image.tar.sha256; then
        echo '无法核对镜像，未启动。请检查 sha256sum 和完整的解压文件。' >&2
        exit 1
    fi
    if docker image inspect "$image" >/dev/null 2>&1; then
        if [ "$(docker image inspect --format '{{.Id}}' "$image")" != "$expected" ]; then
            echo '本机同名镜像内容不同，已保留原镜像并停止。请核对来源。' >&2
            exit 1
        fi
    else
        docker image load --input image.tar
        if [ "$(docker image inspect --format '{{.Id}}' "$expected")" != "$expected" ]; then
            echo '导入的镜像 ID 不正确。' >&2
            exit 1
        fi
        docker image tag "$expected" "$image"
    fi
    if [ "$(docker image inspect --format '{{.Id}}' "$image")" != "$expected" ]; then
        echo '镜像版本与部署包不一致，未启动。请核对下载来源和校验文件。' >&2
        exit 1
    fi
    if [ "${1:-}" = "--load-only" ]; then
        echo '离线镜像已就绪，尚未启动服务。'
        exit 0
    fi
    docker compose up -d --no-build --pull never --wait
elif [ "${1:-}" = "--load-only" ]; then
    docker compose build
    exit 0
else
    docker compose up -d --build --wait
fi
printf '\nAnima 已就绪。服务器本机地址为 http://127.0.0.1:%s/\n' "${ANIMA_PORT:-8730}"
echo '异地访问请使用 SSH 隧道或已经配置好的 HTTPS 域名。'
if [ -t 1 ] && [ -t 0 ]; then
    docker compose exec anima pair
else
    echo '请在服务器终端执行 docker compose exec anima pair 获取配对码。'
fi
