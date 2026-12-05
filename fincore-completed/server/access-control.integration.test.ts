import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  getSqlPool,
  getUserByOpenId,
  getUserAccessRoles,
  listAccessRoleEvents,
  setUserAccessRole,
  upsertUser,
} from "./db";

const suffix = randomUUID().replaceAll("-", "");
const actorOpenId = `rbac-actor-${suffix}`;
const targetOpenId = `rbac-target-${suffix}`;
let actorId = 0;
let targetId = 0;

describe.skipIf(!process.env.DATABASE_URL)("canonical MySQL five-role RBAC integration", () => {
  beforeAll(async () => {
    await upsertUser({ openId: actorOpenId, name: "RBAC Test Platform Admin", role: "admin" });
    await upsertUser({ openId: targetOpenId, name: "RBAC Test Customer", role: "user" });
    const actor = await getUserByOpenId(actorOpenId);
    const target = await getUserByOpenId(targetOpenId);
    if (!actor || !target) throw new Error("RBAC fixture users were not persisted");
    actorId = actor.id;
    targetId = target.id;
  });

  afterAll(async () => {
    if (!actorId && !targetId) return;
    const pool = await getSqlPool();
    if (!pool) return;
    // Current assignments cascade; the role event journal deliberately survives
    // account deletion, with its actor foreign key set to null.
    await pool.execute("DELETE FROM users WHERE id IN (?, ?)", [actorId || -1, targetId || -1]);
  });

  it("backfills customer/platform roles and applies transactional, audited staff-role changes", async () => {
    expect(await getUserAccessRoles(actorId)).toEqual(["platform_admin"]);
    expect(await getUserAccessRoles(targetId)).toEqual(["customer"]);

    await expect(setUserAccessRole({
      actorUserId: targetId,
      targetUserId: actorId,
      roleName: "support_agent",
      action: "ASSIGN",
      reason: "Customer is not a platform admin",
    })).rejects.toThrow("Only an active platform administrator may change roles");

    await expect(setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "support_agent",
      action: "ASSIGN",
      reason: "Assign read-only support duties",
    })).resolves.toEqual(["support_agent"]);
    expect(await getUserAccessRoles(targetId)).toEqual(["support_agent"]);

    await expect(setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "support_agent",
      action: "REVOKE",
      reason: "Support assignment concluded",
    })).resolves.toEqual(["customer"]);
    expect(await getUserAccessRoles(targetId)).toEqual(["customer"]);

    await setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "finance_admin",
      action: "ASSIGN",
      reason: "Assign finance review responsibilities",
    });
    await setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "platform_admin",
      action: "ASSIGN",
      reason: "Temporary platform administration coverage",
    });
    expect(await getUserAccessRoles(targetId)).toEqual(["finance_admin", "platform_admin"]);

    await setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "platform_admin",
      action: "REVOKE",
      reason: "Temporary platform coverage ended",
    });
    expect(await getUserAccessRoles(targetId)).toEqual(["finance_admin"]);
    const demoted = await getUserByOpenId(targetOpenId);
    expect(demoted?.role).toBe("user");

    const events = await listAccessRoleEvents(200);
    const targetEvents = events.filter(event => event.targetUserId === targetId);
    expect(targetEvents.map(event => event.eventType)).toEqual(expect.arrayContaining([
      "ASSIGNED", "REVOKED",
    ]));
    expect(targetEvents.some(event => event.roleName === "support_agent" && event.reason === "Assign read-only support duties")).toBe(true);
    expect(targetEvents.some(event => event.roleName === "platform_admin" && event.reason === "Temporary platform coverage ended")).toBe(true);
  });

  it("prevents self-role changes and restores customer access after the final staff role is removed", async () => {
    await expect(setUserAccessRole({
      actorUserId: actorId,
      targetUserId: actorId,
      roleName: "platform_admin",
      action: "REVOKE",
      reason: "Attempted self-demotion",
    })).rejects.toThrow("Users cannot change their own access roles");

    await expect(setUserAccessRole({
      actorUserId: actorId,
      targetUserId: targetId,
      roleName: "finance_admin",
      action: "REVOKE",
      reason: "Attempt to leave the user without a role",
    })).resolves.toEqual(["customer"]);
    expect(await getUserAccessRoles(targetId)).toEqual(["customer"]);
  });


  it("protects the role catalogue and serialization guard from runtime mutation", async () => {
    const pool = await getSqlPool();
    if (!pool) throw new Error("MySQL pool unavailable");
    await expect(pool.execute(
      "UPDATE access_roles SET description = 'tampered' WHERE role_name = 'customer'",
    )).rejects.toThrow(/immutable/i);
    await expect(pool.execute(
      "DELETE FROM access_roles WHERE role_name = 'customer'",
    )).rejects.toThrow(/immutable/i);
    await expect(pool.execute(
      "DELETE FROM access_rbac_guard WHERE guard_id = 1",
    )).rejects.toThrow(/immutable/i);
    await expect(pool.execute(
      "UPDATE access_rbac_guard SET guard_id = 2 WHERE guard_id = 1",
    )).rejects.toThrow(/immutable/i);
  });

  it("protects the role-change journal against update and delete", async () => {
    const pool = await getSqlPool();
    if (!pool) throw new Error("MySQL pool unavailable");
    const events = await listAccessRoleEvents(200);
    const event = events.find(item => item.targetUserId === targetId);
    if (!event) throw new Error("Expected an RBAC audit event");
    await expect(pool.execute(
      "UPDATE access_role_events SET reason = 'tampered' WHERE id = ?",
      [event.id],
    )).rejects.toThrow(/append-only/i);
    await expect(pool.execute(
      "DELETE FROM access_role_events WHERE id = ?",
      [event.id],
    )).rejects.toThrow(/append-only/i);
  });

});
