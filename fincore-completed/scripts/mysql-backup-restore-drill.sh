#!/usr/bin/env bash
set -Eeuo pipefail

readonly expected_confirmation="I_UNDERSTAND_THIS_DROPS_ONLY_FINCORE_BACKUP_DRILL"
readonly database="fincore_backup_drill"
readonly host="${MYSQL_HOST:-127.0.0.1}"
readonly port="${MYSQL_PORT:-3306}"
readonly user="${MYSQL_USER:-root}"
readonly client_image="${MYSQL_CLIENT_IMAGE:-mysql:8.4}"

fail() {
  printf '[backup-restore-drill] ERROR: %s\n' "$*" >&2
  exit 1
}

[[ "${FINCORE_BACKUP_RESTORE_DRILL_CONFIRM:-}" == "$expected_confirmation" ]] ||
  fail "Explicit disposable-database confirmation is required in FINCORE_BACKUP_RESTORE_DRILL_CONFIRM."
[[ "$database" == "${MYSQL_DATABASE:-$database}" ]] ||
  fail "MYSQL_DATABASE must be exactly $database."
[[ "$host" == "127.0.0.1" ]] ||
  fail "This destructive drill only permits MYSQL_HOST=127.0.0.1."
[[ "$port" == "3306" ]] || fail "This drill only permits MYSQL_PORT=3306."
[[ "$user" == "root" ]] || fail "This drill must use the local disposable MySQL root account."
[[ -n "${MYSQL_ROOT_PASSWORD:-}" ]] || fail "MYSQL_ROOT_PASSWORD is required."
[[ -n "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]] || fail "BACKUP_ENCRYPTION_PASSPHRASE is required."
(( ${#BACKUP_ENCRYPTION_PASSPHRASE} >= 32 )) ||
  fail "BACKUP_ENCRYPTION_PASSPHRASE must contain at least 32 characters."

command -v docker >/dev/null 2>&1 || fail "Docker is required for the pinned MySQL 8.4 client."
command -v gpg >/dev/null 2>&1 || fail "GnuPG is required."
command -v gzip >/dev/null 2>&1 || fail "gzip is required."
command -v sha256sum >/dev/null 2>&1 || fail "sha256sum is required."

tmpdir="$(mktemp -d "${TMPDIR:-/tmp}/fincore-backup-restore.XXXXXX")"
backup="$tmpdir/fincore-backup.sql.gz.gpg"
passphrase_file="$tmpdir/passphrase"
success=0

cleanup() {
  rm -f "$passphrase_file"
  if [[ "$success" == "1" ]]; then
    rm -rf "$tmpdir"
  else
    printf '[backup-restore-drill] Encrypted recovery file retained at: %s\n' "$backup" >&2
    printf '[backup-restore-drill] Temporary directory retained for diagnosis: %s\n' "$tmpdir" >&2
  fi
}
trap cleanup EXIT

# The MySQL client runs in a container so dump and restore use the same 8.4
# client family as the CI database. Host networking is restricted to loopback.
mysql_cli() {
  docker run --rm -i --network host \
    --env "MYSQL_PWD=$MYSQL_ROOT_PASSWORD" \
    --entrypoint mysql "$client_image" \
    --protocol=tcp --host="$host" --port="$port" --user="$user" "$@"
}

mysqldump_cli() {
  docker run --rm -i --network host \
    --env "MYSQL_PWD=$MYSQL_ROOT_PASSWORD" \
    --entrypoint mysqldump "$client_image" \
    --protocol=tcp --host="$host" --port="$port" --user="$user" "$@"
}

printf '%s\n' "$BACKUP_ENCRYPTION_PASSPHRASE" > "$passphrase_file"
chmod 600 "$passphrase_file"

printf '[backup-restore-drill] Waiting for local disposable MySQL database...\n'
for attempt in {1..30}; do
  if mysql_cli --batch --skip-column-names --execute="SELECT 1" >/dev/null 2>&1; then
    break
  fi
  if [[ "$attempt" == "30" ]]; then
    fail "MySQL did not become available at $host:$port."
  fi
  sleep 2
done

schema_count="$(mysql_cli --batch --skip-column-names --execute="SELECT COUNT(*) FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = '$database'")"
[[ "$schema_count" == "1" ]] || fail "The disposable schema $database must already exist and be migrated."

table_count="$(mysql_cli --batch --skip-column-names --execute="SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '$database' AND TABLE_TYPE = 'BASE TABLE'")"
(( table_count >= 15 )) || fail "Expected a fully migrated schema; found only $table_count base tables."

existing_fixture_count="$(mysql_cli --batch --skip-column-names --database="$database" --execute="SELECT (SELECT COUNT(*) FROM users WHERE openId = 'backup-restore-drill-user') + (SELECT COUNT(*) FROM ledger_transactions WHERE reference = 'BACKUP-RESTORE-DRILL-TXN')")"
[[ "$existing_fixture_count" == "0" ]] || fail "The database already contains this drill fixture. Recreate the disposable database before rerunning."

printf '[backup-restore-drill] Seeding representative ledger, ownership, outbox and session records...\n'
mysql_cli --database="$database" <<'SQL'
INSERT INTO users (openId, name, role)
VALUES ('backup-restore-drill-user', 'Backup Restore Drill', 'admin');
SET @drill_user_id = LAST_INSERT_ID();

INSERT INTO ledger_accounts (wallet_id, account_code, account_type, currency, status)
VALUES
  ('backup-restore-drill-source', 'backup_restore_drill_source', 'LIABILITY', 'INR', 'ACTIVE'),
  ('backup-restore-drill-destination', 'backup_restore_drill_destination', 'LIABILITY', 'INR', 'ACTIVE');
SET @source_account_id = (SELECT id FROM ledger_accounts WHERE wallet_id = 'backup-restore-drill-source');
SET @destination_account_id = (SELECT id FROM ledger_accounts WHERE wallet_id = 'backup-restore-drill-destination');

INSERT INTO ledger_transactions (reference, transaction_type, status, currency, posted_at)
VALUES ('BACKUP-RESTORE-DRILL-TXN', 'TRANSFER', 'POSTED', 'INR', CURRENT_TIMESTAMP);
SET @drill_transaction_id = LAST_INSERT_ID();

INSERT INTO ledger_entries (transaction_id, account_id, entry_type, amount)
VALUES
  (@drill_transaction_id, @source_account_id, 'DEBIT', 123.4500),
  (@drill_transaction_id, @destination_account_id, 'CREDIT', 123.4500);

INSERT INTO transfers (
  reference, source_wallet_id, destination_wallet_id, amount, reason,
  status, ledger_transaction_id, idempotency_key
)
VALUES (
  'BACKUP-RESTORE-DRILL-TRANSFER',
  'backup-restore-drill-source',
  'backup-restore-drill-destination',
  123.4500,
  'Automated encrypted backup/restore drill fixture',
  'COMPLETED',
  @drill_transaction_id,
  'backup-restore-drill-idempotency'
);

INSERT INTO wallet_owners (user_id, wallet_id)
VALUES (@drill_user_id, 'backup-restore-drill-source');

INSERT INTO wallet_ownership_events (
  wallet_id, previous_owner_user_id, new_owner_user_id,
  actor_user_id, event_type, reason
)
VALUES (
  'backup-restore-drill-source', NULL, @drill_user_id,
  @drill_user_id, 'ASSIGNED', 'backup restore drill immutable audit fixture'
);

INSERT INTO outbox_events (type, aggregate_id, payload)
VALUES (
  'backup.restore.drill', 'backup-restore-drill-transfer',
  '{"fixture":"encrypted-backup-restore","currency":"INR"}'
);
SET @drill_outbox_id = LAST_INSERT_ID();

INSERT INTO outbox_delivery_actions (
  outbox_event_id, actor_user_id, action, reason,
  previous_attempt_count, previous_last_error
)
VALUES (
  @drill_outbox_id, @drill_user_id, 'REQUEUED',
  'backup restore drill', 1, 'TEST_FIXTURE'
);

INSERT INTO auth_sessions (
  session_id, user_id, token_hash, issued_at, expires_at
)
VALUES (
  'backup-restore-drill-session',
  @drill_user_id,
  REPEAT('a', 64),
  CURRENT_TIMESTAMP,
  DATE_ADD(CURRENT_TIMESTAMP, INTERVAL 1 DAY)
);
SQL

snapshot_query="SELECT CONCAT_WS('|',
  (SELECT COUNT(*) FROM users WHERE openId = 'backup-restore-drill-user'),
  (SELECT COUNT(*) FROM ledger_accounts WHERE wallet_id IN ('backup-restore-drill-source', 'backup-restore-drill-destination')),
  (SELECT COUNT(*) FROM ledger_transactions WHERE reference = 'BACKUP-RESTORE-DRILL-TXN'),
  (SELECT COUNT(*) FROM ledger_entries WHERE transaction_id = (SELECT id FROM ledger_transactions WHERE reference = 'BACKUP-RESTORE-DRILL-TXN')),
  (SELECT COUNT(*) FROM transfers WHERE reference = 'BACKUP-RESTORE-DRILL-TRANSFER'),
  (SELECT COUNT(*) FROM wallet_owners WHERE wallet_id = 'backup-restore-drill-source'),
  (SELECT COUNT(*) FROM wallet_ownership_events WHERE wallet_id = 'backup-restore-drill-source'),
  (SELECT COUNT(*) FROM outbox_events WHERE aggregate_id = 'backup-restore-drill-transfer'),
  (SELECT COUNT(*) FROM outbox_delivery_actions WHERE reason = 'backup restore drill'),
  (SELECT COUNT(*) FROM auth_sessions WHERE session_id = 'backup-restore-drill-session'),
  CAST((SELECT COALESCE(SUM(CASE WHEN entry_type = 'DEBIT' THEN amount ELSE -amount END), 0) FROM ledger_entries WHERE transaction_id = (SELECT id FROM ledger_transactions WHERE reference = 'BACKUP-RESTORE-DRILL-TXN')) AS CHAR),
  (SELECT COUNT(*) FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA = '$database' AND TRIGGER_NAME IN ('wallet_ownership_events_no_update', 'wallet_ownership_events_no_delete'))
)"
before_snapshot="$(mysql_cli --batch --skip-column-names --database="$database" --execute="$snapshot_query")"
[[ "$before_snapshot" == "1|2|1|2|1|1|1|1|1|1|0.0000|2" ]] ||
  fail "Unexpected pre-backup fixture state: $before_snapshot"

# Prove both append-only triggers reject mutation before taking the backup.
if mysql_cli --database="$database" --execute="UPDATE wallet_ownership_events SET reason = 'mutation must fail' WHERE wallet_id = 'backup-restore-drill-source'" >/dev/null 2>&1; then
  fail "The wallet ownership UPDATE protection did not reject a mutation."
fi
if mysql_cli --database="$database" --execute="DELETE FROM wallet_ownership_events WHERE wallet_id = 'backup-restore-drill-source'" >/dev/null 2>&1; then
  fail "The wallet ownership DELETE protection did not reject a mutation."
fi

printf '[backup-restore-drill] Creating a compressed AES-256 encrypted logical backup...\n'
mysqldump_cli \
  --single-transaction \
  --routines \
  --triggers \
  --events \
  --hex-blob \
  --no-tablespaces \
  --set-gtid-purged=OFF \
  --default-character-set=utf8mb4 \
  "$database" |
  gzip -9 |
  gpg --batch --yes --pinentry-mode loopback --passphrase-file "$passphrase_file" \
    --symmetric --cipher-algo AES256 --s2k-mode 3 --s2k-digest-algo SHA512 \
    --s2k-count 65011712 --output "$backup"

[[ -s "$backup" ]] || fail "Encrypted backup file was not created."
backup_sha256="$(sha256sum "$backup" | awk '{print $1}')"

# Verify the encryption key and compressed payload before the destructive step.
gpg --batch --yes --pinentry-mode loopback --passphrase-file "$passphrase_file" \
  --decrypt --output - "$backup" | gzip -t

printf '[backup-restore-drill] Recreating only the named disposable schema and restoring the encrypted backup...\n'
mysql_cli --execute="DROP DATABASE `$database`"
mysql_cli --execute="CREATE DATABASE `$database` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"

gpg --batch --yes --pinentry-mode loopback --passphrase-file "$passphrase_file" \
  --decrypt --output - "$backup" |
  gzip -dc |
  mysql_cli --database="$database"

after_snapshot="$(mysql_cli --batch --skip-column-names --database="$database" --execute="$snapshot_query")"
[[ "$after_snapshot" == "$before_snapshot" ]] ||
  fail "Restored data snapshot differs. Before: $before_snapshot; after: $after_snapshot"

# Verify the restored triggers are not merely present in metadata but still enforce
# append-only ownership history after the dump/restore round trip.
if mysql_cli --database="$database" --execute="UPDATE wallet_ownership_events SET reason = 'mutation must fail' WHERE wallet_id = 'backup-restore-drill-source'" >/dev/null 2>&1; then
  fail "Restored wallet ownership UPDATE protection did not reject a mutation."
fi
if mysql_cli --database="$database" --execute="DELETE FROM wallet_ownership_events WHERE wallet_id = 'backup-restore-drill-source'" >/dev/null 2>&1; then
  fail "Restored wallet ownership DELETE protection did not reject a mutation."
fi

integrity_count="$(mysql_cli --batch --skip-column-names --database="$database" --execute="SELECT COUNT(*) FROM ledger_entries WHERE transaction_id = (SELECT id FROM ledger_transactions WHERE reference = 'BACKUP-RESTORE-DRILL-TXN') AND amount = 123.4500")"
[[ "$integrity_count" == "2" ]] || fail "Expected both restored ledger postings to exist."

printf '[backup-restore-drill] PASS: encrypted backup decrypted and restored; ledger, ownership, outbox, session and immutable-trigger checks matched.\n'
printf '[backup-restore-drill] AES-256 encrypted backup SHA-256: %s\n' "$backup_sha256"
printf '[backup-restore-drill] Scope: disposable MySQL schema only; this is not a retention policy or an RPO/RTO certification.\n'
success=1
