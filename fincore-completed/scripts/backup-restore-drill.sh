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

before_users="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$MYSQL_DATABASE" -e "SELECT COUNT(*) FROM users")"
before_ledger="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$MYSQL_DATABASE" -e "SELECT COUNT(*) FROM ledger_transactions")"

backup_path="$(BACKUP_DIR="$BACKUP_DIR" bash ./scripts/backup-mysql.sh | awk '/Encrypted backup created:/ {print $4}')"
if [[ -z "$backup_path" || ! -f "$backup_path" ]]; then
  echo "Backup utility did not return a backup path." >&2
  exit 1
fi

MYSQL_DATABASE="$RESTORE_DATABASE" RESTORE_CONFIRM=YES \
  bash ./scripts/restore-mysql.sh "$backup_path"

after_users="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM users")"
after_ledger="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B "$RESTORE_DATABASE" -e "SELECT COUNT(*) FROM ledger_transactions")"

if [[ "$before_users" != "$after_users" || "$before_ledger" != "$after_ledger" ]]; then
  echo "Restore verification failed: source users/ledger=$before_users/$before_ledger, restored=$after_users/$after_ledger" >&2
  exit 1
fi

echo "Backup/restore drill passed. users=$after_users ledger_transactions=$after_ledger restored_to=$RESTORE_DATABASE"
