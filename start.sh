#!/usr/bin/env bash
# Anima launcher for macOS / Linux (mirrors start.bat).
set -euo pipefail
cd "$(dirname "$0")"

# ---- find uv (https://docs.astral.sh/uv/) ----
if command -v uv >/dev/null 2>&1; then
  UV=uv
elif [ -x "$HOME/.local/bin/uv" ]; then
  UV="$HOME/.local/bin/uv"
elif [ -x "$HOME/.cargo/bin/uv" ]; then
  UV="$HOME/.cargo/bin/uv"
else
  echo "没有找到 uv。请先安装 uv：https://docs.astral.sh/uv/getting-started/installation/" >&2
  echo "安装后重新运行 ./start.sh。" >&2
  exit 1
fi

# ---- build the WebUI if it is missing or older than its sources (e.g. after an update) ----
BUILT="src/anima/server/webui/index.html"
NEED_BUILD=1
if [ -f "$BUILT" ]; then
  if [ -z "$(find webui/src webui/index.html webui/package.json webui/vite.config.ts -type f -newer "$BUILT" 2>/dev/null | head -n 1)" ]; then
    NEED_BUILD=0
  fi
fi
if [ "$NEED_BUILD" = "1" ]; then
  if command -v npm >/dev/null 2>&1; then
    echo "正在构建 WebUI……"
    (cd webui && npm install --no-audit --no-fund && npm run build) \
      || echo "WebUI 构建失败，服务仍会启动，但界面可能缺失或是旧版。" >&2
  else
    echo "WebUI 尚未构建或不是最新，且没有找到 Node.js。服务仍会启动，但界面可能缺失或是旧版。" >&2
  fi
fi

OPEN=(--open)
if [ "${ANIMA_NO_BROWSER:-}" = "1" ]; then
  OPEN=()
fi
echo "正在启动 Anima……（按 Ctrl+C 停止服务）"
exec "$UV" run --extra server anima serve ${OPEN[@]+"${OPEN[@]}"} "$@"
