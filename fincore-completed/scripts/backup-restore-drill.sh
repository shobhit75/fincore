#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${MYSQL_HOST:?Set MYSQL_HOST}"
: "${MYSQL_USER:?Set MYSQL_USER}"
: "${MYSQL_PASSWORD:?Set MYSQL_PASSWORD}"
: "${MYSQL_DATABASE:?Set MYSQL_DATABASE}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"

MYSQL_PORT="${MYSQL_PORT:-3306}"
RESTORE_DATABASE="${RESTORE_DATABASE:-${MYSQL_DATABASE}_restore_$(date -u +%Y%m%d%H%M%S)}"
if [[ ! "$RESTORE_DATABASE" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "RESTORE_DATABASE may contain only letters, digits and underscores." >&2
  exit 2
fi
if [[ "$RESTORE_DATABASE" == "$MYSQL_DATABASE" ]]; then
  echo "RESTORE_DATABASE must differ from MYSQL_DATABASE." >&2
  exit 2
fi

export MYSQL_PWD="$MYSQL_PASSWORD"
mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" \
  -e "CREATE DATABASE IF NOT EXISTS $RESTORE_DATABASE CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci"

existing_tables="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B \
  -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$RESTORE_DATABASE'")"
if [[ "$existing_tables" != "0" ]]; then
  echo "Restore target database must be empty. Choose a new RESTORE_DATABASE or clear the disposable target first." >&2
  exit 2
fi

created_temp_dir=0
if [[ -z "${BACKUP_DIR:-}" ]]; then
  BACKUP_DIR="$(mktemp -d)"
  created_temp_dir=1
else
  mkdir -p "$BACKUP_DIR"
fi
trap 'if [[ "$created_temp_dir" == "1" ]]; then rm -rf "$BACKUP_DIR"; fi' EXIT

tables=(
  users
  ledger_accounts
  wallet_owners
  wallet_beneficiaries
  ledger_transactions
  ledger_entries
  transfers
  holds
  payment_intents
  provider_webhook_events
  risk_assessments
  refunds
  disputes
  dispute_events
  provider_settlement_batches
  provider_settlement_records
  reconciliation_runs
  reconciliation_items
  outbox_events
  outbox_deliveries
  notifications
  session_revocations
  operations_audit_events
  worker_heartbeats
)
before_counts=()
for table in "${tables[@]}"; do
  count="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$MYSQL_DATABASE" -e "SELECT COUNT(*) FROM \`$table\`")"
  before_counts+=("$count")
done
before_invalid_postings="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$MYSQL_DATABASE" -e "SELECT COUNT(*) FROM (SELECT t.id FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id = t.id WHERE t.status = 'POSTED' GROUP BY t.id HAVING COUNT(e.id) < 2 OR COALESCE(SUM(CASE WHEN e.entry_type = 'DEBIT' THEN e.amount ELSE 0 END), 0) <> COALESCE(SUM(CASE WHEN e.entry_type = 'CREDIT' THEN e.amount ELSE 0 END), 0)) invalid_postings")"
if [[ "$before_invalid_postings" != "0" ]]; then
  echo "Source database contains $before_invalid_postings unbalanced posted ledger transactions; restore drill stopped." >&2
  exit 1
fi

backup_path="$(BACKUP_DIR="$BACKUP_DIR" bash ./scripts/backup-mysql.sh | awk '/Encrypted backup created:/ {print $4}')"
if [[ -z "$backup_path" || ! -f "$backup_path" ]]; then
  echo "Backup utility did not return a backup path." >&2
  exit 1
fi

MYSQL_DATABASE="$RESTORE_DATABASE" RESTORE_CONFIRM=YES \
  bash ./scripts/restore-mysql.sh "$backup_path"

after_counts=()
for table in "${tables[@]}"; do
  count="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM \`$table\`")"
  after_counts+=("$count")
done
after_invalid_postings="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM (SELECT t.id FROM ledger_transactions t LEFT JOIN ledger_entries e ON e.transaction_id = t.id WHERE t.status = 'POSTED' GROUP BY t.id HAVING COUNT(e.id) < 2 OR COALESCE(SUM(CASE WHEN e.entry_type = 'DEBIT' THEN e.amount ELSE 0 END), 0) <> COALESCE(SUM(CASE WHEN e.entry_type = 'CREDIT' THEN e.amount ELSE 0 END), 0)) invalid_postings")"

for i in "${!tables[@]}"; do
  if [[ "${before_counts[$i]}" != "${after_counts[$i]}" ]]; then
    echo "Restore verification failed for ${tables[$i]}: source=${before_counts[$i]}, restored=${after_counts[$i]}" >&2
    exit 1
  fi
done
if [[ "$after_invalid_postings" != "$before_invalid_postings" || "$after_invalid_postings" != "0" ]]; then
  echo "Ledger integrity changed after restore: source=$before_invalid_postings, restored=$after_invalid_postings" >&2
  exit 1
fi

echo "Encrypted backup/restore drill passed."
echo "Restored schema: $RESTORE_DATABASE"
for i in "${!tables[@]}"; do
  echo "  ${tables[$i]}: ${after_counts[$i]} rows"
done
echo "  unbalanced posted transactions: $after_invalid_postings"
