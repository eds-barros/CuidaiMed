#!/bin/sh
set -e
echo "Aplicando migrações do banco (prisma migrate deploy)..."
prisma migrate deploy --schema prisma/schema.prisma
if [ "$SEED_DEMO" = "true" ]; then
  python -m app.seed_demo
fi
exec "$@"
