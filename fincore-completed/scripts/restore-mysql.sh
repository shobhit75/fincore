#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

backup_file="${1:-${BACKUP_FILE:-}}"
if [[ -z "$backup_file" || ! -f "$backup_file" ]]; then
  echo "Usage: BACKUP_PASSPHRASE=... MYSQL_DATABASE=target RESTORE_CONFIRM=YES $0 <backup.sql.enc>" >&2
  exit 2
fi

: "${MYSQL_HOST:?Set MYSQL_HOST}"
: "${MYSQL_USER:?Set MYSQL_USER}"
: "${MYSQL_PASSWORD:?Set MYSQL_PASSWORD}"
: "${MYSQL_DATABASE:?Set MYSQL_DATABASE to the restore target database}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE}"
: "${RESTORE_CONFIRM:?Set RESTORE_CONFIRM=YES only after verifying the target database}"

if [[ "$RESTORE_CONFIRM" != "YES" ]]; then
  echo "Refusing restore: set RESTORE_CONFIRM=YES after verifying the target database." >&2
  exit 2
fi
if [[ ${#BACKUP_PASSPHRASE} -lt 32 ]]; then
  echo "BACKUP_PASSPHRASE must contain at least 32 characters." >&2
  exit 2
fi
if [[ ! "$MYSQL_DATABASE" =~ ^[A-Za-z0-9_]+$ ]]; then
  echo "MYSQL_DATABASE may contain only letters, digits and underscores." >&2
  exit 2
fi

MYSQL_PORT="${MYSQL_PORT:-3306}"
backup_dir="$(cd "$(dirname "$backup_file")" && pwd)"
backup_name="$(basename "$backup_file")"
checksum_file="$backup_name.sha256"
hmac_file="$backup_name.sha256.hmac"
if [[ ! -f "$backup_dir/$checksum_file" || ! -f "$backup_dir/$hmac_file" ]]; then
  echo "Missing SHA-256 checksum or HMAC sidecar for $backup_file" >&2
  exit 2
fi
(
  cd "$backup_dir"
  sha256sum --check "$checksum_file"
)
expected_hmac="$(tr -d '[:space:]' < "$backup_dir/$hmac_file")"
actual_hmac="$(openssl dgst -sha256 -hmac "$BACKUP_PASSPHRASE" -r "$backup_dir/$backup_name" | awk '{print $1}')"
if [[ -z "$expected_hmac" || "$actual_hmac" != "$expected_hmac" ]]; then
  echo "Backup HMAC verification failed; refusing to decrypt or restore." >&2
  exit 2
fi

export MYSQL_PWD="$MYSQL_PASSWORD"
database_exists="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B \
  -e "SELECT COUNT(*) FROM information_schema.schemata WHERE schema_name = '$MYSQL_DATABASE'")"
if [[ "$database_exists" != "1" ]]; then
  echo "Restore target database does not exist. Create a dedicated empty schema first." >&2
  exit 2
fi
existing_tables="$(mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" -N -B \
  -e "SELECT COUNT(*) FROM information_schema.tables WHERE table_schema = '$MYSQL_DATABASE'")"
if [[ "$existing_tables" != "0" ]]; then
  echo "Restore target database is not empty. Refusing to merge a backup into existing tables." >&2
  exit 2
fi

openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -md sha256 \
  -pass env:BACKUP_PASSPHRASE -in "$backup_dir/$backup_name" \
  | mysql --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" "$MYSQL_DATABASE"

echo "Restore stream completed into database: $MYSQL_DATABASE"
echo "Run application integrity checks and compare expected row counts before reopening writes."
