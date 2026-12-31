#!/bin/sh
# test-database.sh — run every SQL suite in supabase/tests, then the
# report-alert email tests, against a local database that already has all the
# migrations applied. CI and a developer both run exactly this.
#
# Usage:
#   sh scripts/test-database.sh [database-url]
#
# The URL defaults to $TEST_DATABASE_URL, then to this repo's local stack. It
# must connect as a superuser: rls_policies_test.sql disables a trigger that
# belongs to the storage owner, which plain `postgres` cannot do.
#
# To get such a database:
#   npx supabase db start    # Postgres only, migrations applied (what CI does)
#   npx supabase db reset    # re-apply them to a stack that is already running
#
# Every suite runs in a transaction that rolls back, so nothing is left behind.
# two_sessions_test.sql is the exception: its sessions have to see each other's
# work, so it commits a few rows of its own and deletes them again.
# The run stops at the first assertion that fails.

set -eu

cd "$(dirname "$0")/.."

DB_URL="${1:-${TEST_DATABASE_URL:-postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres}}"

# The suites create users and switch off a storage trigger inside their
# transactions. That belongs on a throwaway database, so anything that is not
# this machine is refused.
case "$DB_URL" in
  *@127.0.0.1:*|*@127.0.0.1/*|*@localhost:*|*@localhost/*) ;;
  *) echo "FATAL: the database URL must point at 127.0.0.1 or localhost."; exit 1 ;;
esac

command -v psql >/dev/null 2>&1 || {
  echo "FATAL: psql is not installed (macOS: brew install libpq)."; exit 1; }

if [ "$(psql "$DB_URL" -qAtc 'select rolsuper from pg_roles where rolname = current_user')" != "t" ]; then
  echo "FATAL: connect as supabase_admin; the storage scenarios need a superuser."
  exit 1
fi

OUT="$(mktemp)"
trap 'rm -f "$OUT"' EXIT

COUNT=0
for suite in supabase/tests/*.sql; do
  printf '%s ... ' "$suite"
  # -X skips ~/.psqlrc, whose settings could change how a suite runs.
  if ! psql -X "$DB_URL" -q -v ON_ERROR_STOP=1 -f "$suite" >"$OUT" 2>&1; then
    echo "FAILED"
    cat "$OUT"
    exit 1
  fi
  # Each suite prints a line ending in "TESTS PASSED" as its last statement.
  # Without this check, a file cut short part-way would count as a pass.
  if ! grep -q 'TESTS PASSED' "$OUT"; then
    echo "FAILED (it never reached its final PASSED line)"
    cat "$OUT"
    exit 1
  fi
  echo "ok"
  COUNT=$((COUNT + 1))
done

if [ "$COUNT" -eq 0 ]; then
  echo "FATAL: no suites found in supabase/tests."
  exit 1
fi

echo "==> $COUNT SQL suites passed"
echo "==> report-alert email tests"

if command -v deno >/dev/null 2>&1; then
  DENO="deno"
else
  DENO="npx --yes deno@2"
fi
# These files import nothing from package.json; without the flag Deno resolves
# the whole app's dependency tree before running them.
DENO_NO_PACKAGE_JSON=1 $DENO test --no-lock --node-modules-dir=none supabase/functions/report-alert/

echo "==> Database tests passed"
