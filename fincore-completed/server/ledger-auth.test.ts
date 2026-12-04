import { expect, it } from "vitest";
import { appRouter } from "./routers";

it("rejects unauthenticated and non-admin access to ledger procedures", async () => {
  const anonymous = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: null,
  });
  await expect(anonymous.ledger.transfers()).rejects.toMatchObject({ code: "FORBIDDEN" });

  const customer = appRouter.createCaller({
    req: {} as never,
    res: {} as never,
    user: { id: 123, role: "user" } as never,
  });
  await expect(customer.ledger.transfers()).rejects.toMatchObject({ code: "FORBIDDEN" });
});
