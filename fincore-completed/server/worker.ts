import { runOutboxWorkerOnce } from "./outbox-worker";

const workerId = process.env.OUTBOX_WORKER_ID?.trim()
  || `fincore-worker-${process.env.HOSTNAME || process.pid}`;
const pollMs = Math.max(250, Math.min(30_000, Number(process.env.OUTBOX_POLL_MS || 1000)));
let stopping = false;

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

process.once("SIGTERM", () => { stopping = true; });
process.once("SIGINT", () => { stopping = true; });

async function main() {
  console.info(JSON.stringify({ level: "info", event: "outbox_worker_started", workerId, pollMs }));
  while (!stopping) {
    try {
      const result = await runOutboxWorkerOnce(workerId);
      if (result.dispatched || result.claimed || result.webhook.claimed) {
        console.info(JSON.stringify({ level: "info", event: "outbox_worker_batch", ...result }));
      }
      if (result.claimed === 0 && result.dispatched === 0 && result.webhook.claimed === 0) await sleep(pollMs);
      else await sleep(100);
    } catch (error) {
      const message = error instanceof Error ? error.message : "OUTBOX_WORKER_FAILED";
      console.error(JSON.stringify({ level: "error", event: "outbox_worker_error", workerId, message }));
      await sleep(Math.min(30_000, Math.max(2_000, pollMs * 5)));
    }
  }
  console.info(JSON.stringify({ level: "info", event: "outbox_worker_stopped", workerId }));
}

void main().catch((error: unknown) => {
  console.error("[outbox-worker] Fatal startup error", error);
  process.exitCode = 1;
});
