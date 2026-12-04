ALTER TABLE outbox_events
  ADD COLUMN attempt_count int NOT NULL DEFAULT 0,
  ADD COLUMN next_attempt_at timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN locked_until timestamp NULL,
  ADD COLUMN lease_token varchar(64) NULL,
  ADD COLUMN last_error varchar(64) NULL,
  ADD COLUMN dead_lettered_at timestamp NULL;
--> statement-breakpoint
CREATE INDEX outbox_delivery_due_idx
  ON outbox_events (published_at, dead_lettered_at, next_attempt_at, locked_until, id);
