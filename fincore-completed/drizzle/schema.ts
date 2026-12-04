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
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  alias: varchar("alias", { length: 80 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  userWalletUnique: uniqueIndex("wallet_beneficiaries_user_wallet_unique").on(table.userId, table.walletId),
  userLookup: index("wallet_beneficiaries_user_idx").on(table.userId),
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

export const riskAssessments = mysqlTable("risk_assessments", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  transferId: bigint("transfer_id", { mode: "number" }).notNull().references(() => transfers.id, { onDelete: "restrict", onUpdate: "cascade" }),
  requestKey: varchar("request_key", { length: 64 }).notNull(),
  customerReference: varchar("customer_reference", { length: 80 }).notNull(),
  transferReference: varchar("transfer_reference", { length: 96 }).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  score: int("score"),
  decision: mysqlEnum("decision", ["APPROVE", "REVIEW", "DECLINE"]),
  assessmentStatus: mysqlEnum("assessment_status", ["SUCCEEDED", "FAILED"]).notNull(),
  rulesetVersion: varchar("ruleset_version", { length: 40 }),
  reasons: text("reasons").notNull(),
  errorCode: varchar("error_code", { length: 64 }),
  reviewStatus: mysqlEnum("review_status", ["NOT_REQUIRED", "PENDING_REVIEW", "APPROVED", "REJECTED", "REQUIRES_RETRY"]).notNull().default("PENDING_REVIEW"),
  reviewedBy: int("reviewed_by").references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  reviewedAt: timestamp("reviewed_at"),
  reviewNote: varchar("review_note", { length: 500 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  requestKeyUnique: uniqueIndex("risk_assessments_request_key_unique").on(table.requestKey),
  transferCreated: index("risk_assessments_transfer_created_idx").on(table.transferId, table.createdAt),
  reviewStatus: index("risk_assessments_review_status_idx").on(table.reviewStatus, table.createdAt),
}));

export const paymentIntents = mysqlTable("payment_intents", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  walletId: varchar("wallet_id", { length: 64 }).notNull().references(() => ledgerAccounts.walletId, { onDelete: "restrict", onUpdate: "cascade" }),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerPaymentId: varchar("provider_payment_id", { length: 128 }).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull().default("INR"),
  status: mysqlEnum("status", ["CREATED", "SUCCEEDED", "FAILED"]).notNull().default("CREATED"),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull(),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }).references(() => ledgerTransactions.id, { onDelete: "restrict", onUpdate: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  completedAt: timestamp("completed_at"),
}, table => ({
  providerPaymentUnique: uniqueIndex("payment_intents_provider_payment_unique").on(table.provider, table.providerPaymentId),
  userIdempotencyUnique: uniqueIndex("payment_intents_user_idempotency_unique").on(table.userId, table.idempotencyKey),
  userWalletCreated: index("payment_intents_user_wallet_created_idx").on(table.userId, table.walletId, table.createdAt),
}));

export const providerWebhookEvents = mysqlTable("provider_webhook_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  provider: varchar("provider", { length: 32 }).notNull(),
  providerEventId: varchar("provider_event_id", { length: 128 }).notNull(),
  eventType: varchar("event_type", { length: 64 }).notNull(),
  paymentReference: varchar("payment_reference", { length: 96 }).notNull(),
  payloadHash: varchar("payload_hash", { length: 64 }).notNull(),
  payload: text("payload").notNull(),
  processingStatus: mysqlEnum("processing_status", ["RECEIVED", "PROCESSED", "IGNORED", "FAILED"]).notNull().default("RECEIVED"),
  errorCode: varchar("error_code", { length: 64 }),
  receivedAt: timestamp("received_at").defaultNow().notNull(),
  processedAt: timestamp("processed_at"),
}, table => ({
  providerEventUnique: uniqueIndex("provider_webhook_event_unique").on(table.provider, table.providerEventId),
  paymentReferenceReceived: index("provider_webhook_payment_received_idx").on(table.paymentReference, table.receivedAt),
}));

export const outboxEvents = mysqlTable("outbox_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  type: varchar("type", { length: 96 }).notNull(),
  aggregateId: varchar("aggregate_id", { length: 96 }).notNull(),
  payload: text("payload").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  publishedAt: timestamp("published_at"),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
