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


  it("keeps every customer REST route represented in OpenAPI with its auth and input contract", async () => {
    const raw = await readFile(new URL("../openapi/fincore-ledger.openapi.json", import.meta.url), "utf8");
    const spec = JSON.parse(raw);
    const routes = [
      ["GET", "/v1/customer/wallets", "200"],
      ["GET", "/v1/customer/wallets/{walletId}/balance", "200"],
      ["GET", "/v1/customer/wallets/{walletId}/statement", "200"],
      ["GET", "/v1/customer/beneficiaries", "200"],
      ["POST", "/v1/customer/beneficiaries", "201"],
      ["GET", "/v1/customer/transfers", "200"],
      ["POST", "/v1/customer/transfers", "201"],
      ["GET", "/v1/customer/me", "200"],
      ["POST", "/v1/customer/logout", "200"],
      ["GET", "/v1/customer/sessions", "200"],
      ["POST", "/v1/customer/sessions/{sessionId}/revoke", "200"],
      ["POST", "/v1/customer/sessions/revoke-others", "200"],
      ["GET", "/v1/customer/beneficiary-requests", "200"],
      ["POST", "/v1/customer/beneficiary-requests/{requestId}/approve", "200"],
      ["POST", "/v1/customer/beneficiary-requests/{requestId}/reject", "200"],
      ["GET", "/v1/customer/wallet-ownership/recovery-requests", "200"],
      ["GET", "/v1/customer/wallet-ownership/history", "200"],
      ["POST", "/v1/customer/wallet-ownership/recovery-requests/{requestId}/confirm", "200"],
      ["POST", "/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline", "200"],
      ["POST", "/v1/customer/wallets/{walletId}/release", "200"],
    ] as const;

    for (const [method, path, successStatus] of routes) {
      const operation = spec.paths[path]?.[method.toLowerCase()];
      expect(operation, `Missing OpenAPI operation: ${method} ${path}`).toBeDefined();
      expect(operation.responses[successStatus], `Missing success response: ${method} ${path}`).toBeDefined();
      expect(operation.responses["401"], `Missing unauthenticated response: ${method} ${path}`).toBeDefined();
      expect(operation.responses["403"], `Missing forbidden response: ${method} ${path}`).toBeDefined();

      const pathParameters = [...path.matchAll(/\\{([^}]+)\\}/g)].map((match) => match[1]);
      const documentedPathParameters = (operation.parameters ?? [])
        .filter((parameter: { in?: string }) => parameter.in === "path")
        .map((parameter: { name: string }) => parameter.name);
      expect(documentedPathParameters.sort()).toEqual(pathParameters.sort());
    }

    const beneficiaryCreate = spec.paths["/v1/customer/beneficiaries"].post;
    expect(beneficiaryCreate.requestBody.required).toBe(true);
    expect(beneficiaryCreate.requestBody.content["application/json"].schema)
      .toEqual({ $ref: "#/components/schemas/CreateBeneficiary" });

    const transfer = spec.paths["/v1/customer/transfers"].post;
    expect(transfer.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: "Idempotency-Key",
        in: "header",
        required: true,
        schema: expect.objectContaining({ type: "string", minLength: 1, maxLength: 255 }),
      }),
    ]));
    expect(transfer.requestBody.content["application/json"].schema)
      .toEqual({ $ref: "#/components/schemas/CustomerTransfer" });

    expect(spec.paths["/v1/customer/wallet-ownership/recovery-requests/{requestId}/decline"]
      .post.requestBody.content["application/json"].schema)
      .toEqual({ $ref: "#/components/schemas/WalletOwnershipRejection" });
    expect(spec.paths["/v1/customer/wallets/{walletId}/release"]
      .post.requestBody.content["application/json"].schema)
      .toEqual({ $ref: "#/components/schemas/WalletOwnershipRelease" });
  });

  it("contains an importable Postman collection and environment", async () => {
    const collection = JSON.parse(await readFile(new URL("../postman/FinCore-Ledger-Operations.postman_collection.json", import.meta.url), "utf8"));
    const environment = JSON.parse(await readFile(new URL("../postman/FinCore-Local.postman_environment.json", import.meta.url), "utf8"));
    expect(collection.info.schema).toContain("collection/v2.1.0");
    expect(collection.item.length).toBeGreaterThan(0);
    expect(environment.values.some((value: { key: string }) => value.key === "sessionToken")).toBe(true);
  });
});
