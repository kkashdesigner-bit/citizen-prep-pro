#!/usr/bin/env bash
# Kept for compatibility: all SQL tests now run through run_sql_tests.sh.
exec "$(cd "$(dirname "$0")" && pwd)/run_sql_tests.sh" "$@"
