# Runbook: reversal pending

1. Inspect transfer reference, original posting, source/destination accounts, available balances and active holds.
2. The original completed transfer is never edited or deleted.
3. If destination funds are unavailable, keep the transfer in REVERSAL_PENDING and record the operator decision.
4. Do not force a negative wallet balance or delete holds to make the reversal pass.
5. After funds become available, use the audited reversal-resolution operation. The current code can retain the pending state; the dedicated resolution workflow remains to be implemented.
6. Verify the compensating transaction debits the destination and credits the source with exactly the original amount.
7. Confirm the original and reversal postings both balance and that duplicate reversal is rejected.
