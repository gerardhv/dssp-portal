#!/bin/sh
set -e
# Databasemigraties draaien bij elke start (idempotent).
npx --no-install tsx scripts/migrate.ts
# Services model inlezen bij een lege database; demo-aanbieders alleen als SEED_DEMO=true.
if [ "${SEED_DEMO:-false}" = "true" ]; then
  npx --no-install tsx scripts/seed.ts
else
  npx --no-install tsx scripts/seed.ts --model-only
fi
exec node dist/server/entry.mjs
