#!/usr/bin/env bash
# Load demo data into the LOCAL database. Wipes every table first.
#
#   db/seed/seed.sh                # uses OWNER_DATABASE_URL from .env
#
# Migrations must already be applied (cargo run -- --migrate-only as the owner).
# Runs as OWNER_DATABASE_URL: the API login can't TRUNCATE, by design.
# Guard: refuses any database that isn't on localhost — demo data must never
# overwrite a real environment.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ -z "${OWNER_DATABASE_URL:-}" && -f .env ]]; then set -a; source .env; set +a; fi
URL="${OWNER_DATABASE_URL:?OWNER_DATABASE_URL is not set (copy .env.example to .env)}"
case "$URL" in
  *@localhost:*|*@localhost/*|*@127.0.0.1:*|*@127.0.0.1/*) ;;
  *) echo "Refusing to seed a non-local database: ${URL%%://*}://@<redacted>" >&2; exit 1 ;;
esac
PSQL=$(command -v psql || echo /opt/homebrew/opt/postgresql@16/bin/psql)
"$PSQL" "$URL" -q -f db/seed/demo.sql
echo "Demo data loaded."
