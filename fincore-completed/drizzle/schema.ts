import {
  bigint,
  decimal,
  int,
  index,
  mysqlEnum,
  mysqlTable,
  primaryKey,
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

export const sessionRevocations = mysqlTable("session_revocations", {
  jti: varchar("jti", { length: 128 }).primaryKey(),
  openId: varchar("open_id", { length: 64 }).notNull().references(() => users.openId, { onDelete: "restrict", onUpdate: "cascade" }),
  expiresAt: timestamp("expires_at").notNull(),
  revokedAt: timestamp("revoked_at").defaultNow().notNull(),
}, table => ({
  expiry: index("session_revocations_expiry_idx").on(table.expiresAt),
}));

/**
 * Exact issued browser sessions. Only SHA-256 token hashes are stored; the
 * signed bearer token is never persisted. Revocation is scoped to the owner.
 */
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

export const refunds = mysqlTable("refunds", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  paymentIntentId: bigint("payment_intent_id", { mode: "number" }).notNull().references(() => paymentIntents.id, { onDelete: "restrict", onUpdate: "cascade" }),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  reason: varchar("reason", { length: 255 }).notNull(),
  status: mysqlEnum("status", ["SUCCEEDED", "FAILED"]).notNull(),
  errorCode: varchar("error_code", { length: 64 }),
  idempotencyKey: varchar("idempotency_key", { length: 255 }).notNull(),
  requestHash: varchar("request_hash", { length: 64 }).notNull(),
  ledgerTransactionId: bigint("ledger_transaction_id", { mode: "number" }).references(() => ledgerTransactions.id, { onDelete: "restrict", onUpdate: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
}, table => ({
  userIdempotency: uniqueIndex("refunds_user_idempotency_unique").on(table.userId, table.idempotencyKey),
  paymentCreated: index("refunds_payment_created_idx").on(table.paymentIntentId, table.createdAt),
}));

export const disputes = mysqlTable("disputes", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  paymentIntentId: bigint("payment_intent_id", { mode: "number" }).notNull().references(() => paymentIntents.id, { onDelete: "restrict", onUpdate: "cascade" }),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  reason: varchar("reason", { length: 500 }).notNull(),
  status: mysqlEnum("status", ["OPEN", "UNDER_REVIEW", "RESOLVED", "REJECTED"]).notNull().default("OPEN"),
  openedAt: timestamp("opened_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
  closedAt: timestamp("closed_at"),
}, table => ({
  paymentUserUnique: uniqueIndex("disputes_payment_user_unique").on(table.paymentIntentId, table.userId),
  statusUpdated: index("disputes_status_updated_idx").on(table.status, table.updatedAt),
  payment: index("disputes_payment_idx").on(table.paymentIntentId),
}));

export const disputeEvents = mysqlTable("dispute_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  disputeId: bigint("dispute_id", { mode: "number" }).notNull().references(() => disputes.id, { onDelete: "restrict", onUpdate: "cascade" }),
  actorUserId: int("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  eventType: mysqlEnum("event_type", ["OPENED", "UNDER_REVIEW", "RESOLVED", "REJECTED"]).notNull(),
  note: varchar("note", { length: 1000 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  disputeCreated: index("dispute_events_dispute_created_idx").on(table.disputeId, table.createdAt),
}));

export const providerSettlementBatches = mysqlTable("provider_settlement_batches", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  provider: varchar("provider", { length: 32 }).notNull(),
  sourceFileName: varchar("source_file_name", { length: 255 }),
  importedBy: int("imported_by").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  rowCount: int("row_count").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const providerSettlementRecords = mysqlTable("provider_settlement_records", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  batchId: bigint("batch_id", { mode: "number" }).notNull().references(() => providerSettlementBatches.id, { onDelete: "restrict", onUpdate: "cascade" }),
  externalReference: varchar("external_reference", { length: 128 }).notNull(),
  recordType: mysqlEnum("record_type", ["PAYMENT", "REFUND"]).notNull(),
  amount: decimal("amount", { precision: 20, scale: 4 }).notNull(),
  currency: varchar("currency", { length: 3 }).notNull(),
  status: varchar("status", { length: 32 }).notNull(),
  rawPayload: text("raw_payload").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  batchExternal: index("provider_settlement_records_batch_idx").on(table.batchId, table.externalReference),
}));

export const reconciliationRuns = mysqlTable("reconciliation_runs", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  reference: varchar("reference", { length: 96 }).notNull().unique(),
  batchId: bigint("batch_id", { mode: "number" }).notNull().references(() => providerSettlementBatches.id, { onDelete: "restrict", onUpdate: "cascade" }),
  provider: varchar("provider", { length: 32 }).notNull(),
  status: mysqlEnum("status", ["MATCHED", "EXCEPTIONS"]).notNull(),
  totalItems: int("total_items").notNull(),
  matchedItems: int("matched_items").notNull(),
  exceptionItems: int("exception_items").notNull(),
  createdBy: int("created_by").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  batchUnique: uniqueIndex("reconciliation_runs_batch_unique").on(table.batchId),
  created: index("reconciliation_runs_created_idx").on(table.createdAt),
}));

export const reconciliationItems = mysqlTable("reconciliation_items", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  runId: bigint("run_id", { mode: "number" }).notNull().references(() => reconciliationRuns.id, { onDelete: "restrict", onUpdate: "cascade" }),
  recordType: mysqlEnum("record_type", ["PAYMENT", "REFUND"]).notNull(),
  externalReference: varchar("external_reference", { length: 128 }).notNull(),
  internalReference: varchar("internal_reference", { length: 128 }),
  expectedAmount: decimal("expected_amount", { precision: 20, scale: 4 }),
  observedAmount: decimal("observed_amount", { precision: 20, scale: 4 }),
  expectedCurrency: varchar("expected_currency", { length: 3 }),
  observedCurrency: varchar("observed_currency", { length: 3 }),
  exceptionCode: varchar("exception_code", { length: 48 }),
  status: mysqlEnum("status", ["MATCHED", "EXCEPTION"]).notNull(),
  detail: varchar("detail", { length: 500 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  runStatus: index("reconciliation_items_run_status_idx").on(table.runId, table.status),
}));

export const outboxDeliveries = mysqlTable("outbox_deliveries", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  outboxEventId: bigint("outbox_event_id", { mode: "number" }).notNull().references(() => outboxEvents.id, { onDelete: "restrict", onUpdate: "cascade" }),
  eventType: varchar("event_type", { length: 96 }).notNull(),
  aggregateId: varchar("aggregate_id", { length: 96 }).notNull(),
  payload: text("payload").notNull(),
  status: mysqlEnum("status", ["PENDING", "PROCESSING", "SUCCEEDED", "DEAD_LETTER"]).notNull().default("PENDING"),
  attemptCount: int("attempt_count").notNull().default(0),
  availableAt: timestamp("available_at").defaultNow().notNull(),
  lockedAt: timestamp("locked_at"),
  lockedBy: varchar("locked_by", { length: 128 }),
  lastError: varchar("last_error", { length: 1000 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  processedAt: timestamp("processed_at"),
}, table => ({
  eventUnique: uniqueIndex("outbox_deliveries_event_unique").on(table.outboxEventId),
  ready: index("outbox_deliveries_ready_idx").on(table.status, table.availableAt, table.id),
}));

/**
 * Optional signed delivery projection of the canonical outbox event.
 * Kept separate from internal customer notification delivery state.
 */
export const outboxWebhookDeliveries = mysqlTable("outbox_webhook_deliveries", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  outboxEventId: bigint("outbox_event_id", { mode: "number" }).notNull().references(() => outboxEvents.id, { onDelete: "restrict", onUpdate: "cascade" }),
  eventType: varchar("event_type", { length: 96 }).notNull(),
  aggregateId: varchar("aggregate_id", { length: 96 }).notNull(),
  payload: text("payload").notNull(),
  status: mysqlEnum("status", ["PENDING", "PROCESSING", "SUCCEEDED", "DEAD_LETTER"]).notNull().default("PENDING"),
  attemptCount: int("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at").defaultNow().notNull(),
  lockedUntil: timestamp("locked_until"),
  leaseToken: varchar("lease_token", { length: 64 }),
  lastError: varchar("last_error", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  deliveredAt: timestamp("delivered_at"),
}, table => ({
  eventUnique: uniqueIndex("outbox_webhook_event_unique").on(table.outboxEventId),
  due: index("outbox_webhook_due_idx").on(table.status, table.nextAttemptAt, table.lockedUntil, table.id),
}));

export const notifications = mysqlTable("notifications", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  deliveryId: bigint("delivery_id", { mode: "number" }).notNull().references(() => outboxDeliveries.id, { onDelete: "restrict", onUpdate: "cascade" }),
  title: varchar("title", { length: 160 }).notNull(),
  body: varchar("body", { length: 500 }).notNull(),
  readAt: timestamp("read_at"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  userDeliveryUnique: uniqueIndex("notifications_user_delivery_unique").on(table.userId, table.deliveryId),
  userCreated: index("notifications_user_created_idx").on(table.userId, table.createdAt),
}));

export const workerHeartbeats = mysqlTable("worker_heartbeats", {
  workerName: varchar("worker_name", { length: 128 }).primaryKey(),
  lastSeenAt: timestamp("last_seen_at").notNull(),
  lastError: varchar("last_error", { length: 1000 }),
  processedCount: bigint("processed_count", { mode: "number" }).notNull().default(0),
});

export const operationsAuditEvents = mysqlTable("operations_audit_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  actorUserId: int("actor_user_id").notNull().references(() => users.id, { onDelete: "restrict", onUpdate: "cascade" }),
  action: varchar("action", { length: 64 }).notNull(),
  targetType: varchar("target_type", { length: 64 }).notNull(),
  targetReference: varchar("target_reference", { length: 128 }).notNull(),
  note: varchar("note", { length: 1000 }),
  details: text("details").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  actorCreated: index("operations_audit_actor_created_idx").on(table.actorUserId, table.createdAt),
  target: index("operations_audit_target_idx").on(table.targetType, table.targetReference),
}));


export const accessRoles = mysqlTable("access_roles", {
  roleName: varchar("role_name", { length: 40 }).primaryKey(),
  description: varchar("description", { length: 255 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const accessUserRoles = mysqlTable("access_user_roles", {
  userId: int("user_id").notNull().references(() => users.id, { onDelete: "cascade", onUpdate: "cascade" }),
  roleName: varchar("role_name", { length: 40 }).notNull().references(() => accessRoles.roleName, { onDelete: "restrict", onUpdate: "cascade" }),
  assignedBy: int("assigned_by").references(() => users.id, { onDelete: "set null", onUpdate: "cascade" }),
  assignedAt: timestamp("assigned_at").defaultNow().notNull(),
  revokedBy: int("revoked_by").references(() => users.id, { onDelete: "set null", onUpdate: "cascade" }),
  revokedAt: timestamp("revoked_at"),
}, table => ({
  pk: primaryKey({ columns: [table.userId, table.roleName], name: "access_user_roles_pk" }),
  activeUser: index("access_user_roles_active_user_idx").on(table.userId, table.revokedAt, table.roleName),
  activeRole: index("access_user_roles_active_role_idx").on(table.roleName, table.revokedAt, table.userId),
}));

export const accessRoleEvents = mysqlTable("access_role_events", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  actorUserId: int("actor_user_id").references(() => users.id, { onDelete: "set null", onUpdate: "cascade" }),
  targetUserId: int("target_user_id").notNull(),
  roleName: varchar("role_name", { length: 40 }).notNull().references(() => accessRoles.roleName, { onDelete: "restrict", onUpdate: "cascade" }),
  eventType: mysqlEnum("event_type", ["ASSIGNED", "REVOKED", "BACKFILLED"]).notNull(),
  reason: varchar("reason", { length: 500 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, table => ({
  targetCreated: index("access_role_events_target_created_idx").on(table.targetUserId, table.createdAt),
  actorCreated: index("access_role_events_actor_created_idx").on(table.actorUserId, table.createdAt),
}));

export const accessRbacGuard = mysqlTable("access_rbac_guard", {
  guardId: int("guard_id").primaryKey(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
