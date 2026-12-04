CREATE TABLE IF NOT EXISTS `wallet_beneficiaries` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `user_id` int NOT NULL,
  `wallet_id` varchar(64) NOT NULL,
  `alias` varchar(80) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `wallet_beneficiaries_id` PRIMARY KEY(`id`),
  CONSTRAINT `wallet_beneficiaries_user_wallet_unique` UNIQUE(`user_id`, `wallet_id`),
  INDEX `wallet_beneficiaries_user_idx` (`user_id`),
  CONSTRAINT `wallet_beneficiaries_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `wallet_beneficiaries_wallet_fk` FOREIGN KEY (`wallet_id`) REFERENCES `ledger_accounts`(`wallet_id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
