ALTER TABLE transfers ADD COLUMN idempotency_key varchar(255) NOT NULL DEFAULT '' AFTER ledger_transaction_id;
--> statement-breakpoint
CREATE INDEX ledger_entries_transaction_idx ON ledger_entries (transaction_id);
--> statement-breakpoint
CREATE INDEX ledger_entries_account_idx ON ledger_entries (account_id);
--> statement-breakpoint
CREATE INDEX outbox_events_unpublished_idx ON outbox_events (published_at, created_at);
--> statement-breakpoint
CREATE INDEX ledger_accounts_wallet_idx ON ledger_accounts (wallet_id);
