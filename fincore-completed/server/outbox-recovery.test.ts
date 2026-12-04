import { afterEach, expect, it, vi } from "vitest";
import { appRouter } from "./routers";

vi.mock("./outbox-storage", () => ({
  requeueDeadLetterOutboxEvent: vi.fn(),
}));

import { requeueDeadLetterOutboxEvent } from "./outbox-storage";

afterEach(() => vi.clearAllMocks());

const context = (user: unknown) => ({
  req: {} as never,
  res: {} as never,
  user: user as never,
});

it("requeues a dead-letter event using the authenticated administrator as actor", async () => {
  vi.mocked(requeueDeadLetterOutboxEvent).mockResolvedValue({
    eventId: 81,
    requeued: true,
    previousAttemptCount: 8,
    previousLastError: "HTTP_503",
    requeuedAt: "2026-12-04T18:00:00.000Z",
  });

  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await expect(caller.operations.requeueDeadLetter({
    eventId: 81,
    reason: "Receiver outage resolved; safe to retry",
  })).resolves.toMatchObject({ eventId: 81, requeued: true });

  expect(requeueDeadLetterOutboxEvent).toHaveBeenCalledWith(
    81,
    17,
    "Receiver outage resolved; safe to retry",
  );
});

it("rejects customers and anonymous callers before dead-letter recovery", async () => {
  const customer = appRouter.createCaller(context({ id: 18, role: "user" }));
  await expect(customer.operations.requeueDeadLetter({
    eventId: 81,
    reason: "Unauthorized requeue attempt",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });

  const anonymous = appRouter.createCaller(context(null));
  await expect(anonymous.operations.requeueDeadLetter({
    eventId: 81,
    reason: "Anonymous requeue attempt",
  })).rejects.toMatchObject({ code: "FORBIDDEN" });

  expect(requeueDeadLetterOutboxEvent).not.toHaveBeenCalled();
});

it("validates the event ID and requires an explicit recovery reason", async () => {
  const caller = appRouter.createCaller(context({ id: 17, role: "admin" }));
  await expect(caller.operations.requeueDeadLetter({
    eventId: 0,
    reason: "No",
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });

  await expect(caller.operations.requeueDeadLetter({
    eventId: 81,
    reason: "  ",
  })).rejects.toMatchObject({ code: "BAD_REQUEST" });

  expect(requeueDeadLetterOutboxEvent).not.toHaveBeenCalled();
});
