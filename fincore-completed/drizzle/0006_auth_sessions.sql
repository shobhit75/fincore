CREATE TABLE IF NOT EXISTS `auth_sessions` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `session_id` varchar(64) NOT NULL,
  `user_id` int NOT NULL,
  `token_hash` varchar(64) NOT NULL,
  `issued_at` timestamp NOT NULL,
  `expires_at` timestamp NOT NULL,
  `revoked_at` timestamp NULL,
  `revocation_reason` varchar(32),
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `auth_sessions_id` PRIMARY KEY(`id`),
  CONSTRAINT `auth_sessions_session_id_unique` UNIQUE(`session_id`),
  CONSTRAINT `auth_sessions_token_hash_unique` UNIQUE(`token_hash`),
  INDEX `auth_sessions_user_status_idx` (`user_id`, `revoked_at`, `expires_at`),
  CONSTRAINT `auth_sessions_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `auth_sessions_expiry_check` CHECK (`expires_at` > `issued_at`)
);
