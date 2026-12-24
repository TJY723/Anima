FROM node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS ui
WORKDIR /build/webui
COPY webui/package.json webui/package-lock.json ./
RUN npm ci
# Preserve notices for the third-party browser assets that actually ship.
RUN node --input-type=commonjs <<'JS'
const fs = require('node:fs')
for (const [name, spec] of Object.entries(require('./package-lock.json').packages)) {
  if (!name.startsWith('node_modules/') || spec.dev || name.includes('..') || !fs.existsSync(name)) continue
  for (const file of fs.readdirSync(name)) {
    if (!/^(licen[cs]e|notice|ofl|copying)([.-]|$)/i.test(file)) continue
    if (!fs.statSync(name + '/' + file).isFile()) continue
    const dest = '/notices/' + name.slice(13)
    fs.mkdirSync(dest, {recursive:true})
    fs.copyFileSync(name + '/' + file, dest + '/' + file)
  }
}
JS
COPY webui/ ./
RUN npm run build

FROM ghcr.io/astral-sh/uv:0.12.23@sha256:61d393e44e249f2e4b526b6c7ddcecce245946826e608e11c93ad4f5bba55b21 AS uv
FROM python:3.12-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64 AS base
FROM base AS deps
COPY --from=uv /uv /usr/local/bin/uv
WORKDIR /opt/anima
COPY pyproject.toml uv.lock README.md ./
RUN uv sync --locked --no-dev --no-install-project --extra server --no-build

# Build the exact same dependency-free, allowlisted archive as the desktop.
FROM base AS dsh
WORKDIR /build
COPY adapters/dsh/ ./adapter/
COPY src/anima/server/dsh_package.py ./
RUN python -I -B dsh_package.py adapter /plugin

FROM base AS production
LABEL org.opencontainers.image.title="Anima" org.opencontainers.image.licenses="Apache-2.0"
ENV PATH="/opt/anima/.venv/bin:$PATH" PYTHONPATH="/opt/anima" \
    PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUTF8=1 HOME=/tmp ANIMA_DATA=/data/library
WORKDIR /opt/anima
RUN mkdir /data /run/anima && chown 10001:10001 /data /run/anima && chmod 700 /data /run/anima
COPY --from=deps /opt/anima/.venv ./.venv
COPY src/anima/ ./anima/
COPY --from=dsh /plugin/*.tgz ./anima/server/
COPY adapters/astrbot/astrbot_plugin_anima/ ./anima/server/astrbot_sources/
COPY --from=ui /build/src/anima/server/webui ./anima/server/webui
COPY --from=ui /notices ./licenses/web
COPY LICENSE NOTICE.md ./
COPY LICENSES/ ./LICENSES/
COPY deploy/container.py ./
COPY --chmod=755 deploy/pair.py /usr/local/bin/pair
COPY --chmod=755 deploy/restore.py /usr/local/bin/restore-anima
USER 10001:10001
EXPOSE 8730
HEALTHCHECK --interval=20s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "from urllib.request import urlopen; import json; assert json.load(urlopen('http://127.0.0.1:8730/api/health', timeout=3))['remote_mode']"]
CMD ["python","/opt/anima/container.py"]
