# Assessment 07 — Transfer engine

## API surface

The tRPC `ledger` router provides the equivalent `/api/v1` operations: list/get transfers, create a transfer, cancel, reverse, read wallet balance, read a wallet statement, create/release a hold, and inspect integrity. The create procedure validates with Zod and requires `idempotencyKey`.

## State machine

`PENDING -> PROCESSING -> COMPLETED` is the successful path. `PENDING` or `PROCESSING` may move to `CANCELLED`. `COMPLETED` may move to `REVERSED` when the destination can return the funds, or `REVERSAL_PENDING` when operations must review an insufficient destination balance. A completed transfer is never deleted or rewritten.

## Idempotency

The key is scoped by principal. The request hash includes source, destination, normalized amount, and reason. A retry with the same principal/key and identical hash returns the original transfer object. A changed payload returns a conflict. The production migration enforces uniqueness on `(principal_id, key)`.

## Concurrency

The reference service serializes the critical section and resolves accounts in ascending numeric id order, which mirrors the required database `FOR UPDATE` ordering and prevents opposite-direction deadlocks. The SQL implementation should use one transaction, lock both accounts, check available balance, post both entries, write the outbox event, save the idempotency response, and commit. Any failure rolls back all financial changes.

## Reversal and holds

A reversal is a new transaction with the original entries inverted. It is not an update to the original transaction. Only a completed transfer can be reversed, and a second request is rejected by the transfer state. Holds never post ledger entries and are included in available-balance checks.

## Operational follow-ups

The in-memory engine is deterministic and testable without a database. Before production rollout, connect its posting boundary to the Drizzle transaction callback, add authenticated principal/ownership checks, persist audit events, and run the same concurrency suite against PostgreSQL/MySQL in CI.
