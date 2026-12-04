import {
  bigint,
  decimal,
  int,
  index,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
} from "drizzle-orm/mysql-core";

export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  email: varchar("email", { length: 320 }),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export const ledgerAccounts = mysqlTable("ledger_accounts", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  walletId: varchar("wallet_id", { length: 64 }),
  accountCode: varchar("account_code", { length: 96 }).notNull().unique(),
  accountType: mysqlEnum("account_type", ["ASSET", "LIABILITY", "REVENUE", "SUSPENSE"]).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  status: mysqlEnum("status", ["ACTIVE", "FROZEN", "CLOSED"]).notNull().default("ACTIVE"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  // wallet_owners references wallet_id; MySQL requires the referenced key
  // to be indexed, and migration 0003 already creates this unique index.
  walletUnique: uniqueIndex("ledger_accounts_wallet_unique").on(table.walletId),
}));

export const walletBeneficiaries = mysqlTable("wallet_beneficiaries", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  recipientUserId: int("recipient_user_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  alias: varchar("alias", { length: 80 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "ACTIVE", "REJECTED"]).default("PENDING").notNull(),
  verifiedAt: timestamp("verified_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  userWalletUnique: uniqueIndex("wallet_beneficiaries_user_wallet_unique").on(table.userId, table.walletId),
  userLookup: index("wallet_beneficiaries_user_idx").on(table.userId),
  recipientStatusLookup: index("wallet_beneficiaries_recipient_status_idx").on(table.recipientUserId, table.status),
  userStatusLookup: index("wallet_beneficiaries_user_status_idx").on(table.userId, table.status),
}));

export const walletOwners = mysqlTable("wallet_owners", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  walletUnique: uniqueIndex("wallet_owners_wallet_unique").on(table.walletId),
  userLookup: index("wallet_owners_user_idx").on(table.userId),
}));


export const walletOwnershipRecoveryRequests = mysqlTable("wallet_ownership_recovery_requests", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  previousOwnerUserId: int("previous_owner_user_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  ownershipSnapshotEventId: bigint("ownership_snapshot_event_id", { mode: "number" }),
  targetUserId: int("target_user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  requestedByAdminId: int("requested_by_admin_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  approvedByAdminId: int("approved_by_admin_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  rejectedByAdminId: int("rejected_by_admin_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  rejectedByUserId: int("rejected_by_user_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  status: mysqlEnum("status", ["PENDING_APPROVAL", "PENDING_RECIPIENT_CONFIRMATION", "COMPLETED", "REJECTED"]).default("PENDING_APPROVAL").notNull(),
  reason: varchar("reason", { length: 255 }).notNull(),
  rejectionReason: varchar("rejection_reason", { length: 255 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  approvedAt: timestamp("approved_at"),
  rejectedAt: timestamp("rejected_at"),
  confirmedAt: timestamp("confirmed_at"),
  completedAt: timestamp("completed_at"),
}, table => ({
  statusCreated: index("wallet_ownership_recovery_status_created_idx").on(table.status, table.createdAt),
  walletStatus: index("wallet_ownership_recovery_wallet_status_idx").on(table.walletId, table.status),
  targetStatus: index("wallet_ownership_recovery_target_status_idx").on(table.targetUserId, table.status),
}));

export const walletOwnershipEvents = mysqlTable("wallet_ownership_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  previousOwnerUserId: int("previous_owner_user_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  newOwnerUserId: int("new_owner_user_id").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  actorUserId: int("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  eventType: mysqlEnum("event_type", ["ASSIGNED", "RELEASED", "RECOVERY_REQUESTED", "RECOVERY_APPROVED", "RECOVERY_REJECTED", "RECOVERED"]).notNull(),
  recoveryRequestId: bigint("recovery_request_id", { mode: "number" }).references(() => walletOwnershipRecoveryRequests.id, { onDelete: "restrict", onUpdate: "cascade" }),
  reason: varchar("reason", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  walletCreated: index("wallet_ownership_events_wallet_created_idx").on(table.walletId, table.createdAt),
  actorCreated: index("wallet_ownership_events_actor_created_idx").on(table.actorUserId, table.createdAt),
  previousOwner: index("wallet_ownership_events_previous_owner_idx").on(table.previousOwnerUserId, table.createdAt),
  newOwner: index("wallet_ownership_events_new_owner_idx").on(table.newOwnerUserId, table.createdAt),
}));

export const ledgerTransactions = mysqlTable("ledger_transactions", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  transactionType: varchar("transaction_type", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "POSTED", "VOIDED"]).notNull().default("PENDING"),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  postedAt: timestamp("posted_at"),
});

export const ledgerEntries = mysqlTable("ledger_entries", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  transactionId: bigint("transaction_id", { mode: "number" }).notNull(),
  accountId: bigint("account_id", { mode: "number" }).notNull(),
  entryType: mysqlEnum("entry_type", ["DEBIT", "CREDIT"]).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const holds = mysqlTable("holds", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  accountId: bigint("account_id", { mode: "number" }).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  status: mysqlEnum("status", ["ACTIVE", "CAPTURED", "RELEASED", "EXPIRED"]).notNull().default("ACTIVE"),
  reason: varchar("reason", { length: 255 }),
  expiresAt: timestamp("expires_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const transfers = mysqlTable("transfers", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  sourceWalletId: varchar("source_wallet_id", { length: 64 }).notNull(),
  destinationWalletId: varchar("destination_wallet_id", { length: 64 }).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  reason: varchar("reason", { length: 255 }),
  status: mysqlEnum("status", ["PENDING", "PROCESSING", "COMPLETED", "CANCELLED", "REVERSED", "REVERSAL_PENDING"]).notNull().default("PENDING"),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }),
  idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull().default(""),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export const reversals = mysqlTable("reversals", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  transferId: bigint("transfer_id", { mode: "number" }).notNull().unique(),
  reason: varchar("reason", { length: 255 }).notNull(),
  status: mysqlEnum("status", ["POSTED", "PENDING_REVIEW"]).notNull().default("POSTED"),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const settlements = mysqlTable("settlements", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  status: mysqlEnum("status", ["PENDING", "POSTED", "FAILED"]).notNull().default("PENDING"),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const statements = mysqlTable("statements", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  walletId: varchar("wallet_id", { length: 64 }).notNull(),
  periodStart: timestamp("period_start").notNull(),
  periodEnd: timestamp("period_end").notNull(),
  openingBalance: decimal("opening_balance", { precision: 20, scale: 4 }).notNull(),
  closingBalance: decimal("closing_balance", { precision: 20, scale: 4 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const statementItems = mysqlTable("statement_items", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  statementId: bigint("statement_id", { mode: "number" }).notNull(),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }).notNull(),
  description: varchar("description", { length: 255 }).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  balanceAfter: decimal("balance_after", { precision: 20, scale: 4 }).notNull(),
});

export const idempotencyRecords = mysqlTable("idempotency_records", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  principalId: varchar("principal_id", { length: 96 }).notNull(),
  key: varchar("key", { length: 255 }).notNull(),
  requestHash: varchar("request_hash", { length: 128 }).notNull(),
  status: mysqlEnum("status", ["IN_PROGRESS", "SUCCEEDED", "FAILED"]).notNull().default("IN_PROGRESS"),
  response: text("response"),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({ principalKey: uniqueIndex("idempotency_principal_key").on(table.principalId, table.key) }));

export const outboxEvents = mysqlTable("outbox_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  type: varchar("type", { length: 96 }).notNull(),
  aggregateId: varchar("aggregate_id", { length: 96 }).notNull(),
  payload: text("payload").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  publishedAt: timestamp("published_at"),
  attemptCount: int("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at").defaultNow().notNull(),
  lockedUntil: timestamp("locked_until"),
  leaseToken: varchar("lease_token", { length: 64 }),
  lastError: varchar("last_error", { length: 64 }),
  deadLetteredAt: timestamp("dead_lettered_at"),
}, table => ({
  deliveryDue: index("outbox_delivery_due_idx").on(
    table.publishedAt,
    table.deadLetteredAt,
    table.nextAttemptAt,
    table.lockedUntil,
    table.id,
  ),
}));

export const outboxDeliveryActions = mysqlTable("outbox_delivery_actions", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  outboxEventId: bigint("outbox_event_id", { mode: "number" }).notNull().references(() => outboxEvents.id, { onDelete: "restrict", onUpdate: "cascade" }),
  actorUserId: int("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  action: mysqlEnum("action", ["REQUEUED"]).notNull(),
  reason: varchar("reason", { length: 255 }).notNull(),
  previousAttemptCount: int("previous_attempt_count").notNull(),
  previousLastError: varchar("previous_last_error", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  eventHistory: index("outbox_delivery_actions_event_idx").on(table.outboxEventId, table.createdAt),
  actorHistory: index("outbox_delivery_actions_actor_idx").on(table.actorUserId, table.createdAt),
}));

export const authSessions = mysqlTable("auth_sessions", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  sessionId: varchar("session_id", { length: 64 }).notNull(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  tokenHash: varchar("token_hash", { length: 64 }).notNull(),
  issuedAt: timestamp("issued_at").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at"),
  revocationReason: varchar("revocation_reason", { length: 32 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  sessionIdUnique: uniqueIndex("auth_sessions_session_id_unique").on(table.sessionId),
  tokenHashUnique: uniqueIndex("auth_sessions_token_hash_unique").on(table.tokenHash),
  userStatusLookup: index("auth_sessions_user_status_idx").on(table.userId, table.revokedAt, table.expiresAt),
}));

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
