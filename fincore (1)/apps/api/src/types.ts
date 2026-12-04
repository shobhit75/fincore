import type { Request } from "express";

export type UserStatus = "ACTIVE" | "LOCKED" | "SUSPENDED";
export type WalletStatus = "ACTIVE" | "FROZEN" | "CLOSED";
export type BeneficiaryStatus = "ACTIVE" | "DISABLED";
export type RoleName = "customer" | "support_agent" | "operations_analyst" | "finance_admin" | "platform_admin";

export interface User {
  id: string;
  email: string;
  passwordHash: string;
  status: UserStatus;
  failedLoginCount: number;
  lockedUntil?: number;
  createdAt: string;
}

export interface Session {
  id: string;
  userId: string;
  userAgent: string;
  expiresAt: number;
  revokedAt?: number;
  mfaVerified?: boolean;
  createdAt: string;
}

export interface RefreshToken {
  id: string;
  sessionId: string;
  tokenHash: string;
  expiresAt: number;
  usedAt?: number;
}

export interface CustomerProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string;
  mfaEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Wallet {
  id: string;
  customerId: string;
  currency: string;
  status: WalletStatus;
  createdAt: string;
}

export interface WalletLimit {
  walletId: string;
  perTransferLimit: string;
  dailyLimit: string;
}

export interface Beneficiary {
  id: string;
  customerId: string;
  name: string;
  walletId: string;
  status: BeneficiaryStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  actorId?: string;
  action: string;
  targetType: string;
  targetId?: string;
  requestId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface MfaChallenge {
  id: string;
  userId: string;
  codeHash: string;
  attempts: number;
  expiresAt: number;
  verifiedAt?: number;
}

export interface UserWithAccess extends User {
  roles: RoleName[];
  permissions: string[];
}

export interface AuthenticatedRequest extends Request {
  requestId: string;
  auth?: {
    user: UserWithAccess;
    session: Session;
  };
}

declare global {
  namespace Express {
    interface Request {
      requestId: string;
      auth?: AuthenticatedRequest["auth"];
    }
  }
}
