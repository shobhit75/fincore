CREATE TABLE IF NOT EXISTS `access_roles` (
  `role_name` varchar(40) NOT NULL,
  `description` varchar(255) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `access_roles_pk` PRIMARY KEY (`role_name`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `access_user_roles` (
  `user_id` int NOT NULL,
  `role_name` varchar(40) NOT NULL,
  `assigned_by` int NULL,
  `assigned_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `revoked_by` int NULL,
  `revoked_at` timestamp NULL,
  CONSTRAINT `access_user_roles_pk` PRIMARY KEY (`user_id`, `role_name`),
  INDEX `access_user_roles_active_user_idx` (`user_id`, `revoked_at`, `role_name`),
  INDEX `access_user_roles_active_role_idx` (`role_name`, `revoked_at`, `user_id`),
  CONSTRAINT `access_user_roles_user_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `access_user_roles_role_fk` FOREIGN KEY (`role_name`) REFERENCES `access_roles`(`role_name`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `access_user_roles_assigned_by_fk` FOREIGN KEY (`assigned_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `access_user_roles_revoked_by_fk` FOREIGN KEY (`revoked_by`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `access_role_events` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `actor_user_id` int NULL,
  `target_user_id` int NOT NULL,
  `role_name` varchar(40) NOT NULL,
  `event_type` enum('ASSIGNED', 'REVOKED', 'BACKFILLED') NOT NULL,
  `reason` varchar(500) NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `access_role_events_pk` PRIMARY KEY (`id`),
  INDEX `access_role_events_target_created_idx` (`target_user_id`, `created_at`),
  INDEX `access_role_events_actor_created_idx` (`actor_user_id`, `created_at`),
  CONSTRAINT `access_role_events_actor_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT `access_role_events_role_fk` FOREIGN KEY (`role_name`) REFERENCES `access_roles`(`role_name`) ON DELETE RESTRICT ON UPDATE CASCADE
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `access_rbac_guard` (
  `guard_id` int NOT NULL,
  CONSTRAINT `access_rbac_guard_pk` PRIMARY KEY (`guard_id`)
);
--> statement-breakpoint
INSERT IGNORE INTO `access_rbac_guard` (`guard_id`) VALUES (1);
--> statement-breakpoint
INSERT IGNORE INTO `access_roles` (`role_name`, `description`) VALUES
  ('customer', 'Customer access scoped to the signed-in account and owned wallets'),
  ('support_agent', 'Read-only customer, wallet and beneficiary support access'),
  ('operations_analyst', 'Operational visibility, audit reads and advisory risk assessment'),
  ('finance_admin', 'Financial ledger and payment-operations review and controlled actions'),
  ('platform_admin', 'Platform-wide administration and role management');
--> statement-breakpoint
INSERT IGNORE INTO `access_user_roles` (`user_id`, `role_name`, `assigned_by`, `assigned_at`)
SELECT `id`, CASE WHEN `role` = 'admin' THEN 'platform_admin' ELSE 'customer' END, NULL, CURRENT_TIMESTAMP
FROM `users`;
--> statement-breakpoint
INSERT INTO `access_role_events` (`actor_user_id`, `target_user_id`, `role_name`, `event_type`, `reason`)
SELECT NULL, ur.`user_id`, ur.`role_name`, 'BACKFILLED', 'Initial RBAC migration mapped existing account role to customer or platform_admin'
FROM `access_user_roles` ur;
