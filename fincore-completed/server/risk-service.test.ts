import { afterEach, describe, expect, it, vi } from "vitest";
import { requestRiskScore, RiskServiceError, type RiskServiceRequest } from "./risk-service";

const input: RiskServiceRequest = {
  customer_reference: "customer_41",
  transfer_reference: "trf_test_001",
  amount: "125.2500",
  currency: "INR",
  transaction_count_10m: 5,
  transaction_count_24h: 9,
  failed_attempts_1h: 0,
  is_new_beneficiary: true,
};

const successBody = {
  customer_reference: input.customer_reference,
  transfer_reference: input.transfer_reference,
  amount: input.amount,
  currency: "INR",
  score: 40,
  decision: "REVIEW",
  reasons: [{ code: "HIGH_TRANSACTION_VELOCITY", description: "Elevated transfer velocity", points: 30 }],
  ruleset_version: "test-rules-v1",
  is_advisory: true,
};

const originalUrl = process.env.RISK_SERVICE_URL;
const originalKey = process.env.RISK_SERVICE_API_KEY;

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalUrl === undefined) delete process.env.RISK_SERVICE_URL;
  else process.env.RISK_SERVICE_URL = originalUrl;
  if (originalKey === undefined) delete process.env.RISK_SERVICE_API_KEY;
  else process.env.RISK_SERVICE_API_KEY = originalKey;
});

describe("FastAPI risk service client", () => {
  it("sends only the typed feature request with server-side bearer authentication", async () => {
    process.env.RISK_SERVICE_URL = "http://risk.internal:8000";
    process.env.RISK_SERVICE_API_KEY = "server-only-test-key";
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify(successBody), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }));
    vi.stubGlobal("fetch", fetchMock);

    const result = await requestRiskScore(input);

    expect(result).toMatchObject({ score: 40, decision: "REVIEW", is_advisory: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [URL, RequestInit];
    expect(String(url)).toBe("http://risk.internal:8000/internal/v1/risk/score");
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer server-only-test-key");
    expect(JSON.parse(String(init.body))).toEqual(input);
    expect(init.cache).toBe("no-store");
    expect(init.signal).toBeDefined();
  });

  it("fails closed when internal service configuration is absent", async () => {
    delete process.env.RISK_SERVICE_URL;
    delete process.env.RISK_SERVICE_API_KEY;
    await expect(requestRiskScore(input)).rejects.toMatchObject({
      code: "RISK_SERVICE_NOT_CONFIGURED",
    });
  });

  it("rejects invalid service origins and does not call fetch", async () => {
    process.env.RISK_SERVICE_URL = "http://risk.internal:8000/path";
    process.env.RISK_SERVICE_API_KEY = "server-only-test-key";
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await expect(requestRiskScore(input)).rejects.toMatchObject({
      code: "RISK_SERVICE_INVALID_CONFIGURATION",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("maps an upstream timeout to a stable persisted error code", async () => {
    process.env.RISK_SERVICE_URL = "http://risk.internal:8000";
    process.env.RISK_SERVICE_API_KEY = "server-only-test-key";
    const timeout = Object.assign(new Error("timeout"), { name: "TimeoutError" });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(timeout));
    await expect(requestRiskScore(input)).rejects.toBeInstanceOf(RiskServiceError);
    await expect(requestRiskScore(input)).rejects.toMatchObject({ code: "RISK_SERVICE_TIMEOUT" });
  });

  it("does not accept a result for a different transfer or amount", async () => {
    process.env.RISK_SERVICE_URL = "http://risk.internal:8000";
    process.env.RISK_SERVICE_API_KEY = "server-only-test-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({
      ...successBody,
      amount: "125.25",
    }), { status: 200 })));
    await expect(requestRiskScore(input)).rejects.toMatchObject({
      code: "RISK_SERVICE_INVALID_RESPONSE",
    });
  });

  it("maps upstream 5xx responses to an unavailable result", async () => {
    process.env.RISK_SERVICE_URL = "http://risk.internal:8000";
    process.env.RISK_SERVICE_API_KEY = "server-only-test-key";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 })));
    await expect(requestRiskScore(input)).rejects.toMatchObject({
      code: "RISK_SERVICE_UNAVAILABLE",
    });
  });
});
