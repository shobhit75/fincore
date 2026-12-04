CREATE TABLE IF NOT EXISTS `outbox_delivery_actions` (
  `id` bigint AUTO_INCREMENT NOT NULL,
  `outbox_event_id` bigint NOT NULL,
  `actor_user_id` int NOT NULL,
  `action` enum('REQUEUED') NOT NULL,
  `reason` varchar(255) NOT NULL,
  `previous_attempt_count` int NOT NULL,
  `previous_last_error` varchar(64),
  `created_at` timestamp NOT NULL DEFAULT (now()),
  CONSTRAINT `outbox_delivery_actions_id` PRIMARY KEY(`id`),
  INDEX `outbox_delivery_actions_event_idx` (`outbox_event_id`, `created_at`),
  INDEX `outbox_delivery_actions_actor_idx` (`actor_user_id`, `created_at`),
  CONSTRAINT `outbox_delivery_actions_event_fk` FOREIGN KEY (`outbox_event_id`) REFERENCES `outbox_events`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `outbox_delivery_actions_actor_fk` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE
);
