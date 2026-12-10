# QSO Log — 轻量的业余无线电通联日志（支持 arm64 / armv7 / x86_64，可运行在树莓派、NAS、普通电脑上）
FROM python:3.12-alpine

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATA_DIR=/data \
    PORT=8080 \
    TZ=UTC

RUN addgroup -S -g 1000 qsolog && adduser -S -u 1000 -G qsolog qsolog \
    && mkdir -p /data && chown qsolog:qsolog /data

WORKDIR /app
COPY --chown=root:root app/ /app/

USER qsolog
VOLUME ["/data"]
EXPOSE 8080 2237/udp

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1:8080/api/health || exit 1

CMD ["python", "/app/server.py"]
