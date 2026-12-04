import { createHmac, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";

export type PersistedTestWebhookEvent = {
  eventId: string;
  eventType: string;
  payload: string;
  receivedAt: Date;
};

export type TestWebhookPersistResult = "inserted" | "duplicate" | "conflict";

export type SignedWebhookTestReceiver = {
  url: string;
  setUnavailable(unavailable: boolean): void;
  close(): Promise<void>;
};

class PayloadTooLargeError extends Error {}

function respond(response: ServerResponse, status: number, body: Record<string, unknown>): void {
  response.writeHead(status, {
    "Cache-Control": "no-store",
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(body));
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name.toLowerCase()];
  return typeof value === "string" ? value : undefined;
}

function readRawBody(request: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let oversized = false;

    request.on("data", (chunk: Buffer | string) => {
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > maxBytes) {
        oversized = true;
        chunks.length = 0;
        return;
      }
      if (!oversized) chunks.push(bytes);
    });
    request.once("end", () => {
      if (oversized) reject(new PayloadTooLargeError("Receiver body limit exceeded"));
      else resolve(Buffer.concat(chunks, size));
    });
    request.once("error", reject);
    request.once("aborted", () => reject(new Error("Request aborted")));
  });
}

/**
 * Test-only receiver for exercising FinCore's outbound webhook contract.
 * It is deliberately not imported by the application or worker runtime.
 */
export async function startSignedWebhookTestReceiver(options: {
  signingSecret: string;
  persistOnce(event: PersistedTestWebhookEvent): Promise<TestWebhookPersistResult>;
  now?: () => Date;
  replayToleranceSeconds?: number;
  maxBodyBytes?: number;
}): Promise<SignedWebhookTestReceiver> {
  const now = options.now ?? (() => new Date());
  const replayToleranceSeconds = options.replayToleranceSeconds ?? 300;
  const maxBodyBytes = options.maxBodyBytes ?? 1_048_576;
  let unavailable = false;

  if (Buffer.byteLength(options.signingSecret, "utf8") < 32) {
    throw new Error("Test receiver signing secret must contain at least 32 UTF-8 bytes");
  }
  if (!Number.isSafeInteger(replayToleranceSeconds) || replayToleranceSeconds < 1) {
    throw new Error("Replay tolerance must be a positive safe integer");
  }
  if (!Number.isSafeInteger(maxBodyBytes) || maxBodyBytes < 1) {
    throw new Error("Maximum body size must be a positive safe integer");
  }

  const server: Server = createServer((request, response) => {
    void (async () => {
      if (request.method !== "POST") {
        respond(response, 405, { error: "METHOD_NOT_ALLOWED" });
        return;
      }

      if (header(request, "content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
        respond(response, 415, { error: "UNSUPPORTED_MEDIA_TYPE" });
        return;
      }

      const eventId = header(request, "x-fincore-event-id");
      const eventType = header(request, "x-fincore-event-type");
      const timestampHeader = header(request, "x-fincore-timestamp");
      const signatureHeader = header(request, "x-fincore-signature");
      if (
        !eventId
        || !/^[1-9][0-9]{0,19}$/.test(eventId)
        || !eventType
        || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(eventType)
        || !timestampHeader
        || !/^[0-9]{1,12}$/.test(timestampHeader)
        || !signatureHeader
      ) {
        respond(response, 401, { error: "INVALID_SIGNATURE" });
        return;
      }

      const signatureMatch = /^t=([0-9]{1,12}),v1=([a-f0-9]{64})$/.exec(signatureHeader);
      const timestamp = Number(timestampHeader);
      if (
        !Number.isSafeInteger(timestamp)
        || timestamp < 1
        || !signatureMatch
        || signatureMatch[1] !== timestampHeader
      ) {
        respond(response, 401, { error: "INVALID_SIGNATURE" });
        return;
      }

      const currentTimestamp = Math.floor(now().getTime() / 1_000);
      if (Math.abs(currentTimestamp - timestamp) > replayToleranceSeconds) {
        respond(response, 401, { error: "STALE_TIMESTAMP" });
        return;
      }

      let rawBody: Buffer;
      try {
        rawBody = await readRawBody(request, maxBodyBytes);
      } catch (error) {
        respond(response, error instanceof PayloadTooLargeError ? 413 : 400, {
          error: error instanceof PayloadTooLargeError ? "PAYLOAD_TOO_LARGE" : "INVALID_REQUEST_BODY",
        });
        return;
      }

      const expectedDigest = createHmac("sha256", options.signingSecret)
        .update(`${timestampHeader}.${eventId}.${eventType}.`, "utf8")
        .update(rawBody)
        .digest();
      const suppliedDigest = Buffer.from(signatureMatch[2], "hex");
      if (suppliedDigest.length !== expectedDigest.length || !timingSafeEqual(expectedDigest, suppliedDigest)) {
        respond(response, 401, { error: "INVALID_SIGNATURE" });
        return;
      }

      const payload = rawBody.toString("utf8");
      try {
        JSON.parse(payload);
      } catch {
        respond(response, 400, { error: "INVALID_JSON" });
        return;
      }

      if (unavailable) {
        respond(response, 503, { error: "RECEIVER_UNAVAILABLE" });
        return;
      }

      let result: TestWebhookPersistResult;
      try {
        result = await options.persistOnce({
          eventId,
          eventType,
          payload,
          receivedAt: now(),
        });
      } catch {
        // Receiver storage errors are retryable; never leak database details.
        respond(response, 503, { error: "RECEIVER_STORAGE_UNAVAILABLE" });
        return;
      }

      if (result === "inserted") respond(response, 202, { accepted: true });
      else if (result === "duplicate") respond(response, 200, { accepted: true, duplicate: true });
      else respond(response, 409, { error: "IDEMPOTENCY_CONFLICT" });
    })().catch(() => {
      if (response.headersSent) response.destroy();
      else respond(response, 400, { error: "INVALID_REQUEST" });
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error) => reject(error);
    server.once("error", onError);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", onError);
      resolve();
    });
  });

  const address = server.address();
  if (!address || typeof address === "string") {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw new Error("Test receiver did not bind to a TCP address");
  }

  return {
    url: `http://127.0.0.1:${(address as AddressInfo).port}/fincore/events`,
    setUnavailable(value) {
      unavailable = value;
    },
    close() {
      return new Promise<void>((resolve, reject) => {
        server.close((error) => error ? reject(error) : resolve());
      });
    },
  };
}
