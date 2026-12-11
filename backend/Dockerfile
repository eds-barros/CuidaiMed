FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    VIRTUAL_ENV=/opt/venv \
    PATH=/opt/venv/bin:$PATH

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && useradd -m -u 1000 app \
    && mkdir -p /opt/venv /app && chown app:app /opt/venv /app

# Tudo roda como usuário sem privilégios; o venv pertence a ele (o Prisma gera o client dentro do pacote).
USER app
WORKDIR /app
RUN python -m venv /opt/venv
COPY --chown=app:app requirements.txt requirements-dev.txt ./
ARG INSTALL_DEV=true
RUN if [ "$INSTALL_DEV" = "true" ]; then pip install -r requirements-dev.txt; else pip install -r requirements.txt; fi

COPY --chown=app:app prisma ./prisma
# Gera o client Python do Prisma e baixa CLI/engines na imagem (sem download em runtime)
RUN prisma generate --schema prisma/schema.prisma && prisma version

COPY --chown=app:app . .
RUN chmod +x docker-entrypoint.sh

EXPOSE 8007
ENTRYPOINT ["./docker-entrypoint.sh"]
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8007", "--proxy-headers", "--forwarded-allow-ips", "*"]
