CREATE UNIQUE INDEX ledger_accounts_wallet_unique ON ledger_accounts (wallet_id);
--> statement-breakpoint
ALTER TABLE ledger_entries
  ADD CONSTRAINT ledger_entries_transaction_fk FOREIGN KEY (transaction_id) REFERENCES ledger_transactions(id),
  ADD CONSTRAINT ledger_entries_account_fk FOREIGN KEY (account_id) REFERENCES ledger_accounts(id),
  ADD CONSTRAINT ledger_entries_amount_positive CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE holds
  ADD CONSTRAINT holds_account_fk FOREIGN KEY (account_id) REFERENCES ledger_accounts(id),
  ADD CONSTRAINT holds_amount_positive CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE transfers
  ADD CONSTRAINT transfers_source_wallet_fk FOREIGN KEY (source_wallet_id) REFERENCES ledger_accounts(wallet_id),
  ADD CONSTRAINT transfers_destination_wallet_fk FOREIGN KEY (destination_wallet_id) REFERENCES ledger_accounts(wallet_id),
  ADD CONSTRAINT transfers_ledger_transaction_fk FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  ADD CONSTRAINT transfers_amount_positive CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE reversals
  ADD CONSTRAINT reversals_transfer_fk FOREIGN KEY (transfer_id) REFERENCES transfers(id),
  ADD CONSTRAINT reversals_ledger_transaction_fk FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id);
--> statement-breakpoint
ALTER TABLE settlements
  ADD CONSTRAINT settlements_ledger_transaction_fk FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id),
  ADD CONSTRAINT settlements_amount_positive CHECK (amount > 0);
--> statement-breakpoint
ALTER TABLE statements
  ADD CONSTRAINT statements_wallet_fk FOREIGN KEY (wallet_id) REFERENCES ledger_accounts(wallet_id),
  ADD CONSTRAINT statements_period_valid CHECK (period_end > period_start);
--> statement-breakpoint
ALTER TABLE statement_items
  ADD CONSTRAINT statement_items_statement_fk FOREIGN KEY (statement_id) REFERENCES statements(id),
  ADD CONSTRAINT statement_items_transaction_fk FOREIGN KEY (ledger_transaction_id) REFERENCES ledger_transactions(id);
