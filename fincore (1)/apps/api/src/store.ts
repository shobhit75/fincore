import { randomUUID } from "node:crypto";
import type { AuditLog, Beneficiary, CustomerProfile, MfaChallenge, RefreshToken, RoleName, Session, User, UserWithAccess, Wallet, WalletLimit } from "./types.js";
import { hashSecret } from "./common/security/crypto.js";

export const ROLE_PERMISSIONS: Record<RoleName, string[]> = {
  customer: ["customer:read", "customer:write", "wallet:read", "beneficiary:read", "beneficiary:write"],
  support_agent: ["customer:read", "wallet:read", "beneficiary:read"],
  operations_analyst: ["customer:read", "wallet:read", "audit:read", "operations:read"],
  finance_admin: ["customer:read", "wallet:read", "audit:read", "operations:read", "finance:read"],
  platform_admin: ["customer:read", "customer:write", "wallet:read", "beneficiary:read", "beneficiary:write", "audit:read", "operations:read", "finance:read", "platform:write"]
};

export class FinCoreStore {
  users = new Map<string, User>();
  roles = new Map<string, RoleName[]>();
  profiles = new Map<string, CustomerProfile>();
  wallets = new Map<string, Wallet>();
  walletLimits = new Map<string, WalletLimit>();
  beneficiaries = new Map<string, Beneficiary>();
  sessions = new Map<string, Session>();
  refreshTokens = new Map<string, RefreshToken>();
  mfaChallenges = new Map<string, MfaChallenge>();
  auditLogs: AuditLog[] = [];

  constructor() {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Project 2 identity store is process-memory only. Do not run it in production before a durable repository adapter is implemented.");
    }
    this.seed();
  }

  now(): string { return new Date().toISOString(); }

  seed(): void {
    const jane = this.createUser("jane.park@fincore.test", "Jane Park", "+1 415 555 0198", "DemoPass123!", ["customer"]);
    const marcus = this.createUser("marcus.lee@fincore.test", "Marcus Lee", "+1 646 555 0142", "DemoPass123!", ["customer"]);
    const ops = this.createUser("ops@fincore.test", "Ari Morgan", "+1 212 555 0100", "OpsConsole#42", ["operations_analyst"]);
    const admin = this.createUser("admin@fincore.test", "Sam Rivera", "+1 312 555 0100", "AdminConsole#42", ["platform_admin"]);
    this.addWallet(jane.profile.id, "USD", "ACTIVE");
    this.addWallet(jane.profile.id, "EUR", "ACTIVE");
    this.addWallet(marcus.profile.id, "USD", "FROZEN");
    this.addWallet(ops.profile.id, "USD", "ACTIVE");
    this.addBeneficiary(jane.profile.id, "Northstar Treasury", this.findWalletForCustomer(marcus.profile.id)!.id);
    this.addBeneficiary(jane.profile.id, "Atlas Savings", this.findWalletForCustomer(jane.profile.id)!.id);
    this.audit("system", "SEED_COMPLETE", "system", undefined, "seed", { users: 4, wallets: 4, roles: 5 });
    this.audit(admin.user.id, "ROLE_ACCESS_REVIEWED", "user", admin.user.id, "seed", { role: "platform_admin" });
    this.audit(ops.user.id, "LOGIN_SUCCESS", "session", undefined, "seed", { role: "operations_analyst" });
  }

  createUser(email: string, fullName: string, phone: string, password: string, roles: RoleName[]): { user: User; profile: CustomerProfile } {
    const user: User = { id: randomUUID(), email: email.toLowerCase(), passwordHash: hashSecret(password), status: "ACTIVE", failedLoginCount: 0, createdAt: this.now() };
    const profile: CustomerProfile = { id: randomUUID(), userId: user.id, fullName, phone, mfaEnabled: false, createdAt: this.now(), updatedAt: this.now() };
    this.users.set(user.id, user);
    this.roles.set(user.id, roles);
    this.profiles.set(user.id, profile);
    return { user, profile };
  }

  addWallet(customerId: string, currency: string, status: Wallet["status"]): Wallet {
    const wallet: Wallet = { id: randomUUID(), customerId, currency, status, createdAt: this.now() };
    this.wallets.set(wallet.id, wallet);
    this.walletLimits.set(wallet.id, { walletId: wallet.id, perTransferLimit: "2500.0000", dailyLimit: "10000.0000" });
    return wallet;
  }

  addBeneficiary(customerId: string, name: string, walletId: string): Beneficiary {
    const beneficiary: Beneficiary = { id: randomUUID(), customerId, name, walletId, status: "ACTIVE", createdAt: this.now(), updatedAt: this.now() };
    this.beneficiaries.set(beneficiary.id, beneficiary);
    return beneficiary;
  }

  findWalletForCustomer(customerId: string): Wallet | undefined { return [...this.wallets.values()].find((wallet) => wallet.customerId === customerId); }

  getAccess(userId: string): UserWithAccess | undefined {
    const user = this.users.get(userId);
    if (!user) return undefined;
    const roles = this.roles.get(userId) ?? [];
    return { ...user, roles, permissions: [...new Set(roles.flatMap((role) => ROLE_PERMISSIONS[role]))] };
  }

  audit(actorId: string | undefined, action: string, targetType: string, targetId: string | undefined, requestId: string, metadata: Record<string, unknown>): AuditLog {
    const entry: AuditLog = { id: randomUUID(), actorId, action, targetType, targetId, requestId, metadata, createdAt: this.now() };
    this.auditLogs.unshift(entry);
    return entry;
  }

  overview(): Record<string, unknown> {
    const activeUsers = [...this.users.values()].filter((user) => user.status === "ACTIVE").length;
    const mfaUsers = [...this.profiles.values()].filter((profile) => profile.mfaEnabled).length;
    return {
      activeCustomers: activeUsers,
      wallets: this.wallets.size,
      beneficiaries: this.beneficiaries.size,
      mfaCoverage: `${Math.round((mfaUsers / Math.max(this.profiles.size, 1)) * 100)}%`,
      auditEvents: this.auditLogs.length,
      sessions: [...this.sessions.values()].filter((session) => !session.revokedAt && session.expiresAt > Date.now()).length,
      users: [...this.profiles.values()].map((profile) => {
        const user = this.users.get(profile.userId)!;
        return { id: user.id, name: profile.fullName, email: user.email, status: user.status, mfa: profile.mfaEnabled, role: this.roles.get(user.id)?.[0] ?? "customer" };
      }),
      walletsByCurrency: [...this.wallets.values()].reduce<Record<string, number>>((acc, wallet) => { acc[wallet.currency] = (acc[wallet.currency] ?? 0) + 1; return acc; }, {}),
      recentAudit: this.auditLogs.slice(0, 7).map((log) => ({ ...log, actor: log.actorId ? this.users.get(log.actorId)?.email ?? "system" : "system" }))
    };
  }
}

export const store = new FinCoreStore();
