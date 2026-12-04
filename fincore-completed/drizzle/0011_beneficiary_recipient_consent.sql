ALTER TABLE wallet_beneficiaries
  ADD COLUMN recipient_user_id int NULL AFTER user_id,
  ADD COLUMN status enum('PENDING', 'ACTIVE', 'REJECTED') NOT NULL DEFAULT 'PENDING' AFTER alias,
  ADD COLUMN verified_at timestamp NULL AFTER status,
  ADD INDEX wallet_beneficiaries_recipient_status_idx (recipient_user_id, status),
  ADD INDEX wallet_beneficiaries_user_status_idx (user_id, status);
--> statement-breakpoint
UPDATE wallet_beneficiaries beneficiary
LEFT JOIN wallet_owners owner ON owner.wallet_id = beneficiary.wallet_id
SET
  beneficiary.recipient_user_id = owner.user_id,
  beneficiary.status = CASE
    WHEN owner.user_id IS NULL OR owner.user_id = beneficiary.user_id THEN 'REJECTED'
    ELSE 'PENDING'
  END;
--> statement-breakpoint
ALTER TABLE wallet_beneficiaries
  ADD CONSTRAINT wallet_beneficiaries_recipient_fk
    FOREIGN KEY (recipient_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE CASCADE;
