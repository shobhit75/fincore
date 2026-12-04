const CONNECTION_LOST_CODES = new Set([
  "PROTOCOL_CONNECTION_LOST",
  "ECONNRESET",
  "EPIPE",
]);

function isConnectionLost(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && CONNECTION_LOST_CODES.has(code);
}

function isReadStatement(query: unknown): boolean {
  const sql = typeof query === "string" ? query : (query as { sql?: unknown } | null)?.sql;
  return typeof sql === "string" && /^\\s*(select|show)\\b/i.test(sql);
}

/**
 * A retry is safe only when the failed operation is an explicit read and
 * the transport error proves that its connection was lost. Writes are never
 * replayed because a lost acknowledgement cannot prove whether they committed.
 *
 * Keep this policy deliberately conservative: statements beginning with
 * WITH, CALL, or any write verb are not retried.
 */
export function shouldRetryDatabaseRead(query: unknown, error: unknown): boolean {
  return isReadStatement(query) && isConnectionLost(error);
}
