CREATE TABLE `wallet_ownership_recovery_requests` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `wallet_id` varchar(64) NOT NULL,
  `previous_owner_user_id` int NULL,
  `target_user_id` int NOT NULL,
  `requested_by_admin_id` int NOT NULL,
  `approved_by_admin_id` int NULL,
  `rejected_by_admin_id` int NULL,
  `rejected_by_user_id` int NULL,
  `status` enum('PENDING_APPROVAL', 'PENDING_RECIPIENT_CONFIRMATION', 'COMPLETED', 'REJECTED') NOT NULL DEFAULT 'PENDING_APPROVAL',
  `reason` varchar(255) NOT NULL,
  `rejection_reason` varchar(255) NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `approved_at` timestamp NULL,
  `rejected_at` timestamp NULL,
  `confirmed_at` timestamp NULL,
  `completed_at` timestamp NULL,
  CONSTRAINT `wallet_ownership_recovery_requests_id` PRIMARY KEY (`id`),
  INDEX `wallet_ownership_recovery_status_created_idx` (`status`, `created_at`),
  INDEX `wallet_ownership_recovery_wallet_status_idx` (`wallet_id`, `status`),
  INDEX `wallet_ownership_recovery_target_status_idx` (`target_user_id`, `status`),
  CONSTRAINT `wallet_ownership_recovery_wallet_fk` FOREIGN KEY (`wallet_id`) REFERENCES `ledger_accounts`(`wallet_id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_previous_owner_fk` FOREIGN KEY (`previous_owner_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_target_fk` FOREIGN KEY (`target_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_requested_by_fk` FOREIGN KEY (`requested_by_admin_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_approved_by_fk` FOREIGN KEY (`approved_by_admin_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_rejected_by_admin_fk` FOREIGN KEY (`rejected_by_admin_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_recovery_rejected_by_user_fk` FOREIGN KEY (`rejected_by_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE `wallet_ownership_events` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `wallet_id` varchar(64) NOT NULL,
  `previous_owner_user_id` int NULL,
  `new_owner_user_id` int NULL,
  `actor_user_id` int NOT NULL,
  `event_type` enum('ASSIGNED', 'RELEASED', 'RECOVERY_REQUESTED', 'RECOVERY_APPROVED', 'RECOVERY_REJECTED', 'RECOVERED') NOT NULL,
  `recovery_request_id` bigint NULL,
  `reason` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `wallet_ownership_events_id` PRIMARY KEY (`id`),
  INDEX `wallet_ownership_events_wallet_created_idx` (`wallet_id`, `created_at`),
  INDEX `wallet_ownership_events_actor_created_idx` (`actor_user_id`, `created_at`),
  INDEX `wallet_ownership_events_previous_owner_idx` (`previous_owner_user_id`, `created_at`),
  INDEX `wallet_ownership_events_new_owner_idx` (`new_owner_user_id`, `created_at`),
  CONSTRAINT `wallet_ownership_events_wallet_fk` FOREIGN KEY (`wallet_id`) REFERENCES `ledger_accounts`(`wallet_id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_events_previous_owner_fk` FOREIGN KEY (`previous_owner_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_events_new_owner_fk` FOREIGN KEY (`new_owner_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_events_actor_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_ownership_events_recovery_request_fk` FOREIGN KEY (`recovery_request_id`) REFERENCES `wallet_ownership_recovery_requests`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TRIGGER `wallet_ownership_events_no_update`
BEFORE UPDATE ON `wallet_ownership_events`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wallet_ownership_events is append-only';
END;
--> statement-breakpoint
CREATE TRIGGER `wallet_ownership_events_no_delete`
BEFORE DELETE ON `wallet_ownership_events`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'wallet_ownership_events is append-only';
END;
