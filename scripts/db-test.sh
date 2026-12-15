#!/usr/bin/env bash
# Throwaway-Postgres migration test runner. Requires PostgreSQL server binaries (default /usr/lib/postgresql/16/bin)
# and root or the postgres OS user. NEVER connects to Supabase or any real project.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
RUN="/tmp/salesops-pgtest-$$"; PORT="${PGTEST_PORT:-54329}"
mkdir -p "$RUN"; chown postgres "$RUN" 2>/dev/null || true
as_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
cleanup() { as_pg "$PGBIN/pg_ctl -D $RUN/data -m immediate stop >/dev/null 2>&1" || true; rm -rf "$RUN"; }
trap cleanup EXIT
as_pg "$PGBIN/initdb -D $RUN/data -A trust -U postgres >/dev/null"
as_pg "$PGBIN/pg_ctl -D $RUN/data -o '-p $PORT -k $RUN -c listen_addresses=' -w -l $RUN/log start >/dev/null"
PSQL="psql -h $RUN -p $PORT -U postgres -X -q -v ON_ERROR_STOP=1"
MIGS=("$ROOT"/supabase/migrations/*.sql)
fail=0
echo "== FRESH: apply ${#MIGS[@]} migrations to empty database =="
$PSQL -c "create database fresh" -d postgres
for f in "$ROOT"/supabase/tests/00_supabase_shim.sql "${MIGS[@]}"; do $PSQL -d fresh -f "$f" >/dev/null && echo "applied $(basename "$f")"; done
$PSQL -d fresh -f "$ROOT/supabase/tests/01_harness.sql" >/dev/null
for f in "$ROOT"/supabase/tests/[1-8]*_tests.sql; do $PSQL -d fresh -f "$f" >/dev/null; done
echo "== UPGRADE: apply all but last migration, insert data, then apply last =="
$PSQL -c "create database upg" -d postgres
LAST="${MIGS[${#MIGS[@]}-1]}"; PREV=("${MIGS[@]:0:${#MIGS[@]}-1}")
for f in "$ROOT"/supabase/tests/00_supabase_shim.sql "${PREV[@]}"; do $PSQL -d upg -f "$f" >/dev/null; done
$PSQL -d upg -f "$ROOT/supabase/tests/01_harness.sql" >/dev/null
$PSQL -d upg -f "$ROOT/supabase/tests/20_upgrade_before.sql" >/dev/null
$PSQL -d upg -f "$LAST" >/dev/null && echo "applied $(basename "$LAST") over existing data"
$PSQL -d upg -f "$ROOT/supabase/tests/21_upgrade_after.sql" >/dev/null
echo "== RESULTS =="
for d in fresh upg; do
  echo "-- database: $d"
  $PSQL -d $d -At -F' | ' -c "select suite, count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed, count(*) as total from t.results group by suite order by suite"
  n=$($PSQL -d $d -At -c "select count(*) from t.results where not ok"); fail=$((fail+n))
  $PSQL -d $d -At -F' | ' -c "select 'FAIL', name, coalesce(detail,'') from t.results where not ok order by id"
done
[ "$fail" = 0 ] && echo "ALL PASSED" || { echo "FAILURES: $fail"; exit 1; }
