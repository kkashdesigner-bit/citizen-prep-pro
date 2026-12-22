#!/usr/bin/env bash
# Runs every SQL test in supabase/tests (except _baseline.sql) against a
# throwaway local Postgres cluster created in a temp dir, each test in its own
# fresh database. Fails when any line reports FAIL. Never touches production.
# Needs the PostgreSQL server binaries (initdb, pg_ctl) on this machine.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
RUN_AS=()
if [ "$(id -u)" = "0" ]; then
  chown -R postgres "$WORK"; RUN_AS=(runuser -u postgres --)
fi
cleanup() { "${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" stop -m fast >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT
"${RUN_AS[@]}" "$PGBIN/initdb" -D "$WORK/data" -U postgres >/dev/null
"${RUN_AS[@]}" "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" start -w >/dev/null

status=0
for f in "$HERE"/*.sql; do
  name="$(basename "$f" .sql)"
  [ "$name" = "_baseline" ] && continue
  db="t_${name}"
  "${RUN_AS[@]}" psql -h "$WORK" -p "$PORT" -U postgres -d postgres -X -q -c "CREATE DATABASE \"$db\"" >/dev/null
  echo "== $name"
  out="$("${RUN_AS[@]}" psql -h "$WORK" -p "$PORT" -U postgres -d "$db" -X -q -t -A -v throwaway=1 -f "$f" 2>&1)" || { echo "$out"; status=1; continue; }
  echo "$out" | grep -E '^(PASS|FAIL|INFO)' || true
  if echo "$out" | grep -q '^FAIL'; then status=1; fi
  if ! echo "$out" | grep -q '^PASS'; then echo "no assertions ran"; echo "$out" | tail -5; status=1; fi
done
exit $status
