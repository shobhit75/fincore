#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

: "\${MYSQL_DATABASE:?Set MYSQL_DATABASE for the disposable Compose database}"
: "\${MYSQL_USER:?Set MYSQL_USER for the disposable Compose database}"
: "\${MYSQL_PASSWORD:?Set MYSQL_PASSWORD for the disposable Compose database}"
: "\${MYSQL_ROOT_PASSWORD:?Set MYSQL_ROOT_PASSWORD for the disposable Compose database}"

readonly DB_SERVICE="db"
readonly APP_SERVICE="app"
readonly WORKER_SERVICE="worker"
readonly API_URL="http://127.0.0.1:3000/api/ready"
readonly PROBE_OPEN_ID="fincore-recovery-\${GITHUB_RUN_ID:-local}-\${GITHUB_RUN_ATTEMPT:-1}"

DB_STOPPED=0
APP_DISCONNECTED=0
WORKER_DISCONNECTED=0
APP_CONTAINER=""
WORKER_CONTAINER=""
APP_NETWORK=""
WORKER_NETWORK=""

log() {
  printf '[database-recovery] %s\n' "$*"
}

fail() {
  log "FAIL: $*"
  return 1
}

cleanup() {
  local status=$?
  trap - EXIT

  if [[ "$APP_DISCONNECTED" == "1" && -n "$APP_CONTAINER" && -n "$APP_NETWORK" ]]; then
    docker network connect "$APP_NETWORK" "$APP_CONTAINER" >/dev/null 2>&1 || true
  fi
  if [[ "$WORKER_DISCONNECTED" == "1" && -n "$WORKER_CONTAINER" && -n "$WORKER_NETWORK" ]]; then
    docker network connect "$WORKER_NETWORK" "$WORKER_CONTAINER" >/dev/null 2>&1 || true
  fi
  if [[ "$DB_STOPPED" == "1" ]]; then
    docker compose start "$DB_SERVICE" >/dev/null 2>&1 || true
  fi

  exit "$status"
}
trap cleanup EXIT

mysql_scalar() {
  docker compose exec -T "$DB_SERVICE" mysql \
    --protocol=tcp --connect-timeout=3 \
    --host=127.0.0.1 \
    --user="$MYSQL_USER" \
    --password="$MYSQL_PASSWORD" \
    --database="$MYSQL_DATABASE" \
    --batch --skip-column-names \
    --execute="$1"
}

worker_heartbeat_epoch() {
  mysql_scalar "SELECT COALESCE(UNIX_TIMESTAMP(MAX(last_seen_at)), 0) FROM worker_heartbeats WHERE worker_name LIKE 'fincore-worker-%'"
}

api_check() {
  local expected="$1"
  docker compose exec -T "$APP_SERVICE" node --input-type=module -e '
    const expected = process.argv[1];
    const controller = AbortSignal.timeout(20000);
    const response = await fetch("http://127.0.0.1:3000/api/ready", { signal: controller });
    const body = await response.json().catch(() => ({}));
    const state = {
      status: response.status,
      ready: body.ready ?? false,
      database: body.components?.database ?? "UNKNOWN",
      migrations: body.components?.migrations ?? "UNKNOWN",
      worker: body.components?.outboxWorker ?? "UNKNOWN",
    };
    console.log(JSON.stringify(state));
    const ok = expected === "unavailable"
      ? response.status === 503 && body.ready === false && body.components?.database === "UNAVAILABLE"
      : response.status === 200 && body.ready === true && body.components?.database === "READY";
    if (!ok) process.exit(1);
  ' "$expected"
}

wait_for_mysql() {
  local attempt
  for attempt in $(seq 1 60); do
    if docker compose exec -T "$DB_SERVICE" mysqladmin \
      --host=127.0.0.1 --user=root --password="$MYSQL_ROOT_PASSWORD" ping --silent >/dev/null 2>&1; then
      return 0
    fi
    sleep 2
  done
  fail "MySQL did not become healthy within 120 seconds"
}

wait_for_api_ready() {
  local attempt
  for attempt in $(seq 1 60); do
    if api_check "ready" >/dev/null 2>&1; then
      log "API readiness recovered"
      return 0
    fi
    sleep 2
  done
  fail "API readiness did not recover within 120 seconds"
}

assert_api_unavailable() {
  local attempt
  for attempt in $(seq 1 12); do
    if api_check "unavailable" >/dev/null 2>&1; then
      log "API readiness correctly reported the database as unavailable"
      return 0
    fi
    sleep 2
  done
  fail "API readiness did not fail closed while database connectivity was removed"
}

wait_for_worker_heartbeat_after() {
  local baseline="$1"
  local attempt
  local latest
  for attempt in $(seq 1 60); do
    latest="$(worker_heartbeat_epoch)"
    if [[ "$latest" =~ ^[0-9]+$ ]] && (( latest > baseline )); then
      log "Worker heartbeat advanced after recovery (before=$baseline, after=$latest)"
      return 0
    fi
    sleep 2
  done
  fail "Outbox worker did not publish a fresh heartbeat after database connectivity returned"
}

container_running() {
  local container="$1"
  [[ "$(docker inspect --format '{{.State.Running}}' "$container")" == "true" ]]
}

APP_CONTAINER="$(docker compose ps -q "$APP_SERVICE")"
WORKER_CONTAINER="$(docker compose ps -q "$WORKER_SERVICE")"
DB_CONTAINER="$(docker compose ps -q "$DB_SERVICE")"
[[ -n "$APP_CONTAINER" && -n "$WORKER_CONTAINER" && -n "$DB_CONTAINER" ]] \
  || fail "Expected app, worker and db Compose containers to be running"

APP_NETWORK="$(docker inspect --format '{{range $name, $config := .NetworkSettings.Networks}}{{printf "%s\n" $name}}{{end}}' "$APP_CONTAINER" | head -n 1)"
WORKER_NETWORK="$(docker inspect --format '{{range $name, $config := .NetworkSettings.Networks}}{{printf "%s\n" $name}}{{end}}' "$WORKER_CONTAINER" | head -n 1)"
[[ -n "$APP_NETWORK" && -n "$WORKER_NETWORK" ]] \
  || fail "Could not resolve the Compose application network"

wait_for_mysql
wait_for_api_ready

# Use a dedicated non-admin user row as a durable canary. The Compose stack and
# volume are disposable; this record must survive an in-place MySQL restart.
mysql_scalar "INSERT INTO users (openId, name, role, createdAt, updatedAt, lastSignedIn) VALUES ('$PROBE_OPEN_ID', 'CI database recovery probe', 'user', NOW(), NOW(), NOW()) ON DUPLICATE KEY UPDATE name = VALUES(name), role = VALUES(role), lastSignedIn = NOW()"
probe_count="$(mysql_scalar "SELECT COUNT(*) FROM users WHERE openId = '$PROBE_OPEN_ID'")"
[[ "$probe_count" == "1" ]] || fail "Could not create the database persistence canary"

worker_before_restart="$(worker_heartbeat_epoch)"
[[ "$worker_before_restart" =~ ^[0-9]+$ && "$worker_before_restart" -gt 0 ]] \
  || fail "No initial outbox worker heartbeat was found"

log "Stopping MySQL to inject a database outage"
DB_STOPPED=1
docker compose stop --timeout 5 "$DB_SERVICE"
assert_api_unavailable
container_running "$APP_CONTAINER" || fail "API container exited during a database outage"
container_running "$WORKER_CONTAINER" || fail "Worker container exited during a database outage"

log "Starting MySQL without recreating its container or volume"
docker compose start "$DB_SERVICE"
DB_STOPPED=0
wait_for_mysql
wait_for_api_ready
wait_for_worker_heartbeat_after "$worker_before_restart"

probe_count="$(mysql_scalar "SELECT COUNT(*) FROM users WHERE openId = '$PROBE_OPEN_ID'")"
[[ "$probe_count" == "1" ]] || fail "Database persistence canary was lost after the MySQL restart"
log "MySQL restart preserved the canary row"

# Isolate the API container from the Compose database network while leaving
# MySQL and the worker running. Check readiness from inside the API container
# so the test is independent of the host port mapping during disconnection.
log "Disconnecting the API container from the database network"
docker network disconnect "$APP_NETWORK" "$APP_CONTAINER"
APP_DISCONNECTED=1
assert_api_unavailable
container_running "$APP_CONTAINER" || fail "API container exited during a network partition"
docker network connect "$APP_NETWORK" "$APP_CONTAINER"
APP_DISCONNECTED=0
wait_for_api_ready
probe_count="$(mysql_scalar "SELECT COUNT(*) FROM users WHERE openId = '$PROBE_OPEN_ID'")"
[[ "$probe_count" == "1" ]] || fail "Database canary changed after API network reconnection"
log "API database network reconnection succeeded"

# Repeat the network partition for the separate worker process. Its heartbeat
# must advance after the database route is restored, proving the live worker
# recovered instead of requiring an operator restart.
sleep 2
worker_before_partition="$(worker_heartbeat_epoch)"
log "Disconnecting the outbox worker from the database network"
docker network disconnect "$WORKER_NETWORK" "$WORKER_CONTAINER"
WORKER_DISCONNECTED=1
container_running "$WORKER_CONTAINER" || fail "Worker container exited during a network partition"
sleep 3
docker network connect "$WORKER_NETWORK" "$WORKER_CONTAINER"
WORKER_DISCONNECTED=0
wait_for_worker_heartbeat_after "$worker_before_partition"
wait_for_api_ready

mysql_scalar "DELETE FROM users WHERE openId = '$PROBE_OPEN_ID'"
log "PASS: MySQL restart persistence, API fail-closed readiness, API network recovery, and worker network recovery"
