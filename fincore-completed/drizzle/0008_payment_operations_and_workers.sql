CREATE TABLE IF NOT EXISTS `session_revocations` (
  `jti` varchar(128) NOT NULL,
  `open_id` varchar(64) NOT NULL,
  `expires_at` timestamp NOT NULL,
  `revoked_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `session_revocations_jti` PRIMARY KEY(`jti`),
  INDEX `session_revocations_expiry_idx` (`expires_at`),
  CONSTRAINT `session_revocations_user_fk` FOREIGN KEY (`open_id`) REFERENCES `users`(`openId`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `refunds` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `reference` varchar(96) NOT NULL,
  `payment_intent_id` bigint NOT NULL,
  `user_id` int NOT NULL,
  `amount` decimal(20,4) NOT NULL,
  `reason` varchar(255) NOT NULL,
  `status` enum('SUCCEEDED','FAILED') NOT NULL,
  `error_code` varchar(64),
  `idempotency_key` varchar(255) NOT NULL,
  `request_hash` varchar(64) NOT NULL,
  `ledger_transaction_id` bigint,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  `completed_at` timestamp NULL,
  CONSTRAINT `refunds_id` PRIMARY KEY(`id`),
  CONSTRAINT `refunds_reference_unique` UNIQUE(`reference`),
  CONSTRAINT `refunds_user_idempotency_unique` UNIQUE(`user_id`, `idempotency_key`),
  INDEX `refunds_payment_created_idx` (`payment_intent_id`, `created_at`),
  CONSTRAINT `refunds_payment_fk` FOREIGN KEY (`payment_intent_id`) REFERENCES `payment_intents`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `refunds_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `refunds_ledger_transaction_fk` FOREIGN KEY (`ledger_transaction_id`) REFERENCES `ledger_transactions`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `refunds_amount_positive` CHECK (`amount` > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `disputes` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `reference` varchar(96) NOT NULL,
  `payment_intent_id` bigint NOT NULL,
  `user_id` int NOT NULL,
  `reason` varchar(500) NOT NULL,
  `status` enum('OPEN','UNDER_REVIEW','RESOLVED','REJECTED') NOT NULL DEFAULT 'OPEN',
  `opened_at` timestamp NOT NULL DEFAULT (now()),
  `updated_at` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
  `closed_at` timestamp NULL,
  CONSTRAINT `disputes_id` PRIMARY KEY(`id`),
  CONSTRAINT `disputes_reference_unique` UNIQUE(`reference`),
  INDEX `disputes_status_updated_idx` (`status`, `updated_at`),
  CONSTRAINT `disputes_payment_user_unique` UNIQUE(`payment_intent_id`, `user_id`),
  INDEX `disputes_payment_idx` (`payment_intent_id`),
  CONSTRAINT `disputes_payment_fk` FOREIGN KEY (`payment_intent_id`) REFERENCES `payment_intents`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `disputes_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `dispute_events` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `dispute_id` bigint NOT NULL,
  `actor_user_id` int NOT NULL,
  `event_type` enum('OPENED','UNDER_REVIEW','RESOLVED','REJECTED') NOT NULL,
  `note` varchar(1000) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `dispute_events_id` PRIMARY KEY(`id`),
  INDEX `dispute_events_dispute_created_idx` (`dispute_id`, `created_at`),
  CONSTRAINT `dispute_events_dispute_fk` FOREIGN KEY (`dispute_id`) REFERENCES `disputes`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `dispute_events_actor_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `provider_settlement_batches` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `reference` varchar(96) NOT NULL,
  `provider` varchar(32) NOT NULL,
  `source_file_name` varchar(255),
  `imported_by` int NOT NULL,
  `row_count` int NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `provider_settlement_batches_id` PRIMARY KEY(`id`),
  CONSTRAINT `provider_settlement_batches_reference_unique` UNIQUE(`reference`),
  CONSTRAINT `provider_settlement_batches_importer_fk` FOREIGN KEY (`imported_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `provider_settlement_records` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `batch_id` bigint NOT NULL,
  `external_reference` varchar(128) NOT NULL,
  `record_type` enum('PAYMENT','REFUND') NOT NULL,
  `amount` decimal(20,4) NOT NULL,
  `currency` varchar(3) NOT NULL,
  `status` varchar(32) NOT NULL,
  `raw_payload` text NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `provider_settlement_records_id` PRIMARY KEY(`id`),
  INDEX `provider_settlement_records_batch_idx` (`batch_id`, `external_reference`),
  CONSTRAINT `provider_settlement_records_batch_fk` FOREIGN KEY (`batch_id`) REFERENCES `provider_settlement_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `provider_settlement_records_amount_positive` CHECK (`amount` > 0)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reconciliation_runs` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `reference` varchar(96) NOT NULL,
  `batch_id` bigint NOT NULL,
  `provider` varchar(32) NOT NULL,
  `status` enum('MATCHED','EXCEPTIONS') NOT NULL,
  `total_items` int NOT NULL,
  `matched_items` int NOT NULL,
  `exception_items` int NOT NULL,
  `created_by` int NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `reconciliation_runs_id` PRIMARY KEY(`id`),
  CONSTRAINT `reconciliation_runs_reference_unique` UNIQUE(`reference`),
  CONSTRAINT `reconciliation_runs_batch_unique` UNIQUE(`batch_id`),
  INDEX `reconciliation_runs_created_idx` (`created_at`),
  CONSTRAINT `reconciliation_runs_batch_fk` FOREIGN KEY (`batch_id`) REFERENCES `provider_settlement_batches`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `reconciliation_runs_creator_fk` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `reconciliation_items` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `run_id` bigint NOT NULL,
  `record_type` enum('PAYMENT','REFUND') NOT NULL,
  `external_reference` varchar(128) NOT NULL,
  `internal_reference` varchar(128),
  `expected_amount` decimal(20,4),
  `observed_amount` decimal(20,4),
  `expected_currency` varchar(3),
  `observed_currency` varchar(3),
  `exception_code` varchar(48),
  `status` enum('MATCHED','EXCEPTION') NOT NULL,
  `detail` varchar(500) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `reconciliation_items_id` PRIMARY KEY(`id`),
  INDEX `reconciliation_items_run_status_idx` (`run_id`, `status`),
  CONSTRAINT `reconciliation_items_run_fk` FOREIGN KEY (`run_id`) REFERENCES `reconciliation_runs`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `outbox_deliveries` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `outbox_event_id` bigint NOT NULL,
  `event_type` varchar(96) NOT NULL,
  `aggregate_id` varchar(96) NOT NULL,
  `payload` text NOT NULL,
  `status` enum('PENDING','PROCESSING','SUCCEEDED','DEAD_LETTER') NOT NULL DEFAULT 'PENDING',
  `attempt_count` int NOT NULL DEFAULT 0,
  `available_at` timestamp NOT NULL DEFAULT (now()),
  `locked_at` timestamp NULL,
  `locked_by` varchar(128),
  `last_error` varchar(1000),
  `created_at` timestamp NOT NULL DEFAULT (now()),
  `processed_at` timestamp NULL,
  CONSTRAINT `outbox_deliveries_id` PRIMARY KEY(`id`),
  CONSTRAINT `outbox_deliveries_event_unique` UNIQUE(`outbox_event_id`),
  INDEX `outbox_deliveries_ready_idx` (`status`, `available_at`, `id`),
  CONSTRAINT `outbox_deliveries_event_fk` FOREIGN KEY (`outbox_event_id`) REFERENCES `outbox_events`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `notifications` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `user_id` int NOT NULL,
  `delivery_id` bigint NOT NULL,
  `title` varchar(160) NOT NULL,
  `body` varchar(500) NOT NULL,
  `read_at` timestamp NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `notifications_id` PRIMARY KEY(`id`),
  CONSTRAINT `notifications_user_delivery_unique` UNIQUE(`user_id`, `delivery_id`),
  INDEX `notifications_user_created_idx` (`user_id`, `created_at`),
  CONSTRAINT `notifications_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `notifications_delivery_fk` FOREIGN KEY (`delivery_id`) REFERENCES `outbox_deliveries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `worker_heartbeats` (
  `worker_name` varchar(128) NOT NULL,
  `last_seen_at` timestamp NOT NULL,
  `last_error` varchar(1000),
  `processed_count` bigint NOT NULL DEFAULT 0,
  CONSTRAINT `worker_heartbeats_worker` PRIMARY KEY(`worker_name`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `operations_audit_events` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `actor_user_id` int NOT NULL,
  `action` varchar(64) NOT NULL,
  `target_type` varchar(64) NOT NULL,
  `target_reference` varchar(128) NOT NULL,
  `note` varchar(1000),
  `details` text NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `operations_audit_events_id` PRIMARY KEY(`id`),
  INDEX `operations_audit_actor_created_idx` (`actor_user_id`, `created_at`),
  INDEX `operations_audit_target_idx` (`target_type`, `target_reference`),
  CONSTRAINT `operations_audit_actor_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
