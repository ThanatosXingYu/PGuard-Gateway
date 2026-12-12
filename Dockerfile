FROM node:22-alpine@sha256:2dcba0c1231f6aeb65339ab6c76a46f4c1e5f697de5a48243abdcbf50edbc498 AS frontend-build
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ARG NPM_CONFIG_REGISTRY=https://registry.npmjs.org
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --registry "$NPM_CONFIG_REGISTRY"
COPY frontend/ ./
RUN npm run build

FROM nginxinc/nginx-unprivileged:1.27-alpine@sha256:65e3e85dbaed8ba248841d9d58a899b6197106c23cb0ff1a132b7bfe0547e4c0 AS console
COPY deploy/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=frontend-build /app/frontend/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=20s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O - http://127.0.0.1:8080/ >/dev/null || exit 1

FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34 AS python-base
ARG HTTP_PROXY
ARG HTTPS_PROXY
ARG NO_PROXY
ARG PIP_INDEX_URL=https://pypi.org/simple
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    PIP_NO_CACHE_DIR=1
WORKDIR /app
COPY requirements.lock ./
RUN pip install --index-url "$PIP_INDEX_URL" --require-hashes -r requirements.lock
COPY backend ./backend
COPY configs ./configs
COPY data ./data
COPY scripts ./scripts
COPY README.md README.en.md LICENSE .env.example ./
RUN useradd --create-home --uid 10001 pguard \
    && mkdir -p /app/temp /data /models \
    && chown -R pguard:pguard /app /data /models

FROM python-base AS gateway
USER pguard
EXPOSE 8000
HEALTHCHECK --interval=20s --timeout=5s --start-period=20s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)" || exit 1
CMD ["python", "-m", "uvicorn", "app.main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "8000"]

FROM python-base AS guard
ARG PIP_INDEX_URL=https://pypi.org/simple
USER root
COPY requirements-guard.lock ./
RUN pip install --index-url "$PIP_INDEX_URL" --require-hashes -r requirements-guard.lock \
    && chown pguard:pguard /app/requirements-guard.lock
USER pguard
ENV PGUARD_GUARD_CONFIG=/app/configs/guard.yaml \
    PGUARD_GUARD_MODEL_DIR=/models/qwen3guard-stream-0.6b
EXPOSE 8010
HEALTHCHECK --interval=20s --timeout=5s --start-period=40s --retries=5 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8010/health', timeout=3)" || exit 1
CMD ["python", "-m", "uvicorn", "guard_worker.main:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "8010"]

