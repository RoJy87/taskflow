#!/bin/sh
set -e

echo "[entrypoint] applying database migrations"
# Ждём БД: prisma migrate deploy сам ретраит подключение, но не бесконечно
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if npx prisma migrate deploy; then
    break
  fi
  echo "[entrypoint] migrate failed (attempt $attempt), retrying in 3s"
  sleep 3
  if [ "$attempt" = "10" ]; then
    echo "[entrypoint] giving up"
    exit 1
  fi
done

if [ "${SEED_DEMO:-true}" = "true" ]; then
  echo "[entrypoint] seeding demo data (idempotent)"
  npx tsx prisma/seed.ts || echo "[entrypoint] seed skipped/failed (non fatal)"
fi

echo "[entrypoint] starting: $*"
exec "$@"
