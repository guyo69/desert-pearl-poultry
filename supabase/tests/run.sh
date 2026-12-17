#!/usr/bin/env bash
# Runs the SQL test suite against a throwaway local Postgres database.
# Usage: PGHOST=/tmp PGPORT=5433 PGUSER=postgres supabase/tests/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
P="psql -v ON_ERROR_STOP=1 -q"
$P -d postgres -c "drop database if exists dpv_test" -c "create database dpv_test" >/dev/null
$P -d dpv_test -f supabase/tests/00_supabase_shim.sql >/dev/null
for f in supabase/migrations/*.sql; do $P -d dpv_test -f "$f" >/dev/null 2>&1 || { $P -d dpv_test -f "$f"; exit 1; }; done
$P -d dpv_test -f supabase/tests/01_flows.sql
$P -d dpv_test -f supabase/tests/03_auth.sql
$P -d dpv_test -f supabase/tests/04_farm_changes.sql
$P -d dpv_test -f supabase/tests/05_grades_sheets.sql
$P -d dpv_test -f supabase/tests/06_staff_email.sql
$P -d dpv_test -f supabase/tests/08_credit_owner.sql
$P -d dpv_test -f supabase/tests/09_tank_credit_activity.sql
$P -d dpv_test -f supabase/tests/10_month_book.sql
$P -d dpv_test -f supabase/tests/11_store_van.sql
$P -d dpv_test -f supabase/tests/12_reminders.sql
$P -d dpv_test -f supabase/tests/13_feed_mill.sql
$P -d dpv_test -f supabase/tests/14_flocks.sql
$P -d dpv_test -f supabase/tests/15_recovery.sql
$P -d dpv_test -f supabase/tests/16_tips.sql
$P -d dpv_test -f supabase/tests/17_queued.sql
$P -d dpv_test -f supabase/tests/18_client_errors.sql
$P -d dpv_test -f supabase/tests/19_days_complete.sql
$P -d dpv_test -f supabase/tests/20_clerk_counter_feed.sql
$P -d dpv_test -f supabase/tests/21_corrections.sql
$P -d dpv_test -f supabase/tests/22_farm_report.sql
$P -d dpv_test -f supabase/tests/23_manager_feed_starting.sql
$P -d dpv_test -f supabase/tests/24_store_clerk_tools.sql
$P -d dpv_test -f supabase/tests/25_one_count_a_day.sql
$P -d dpv_test -f supabase/tests/26_count_gaps.sql
$P -d dpv_test -f supabase/tests/27_report_export.sql
$P -d dpv_test -f supabase/tests/28_push_receipts.sql
$P -d dpv_test -f supabase/tests/29_water_units.sql
$P -d dpv_test -f supabase/tests/30_weekly_report.sql
# the digest and completeness engine, on its own database with fixed fixture data (pgTAP)
$P -d postgres -c "drop database if exists dpv_facts" -c "create database dpv_facts" >/dev/null
$P -d dpv_facts -f supabase/tests/00_supabase_shim.sql >/dev/null
for f in supabase/migrations/*.sql; do $P -d dpv_facts -f "$f" >/dev/null 2>&1 || { $P -d dpv_facts -f "$f"; exit 1; }; done
psql -q -X -d dpv_facts -f supabase/tests/07_digest_pgtap.sql
