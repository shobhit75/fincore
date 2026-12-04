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
    expect(spec.paths["/v1/customer/beneficiaries"].post.description).toContain("must approve");
    expect(spec.paths["/v1/customer/beneficiary-requests"].get).toBeDefined();
    expect(spec.paths["/v1/customer/beneficiary-requests/{requestId}/approve"].post).toBeDefined();
    expect(spec.paths["/v1/customer/beneficiary-requests/{requestId}/reject"].post).toBeDefined();
    expect(spec.paths["/v1/ledger/wallet-ownership/recovery-requests"].get).toBeDefined();
    expect(spec.paths["/v1/ledger/wallet-ownership/recovery-requests"].post.description).toContain("A second administrator must approve");
    expect(spec.paths["/v1/ledger/wallet-ownership/recovery-requests/{requestId}/approve"].post).toBeDefined();
    expect(spec.paths["/v1/ledger/wallet-ownership/recovery-requests/{requestId}/reject"].post).toBeDefined();
    expect(spec.paths["/v1/ledger/wallet-ownership/events"].get).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests"].get).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests/{requestId}/confirm"].post).toBeDefined();
    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline"].post).toBeDefined();
    expect(spec.paths["/v1/customer/wallets/{walletId}/release"].post.description).toContain("zero ledger balance");
    expect(spec.components.schemas.WalletOwnershipEventItem).toBeDefined();
    expect(spec.components.schemas.CustomerOwnershipRecoveryRequestItem).toBeDefined();
  });

  it("contains an importable Postman collection and environment", async () => {
    const collection = JSON.parse(await readFile(new URL("../postman/FinCore-Ledger-Operations.postman_collection.json", import.meta.url), "utf8"));
    const environment = JSON.parse(await readFile(new URL("../postman/FinCore-Local.postman_environment.json", import.meta.url), "utf8"));
    expect(collection.info.schema).toContain("collection/v2.1.0");
    expect(collection.item.length).toBeGreaterThan(0);
    expect(environment.values.some((value: { key: string }) => value.key === "sessionToken")).toBe(true);
  });
});
