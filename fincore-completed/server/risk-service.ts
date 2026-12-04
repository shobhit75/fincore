import { z } from "zod";

export type RiskServiceRequest = {
  customer_reference: string;
  transfer_reference: string;
  amount: string;
  currency: "INR";
  transaction_count_10m: number;
  transaction_count_24h: number;
  failed_attempts_1h: number;
  is_new_beneficiary: boolean;
};

const riskServiceResponseSchema = z.object({
  customer_reference: z.string().min(1).max(80),
  transfer_reference: z.string().min(1).max(80),
  amount: z.string().regex(/^\\d{1,16}(?:\\.\\d{1,4})?$/),
  currency: z.literal("INR"),
  score: z.number().int().min(0).max(100),
  decision: z.enum(["APPROVE", "REVIEW", "DECLINE"]),
  reasons: z.array(z.object({
    code: z.string().min(1).max(80),
    description: z.string().min(1).max(300),
    points: z.number().int().min(0).max(100),
  }).strict()).max(20),
  ruleset_version: z.string().min(1).max(40),
  is_advisory: z.literal(true),
}).strict();

export type RiskServiceResponse = z.infer<typeof riskServiceResponseSchema>;

export class RiskServiceError extends Error {
  constructor(
    public readonly code:
      | "RISK_SERVICE_NOT_CONFIGURED"
      | "RISK_SERVICE_INVALID_CONFIGURATION"
      | "RISK_SERVICE_TIMEOUT"
      | "RISK_SERVICE_UNAVAILABLE"
      | "RISK_SERVICE_REJECTED"
      | "RISK_SERVICE_INVALID_RESPONSE",
    message: string,
  ) {
    super(message);
    this.name = "RiskServiceError";
  }
}

function serviceEndpoint(): { url: URL; apiKey: string } {
  const configuredUrl = process.env.RISK_SERVICE_URL?.trim();
  const apiKey = process.env.RISK_SERVICE_API_KEY?.trim();
  if (!configuredUrl || !apiKey) {
    throw new RiskServiceError(
      "RISK_SERVICE_NOT_CONFIGURED",
      "The internal risk service is not configured",
    );
  }

  let origin: URL;
  try {
    origin = new URL(configuredUrl);
  } catch {
    throw new RiskServiceError(
      "RISK_SERVICE_INVALID_CONFIGURATION",
      "The internal risk service URL is invalid",
    );
  }

  if (
    !["http:", "https:"].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.search ||
    origin.hash ||
    (origin.pathname !== "/" && origin.pathname !== "")
  ) {
    throw new RiskServiceError(
      "RISK_SERVICE_INVALID_CONFIGURATION",
      "The internal risk service URL must be a plain HTTP(S) origin",
    );
  }

  return { url: new URL("/internal/v1/risk/score", origin), apiKey };
}

/**
 * Calls the private FastAPI service. This function has no ledger/database
 * capability: it sends only opaque references and aggregate synthetic features.
 */
export async function requestRiskScore(input: RiskServiceRequest): Promise<RiskServiceResponse> {
  const { url, apiKey } = serviceEndpoint();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: {
        "Accept": "application/json",
        "Content-Type": "application/json",
        "Authorization": `Bearer ${apiKey}`,
      },
      body: JSON.stringify(input),
      cache: "no-store",
      signal: AbortSignal.timeout(4_000),
    });
  } catch (error) {
    const name = (error as { name?: unknown } | null)?.name;
    if (name === "TimeoutError" || name === "AbortError") {
      throw new RiskServiceError("RISK_SERVICE_TIMEOUT", "The internal risk service timed out");
    }
    throw new RiskServiceError("RISK_SERVICE_UNAVAILABLE", "The internal risk service could not be reached");
  }

  if (!response.ok) {
    if (response.status >= 500) {
      throw new RiskServiceError("RISK_SERVICE_UNAVAILABLE", "The internal risk service is unavailable");
    }
    throw new RiskServiceError("RISK_SERVICE_REJECTED", "The internal risk service rejected the assessment");
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new RiskServiceError("RISK_SERVICE_INVALID_RESPONSE", "The internal risk service returned invalid JSON");
  }

  const parsed = riskServiceResponseSchema.safeParse(payload);
  if (!parsed.success) {
    throw new RiskServiceError("RISK_SERVICE_INVALID_RESPONSE", "The internal risk service response did not match its contract");
  }

  const result = parsed.data;
  if (
    result.customer_reference !== input.customer_reference ||
    result.transfer_reference !== input.transfer_reference ||
    result.amount !== input.amount ||
    result.currency !== input.currency ||
    result.is_advisory !== true
  ) {
    throw new RiskServiceError("RISK_SERVICE_INVALID_RESPONSE", "The internal risk service response did not match the requested transfer");
  }

  return result;
}
