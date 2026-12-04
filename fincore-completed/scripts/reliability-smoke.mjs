#!/usr/bin/env node
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn, execFile } from "node:child_process";
import { promisify } from "node:util";
import mysql from "mysql2/promise";

const execFileAsync = promisify(execFile);
const databaseUrl = process.env.DATABASE_URL;
const mysqlContainerId = process.env.MYSQL_CONTAINER_ID;
const port = Number(process.env.FINCORE_RELIABILITY_PORT ?? "3210");
const baseUrl = `http://127.0.0.1:${port}`;
const probeTable = "fincore_reliability_probes";
const runId = randomUUID();
const committedId = `${runId}:committed`;
const uncommittedId = `${runId}:uncommitted`;
const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

if (!databaseUrl) throw new Error("DATABASE_URL is required");
if (!mysqlContainerId) throw new Error("MYSQL_CONTAINER_ID is required");
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("FINCORE_RELIABILITY_PORT must be a valid TCP port");
}

let appProcess;
let transactionConnection;
let databaseStopped = false;

async function docker(args) {
  const { stdout } = await execFileAsync("docker", args, {
    timeout: 120_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return stdout.trim();
}

async function connectToDatabase() {
  return mysql.createConnection({
    uri: databaseUrl,
    connectTimeout: 5_000,
    enableKeepAlive: true,
  });
}

async function waitForDatabase(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    let connection;
    try {
      connection = await connectToDatabase();
      await connection.query("SELECT 1");
      await connection.end();
      return;
    } catch (error) {
      lastError = error;
      try { await connection?.end(); } catch { /* connection already closed */ }
      await sleep(1_000);
    }
  }
  throw new Error(`MySQL did not become available: ${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

function startApplication() {
  const child = spawn(process.execPath, ["dist/index.js"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      DATABASE_URL: databaseUrl,
      FINCORE_OUTBOX_ENABLED: "false",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk) => process.stdout.write(`[app] ${chunk}`));
  child.stderr.on("data", (chunk) => process.stderr.write(`[app] ${chunk}`));
  child.once("error", (error) => process.stderr.write(`[app] spawn error: ${error.message}\n`));
  return child;
}

async function stopApplication() {
  if (!appProcess || appProcess.exitCode !== null || appProcess.killed) {
    appProcess = undefined;
    return;
  }
  const child = appProcess;
  const exited = new Promise((resolve) => child.once("exit", resolve));
  child.kill("SIGTERM");
  await Promise.race([
    exited,
    sleep(10_000).then(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }),
  ]);
  appProcess = undefined;
}

async function httpStatus(path, timeoutMs = 8_000) {
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { "Cache-Control": "no-cache" },
    });
    return response.status;
  } catch {
    return null;
  }
}

async function waitForStatus(path, expectedStatus, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastStatus = null;
  while (Date.now() < deadline) {
    lastStatus = await httpStatus(path);
    if (lastStatus === expectedStatus) return;
    await sleep(1_000);
  }
  throw new Error(`Expected ${path} to return HTTP ${expectedStatus}; last status was ${lastStatus}`);
}

async function verifyProbeRows(expectCommitted, expectUncommitted) {
  const connection = await connectToDatabase();
  try {
    const [rows] = await connection.execute(
      `SELECT probe_id FROM ${probeTable} WHERE probe_id IN (?, ?)`,
      [committedId, uncommittedId],
    );
    const found = new Set(rows.map((row) => row.probe_id));
    assert.equal(found.has(committedId), expectCommitted, "committed probe row must survive database restart");
    assert.equal(found.has(uncommittedId), expectUncommitted, "interrupted transaction must not leave a partial row");
  } finally {
    await connection.end();
  }
}

async function main() {
  console.log("[reliability] Preparing isolated InnoDB restart probes");
  const setup = await connectToDatabase();
  try {
    await setup.query(
      `CREATE TABLE IF NOT EXISTS ${probeTable} (
        probe_id VARCHAR(80) NOT NULL PRIMARY KEY,
        payload VARCHAR(120) NOT NULL,
        created_at TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)
      ) ENGINE=InnoDB`,
    );
    await setup.execute(
      `INSERT INTO ${probeTable} (probe_id, payload) VALUES (?, ?)`,
      [committedId, "must survive mysql restart and app restart"],
    );
  } finally {
    await setup.end();
  }

  console.log("[reliability] Starting application and verifying initial readiness");
  appProcess = startApplication();
  await waitForStatus("/api/health", 200);
  await waitForStatus("/api/ready", 200);

  console.log("[reliability] Opening an uncommitted InnoDB transaction");
  transactionConnection = await connectToDatabase();
  transactionConnection.on("error", () => {
    // The expected MySQL restart closes this socket while the transaction is open.
  });
  await transactionConnection.beginTransaction();
  await transactionConnection.execute(
    `INSERT INTO ${probeTable} (probe_id, payload) VALUES (?, ?)`,
    [uncommittedId, "must be rolled back after mysql restart"],
  );

  console.log("[reliability] Restarting MySQL while the transaction is uncommitted");
  await docker(["restart", "--time", "2", mysqlContainerId]);
  let staleConnectionError;
  try {
    await transactionConnection.query("SELECT 1");
  } catch (error) {
    staleConnectionError = error;
  }
  assert.ok(staleConnectionError, "the pre-restart MySQL connection must be unusable after restart");
  transactionConnection.destroy();
  transactionConnection = undefined;

  await waitForDatabase();
  await verifyProbeRows(true, false);
  await waitForStatus("/api/ready", 200);
  assert.equal(await httpStatus("/api/health"), 200, "application liveness must remain healthy after database restart");

  console.log("[reliability] Stopping MySQL and checking live readiness/liveness behavior");
  await docker(["stop", "--time", "2", mysqlContainerId]);
  databaseStopped = true;
  await waitForStatus("/api/health", 200);
  await waitForStatus("/api/ready", 503, 75_000);

  console.log("[reliability] Starting MySQL and waiting for readiness recovery");
  await docker(["start", mysqlContainerId]);
  databaseStopped = false;
  await waitForDatabase();
  await waitForStatus("/api/ready", 200);

  console.log("[reliability] Restarting the application process against the persistent database");
  await stopApplication();
  appProcess = startApplication();
  await waitForStatus("/api/health", 200);
  await waitForStatus("/api/ready", 200);
  await verifyProbeRows(true, false);

  console.log("[reliability] PASS: committed data survived MySQL and app restarts; interrupted work rolled back; readiness failed closed and recovered");
}

try {
  await main();
} finally {
  try { transactionConnection?.destroy(); } catch { /* already disconnected */ }
  if (databaseStopped) {
    try { await docker(["start", mysqlContainerId]); } catch (error) {
      process.stderr.write(`[reliability] Could not restart MySQL during cleanup: ${String(error)}\n`);
    }
  }
  try { await waitForDatabase(30_000); } catch { /* preserve the original failure */ }
  try {
    const cleanup = await connectToDatabase();
    try {
      await cleanup.execute(
        `DELETE FROM ${probeTable} WHERE probe_id IN (?, ?)`,
        [committedId, uncommittedId],
      );
    } finally {
      await cleanup.end();
    }
  } catch (error) {
    process.stderr.write(`[reliability] Probe cleanup warning: ${String(error)}\n`);
  }
  await stopApplication();
}
