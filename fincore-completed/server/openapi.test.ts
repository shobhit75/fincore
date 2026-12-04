import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

describe("API documentation artifacts", () => {
  it("contains a valid OpenAPI 3.1 document for the implemented REST routes", async () => {
    const raw = await readFile(new URL("../openapi/fincore-ledger.openapi.json", import.meta.url), "utf8");
    const spec = JSON.parse(raw);
    expect(spec.openapi).toBe("3.1.0");
    expect(spec.paths["/v1/ledger/transfers"].get).toBeDefined();
    expect(spec.paths["/v1/ledger/transfers"].post).toBeDefined();
    expect(spec.paths["/v1/risk/assessments"].get).toBeDefined();
    expect(spec.paths["/v1/operations/snapshot"].get).toBeDefined();
    expect(spec.paths["/v1/operations/payment-intents"].get).toBeDefined();
    expect(spec.paths["/v1/customer/payment-intents/{reference}/refunds"].post).toBeDefined();
    expect(spec.paths["/v1/customer/payment-intents/{reference}/disputes"].post).toBeDefined();
    expect(spec.paths["/v1/customer/sessions"].get).toBeDefined();
    expect(spec.paths["/v1/customer/sessions/{sessionId}/revoke"].post).toBeDefined();
    expect(spec.paths["/v1/customer/sessions/revoke-others"].post).toBeDefined();
    expect(spec.paths["/v1/customer/beneficiary-requests"].get).toBeDefined();
    expect(spec.paths["/v1/customer/beneficiary-requests/{requestId}/approve"].post).toBeDefined();
    expect(spec.paths["/v1/customer/beneficiary-requests/{requestId}/reject"].post).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests"].get).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/history"].get).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests/{requestId}/confirm"].post).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline"].post).toBeDefined();
    expect(spec.paths["/v1/customer/wallets/{walletId}/release"].post).toBeDefined();
    expect(spec.paths["/v1/operations/reconciliation"].post).toBeDefined();
    expect(spec.paths["/v1/operations/outbox/deliveries/{id}/retry"].post).toBeDefined();
    expect(spec.paths["/v1/operations/outbox/webhook-deliveries"].get).toBeDefined();
    expect(spec.paths["/v1/operations/outbox/webhook-deliveries/{id}/retry"].post).toBeDefined();
    expect(spec.paths["/v1/operations/audit"].get).toBeDefined();
    expect(spec.paths["/ready"].get.responses["503"]).toBeDefined();
  });

  it("contains an importable Postman collection and environment", async () => {
    const collection = JSON.parse(await readFile(new URL("../postman/FinCore-Ledger-Operations.postman_collection.json", import.meta.url), "utf8"));
    const environment = JSON.parse(await readFile(new URL("../postman/FinCore-Local.postman_environment.json", import.meta.url), "utf8"));
    expect(collection.info.schema).toContain("collection/v2.1.0");
    expect(collection.item.length).toBeGreaterThan(0);
    expect(collection.item.some((group: { name: string }) => group.name === "Sandbox Payments")).toBe(true);
    expect(environment.values.some((value: { key: string }) => value.key === "sessionToken")).toBe(true);
  });
});
