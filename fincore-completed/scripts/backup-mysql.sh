#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "${MYSQL_HOST:?Set MYSQL_HOST}"
: "${MYSQL_USER:?Set MYSQL_USER}"
: "${MYSQL_PASSWORD:?Set MYSQL_PASSWORD}"
: "${MYSQL_DATABASE:?Set MYSQL_DATABASE}"
: "${BACKUP_PASSPHRASE:?Set BACKUP_PASSPHRASE (at least 32 characters)}"

if [[ ${#BACKUP_PASSPHRASE} -lt 32 ]]; then
  echo "BACKUP_PASSPHRASE must contain at least 32 characters." >&2
  exit 2
fi

MYSQL_PORT="${MYSQL_PORT:-3306}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR"

timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
final_file="$BACKUP_DIR/${MYSQL_DATABASE}_${timestamp}.sql.enc"
temporary_file="$(mktemp "$BACKUP_DIR/.fincore-backup.XXXXXX")"
checksum_file="${final_file}.sha256"
hmac_file="${final_file}.sha256.hmac"
trap 'rm -f "$temporary_file"' EXIT

export MYSQL_PWD="$MYSQL_PASSWORD"
mysqldump \
  --host="$MYSQL_HOST" --port="$MYSQL_PORT" --user="$MYSQL_USER" \
  --single-transaction --routines --triggers --events --hex-blob \
  --default-character-set=utf8mb4 "$MYSQL_DATABASE" \
  | openssl enc -aes-256-cbc -salt -pbkdf2 -iter 200000 -md sha256 \
      -pass env:BACKUP_PASSPHRASE -out "$temporary_file"

mv "$temporary_file" "$final_file"
(
  cd "$BACKUP_DIR"
  sha256sum "$(basename "$final_file")" > "$(basename "$checksum_file")"
  openssl dgst -sha256 -hmac "$BACKUP_PASSPHRASE" -r "$(basename "$final_file")" \
    | awk '{print $1}' > "$(basename "$hmac_file")"
)
chmod 600 "$final_file" "$checksum_file" "$hmac_file"
trap - EXIT

echo "Encrypted backup created: $final_file"
echo "Checksum file: $checksum_file"
echo "HMAC file: $hmac_file"
echo "Store all three files and BACKUP_PASSPHRASE in separate protected locations."
