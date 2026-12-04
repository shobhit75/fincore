import { createHash, randomUUID } from "node:crypto";

export type AccountType = "ASSET" | "LIABILITY" | "REVENUE" | "SUSPENSE";
export type EntryType = "DEBIT" | "CREDIT";
export type TransferStatus = "PENDING" | "PROCESSING" | "COMPLETED" | "CANCELLED" | "REVERSED" | "REVERSAL_PENDING";

type Account = { id: number; walletId?: string; code: string; type: AccountType; currency: "INR"; active: boolean };
type Entry = { id: number; transactionId: string; accountId: number; type: EntryType; amount: bigint; createdAt: string };
type Transaction = { id: string; reference: string; type: string; status: "POSTED"; entries: Entry[]; createdAt: string };
type Hold = { id: string; accountId: number; amount: bigint; status: "ACTIVE" | "CAPTURED" | "RELEASED" | "EXPIRED"; expiresAt?: string; reason?: string };
type Transfer = { id: string; reference: string; sourceWalletId: string; destinationWalletId: string; amount: bigint; reason: string; status: TransferStatus; ledgerTransactionId: string; createdAt: string; idempotencyKey: string };
type Idempotency = { hash: string; status: "IN_PROGRESS" | "SUCCEEDED"; response?: Transfer };

export class LedgerError extends Error {
  constructor(public code: "VALIDATION" | "NOT_FOUND" | "CONFLICT" | "FORBIDDEN" | "INSUFFICIENT_FUNDS" | "INVALID_STATE", message: string) { super(message); }
}

const UNIT = 10_000n;
export function parseMoney(value: string | number): bigint {
  const raw = String(value).trim();
  if (!/^\d+(?:\.\d{1,4})?$/.test(raw)) throw new LedgerError("VALIDATION", "Amount must be a positive INR decimal with at most 4 fractional digits");
  const [whole, fraction = ""] = raw.split(".");
  const amount = BigInt(whole) * UNIT + BigInt(fraction.padEnd(4, "0"));
  if (amount <= 0n) throw new LedgerError("VALIDATION", "Amount must be greater than zero");
  return amount;
}
export function formatMoney(amount: bigint): string {
  const sign = amount < 0n ? "-" : "";
  const absolute = amount < 0n ? -amount : amount;
  const whole = absolute / UNIT;
  const fraction = (absolute % UNIT).toString().padStart(4, "0").replace(/0+$/, "");
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

export class LedgerEngine {
  private nextAccountId = 1;
  private nextEntryId = 1;
  private accounts = new Map<number, Account>();
  private walletAccounts = new Map<string, number>();
  private transactions: Transaction[] = [];
  private transfers = new Map<string, Transfer>();
  private holds = new Map<string, Hold>();
  private idempotency = new Map<string, Idempotency>();
  private outbox: Array<{ id: string; type: string; aggregateId: string; payload: unknown; createdAt: string }> = [];
  private mutex: Promise<void> = Promise.resolve();

  constructor(seedWallets: Array<{ walletId: string; openingBalance?: string | number }> = []) {
    this.addSystemAccount("system:platform-cash", "PLATFORM_CASH", "ASSET");
    this.addSystemAccount("system:settlement-clearing", "SETTLEMENT_CLEARING", "ASSET");
    this.addSystemAccount("system:fee-revenue", "FEE_REVENUE", "REVENUE");
    this.addSystemAccount("system:suspense", "SUSPENSE", "SUSPENSE");
    for (const wallet of seedWallets) {
      const accountId = this.addWallet(wallet.walletId);
      if (wallet.openingBalance !== undefined && parseMoney(wallet.openingBalance) > 0n) {
        this.post("SEED", `seed:${wallet.walletId}`, [
          { accountId: this.accountId("system:platform-cash"), type: "DEBIT", amount: parseMoney(wallet.openingBalance) },
          { accountId, type: "CREDIT", amount: parseMoney(wallet.openingBalance) },
        ]);
      }
    }
  }

  private addSystemAccount(code: string, accountCode: string, type: AccountType) {
    const id = this.nextAccountId++;
    this.accounts.set(id, { id, code, type, currency: "INR", active: true });
  }
  addWallet(walletId: string) {
    if (this.walletAccounts.has(walletId)) return this.walletAccounts.get(walletId)!;
    const id = this.nextAccountId++;
    this.accounts.set(id, { id, walletId, code: `wallet:${walletId}`, type: "LIABILITY", currency: "INR", active: true });
    this.walletAccounts.set(walletId, id);
    return id;
  }
  private accountId(code: string) { const account = [...this.accounts.values()].find(item => item.code === code); if (!account) throw new LedgerError("NOT_FOUND", `Account ${code} not found`); return account.id; }
  private walletAccount(walletId: string) { const id = this.walletAccounts.get(walletId); if (!id) throw new LedgerError("NOT_FOUND", `Wallet ${walletId} has no ledger account`); return id; }

  post(type: string, reference: string, lines: Array<{ accountId: number; type: EntryType; amount: bigint }>): Transaction {
    if (lines.length < 2 || lines.some(line => line.amount <= 0n)) throw new LedgerError("VALIDATION", "A posting requires at least two positive entries");
    const debits = lines.filter(line => line.type === "DEBIT").reduce((sum, line) => sum + line.amount, 0n);
    const credits = lines.filter(line => line.type === "CREDIT").reduce((sum, line) => sum + line.amount, 0n);
    if (debits !== credits) throw new LedgerError("VALIDATION", "Unbalanced posting rejected: debit total must equal credit total");
    for (const line of lines) { const account = this.accounts.get(line.accountId); if (!account?.active) throw new LedgerError("VALIDATION", "All posting accounts must be active"); }
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    const transaction: Transaction = { id, reference, type, status: "POSTED", createdAt, entries: lines.map(line => ({ id: this.nextEntryId++, transactionId: id, accountId: line.accountId, type: line.type, amount: line.amount, createdAt })) };
    this.transactions.push(transaction);
    return transaction;
  }

  private balance(accountId: number) {
    return this.transactions.flatMap(t => t.entries).filter(e => e.accountId === accountId).reduce((sum, e) => sum + (e.type === "CREDIT" ? e.amount : -e.amount), 0n);
  }
  private held(accountId: number) { return [...this.holds.values()].filter(h => h.accountId === accountId && h.status === "ACTIVE").reduce((sum, h) => sum + h.amount, 0n); }
  getWalletBalance(walletId: string) { const accountId = this.walletAccount(walletId); const ledger = this.balance(accountId); const held = this.held(accountId); return { walletId, ledger: formatMoney(ledger), held: formatMoney(held), available: formatMoney(ledger - held), currency: "INR" as const }; }

  async createTransfer(input: { principalId: string; idempotencyKey: string; sourceWalletId: string; destinationWalletId: string; amount: string | number; reason?: string }): Promise<Transfer> {
    const run = async () => {
      if (!input.idempotencyKey.trim()) throw new LedgerError("VALIDATION", "Idempotency-Key is required");
      if (input.sourceWalletId === input.destinationWalletId) throw new LedgerError("VALIDATION", "Source and destination wallets must be different");
      const amount = parseMoney(input.amount);
      const hash = createHash("sha256").update(JSON.stringify({ ...input, amount: formatMoney(amount) })).digest("hex");
      const idemKey = `${input.principalId}:${input.idempotencyKey}`;
      const prior = this.idempotency.get(idemKey);
      if (prior) { if (prior.hash !== hash) throw new LedgerError("CONFLICT", "Idempotency key was already used with a different payload"); return prior.response!; }
      // Resolve and validate both accounts before posting. The sorted ids model the SQL FOR UPDATE order.
      const sourceAccount = this.walletAccount(input.sourceWalletId);
      const destinationAccount = this.walletAccount(input.destinationWalletId);
      for (const id of [sourceAccount, destinationAccount].sort((a, b) => a - b)) if (!this.accounts.get(id)?.active) throw new LedgerError("VALIDATION", "Wallet account is not active");
      if (this.balance(sourceAccount) - this.held(sourceAccount) < amount) throw new LedgerError("INSUFFICIENT_FUNDS", "Insufficient available balance");
      this.idempotency.set(idemKey, { hash, status: "IN_PROGRESS" });
      const reference = `trf_${randomUUID().slice(0, 8)}`;
      const transaction = this.post("TRANSFER", reference, [
        { accountId: sourceAccount, type: "DEBIT", amount },
        { accountId: destinationAccount, type: "CREDIT", amount },
      ]);
      const transfer: Transfer = { id: randomUUID(), reference, sourceWalletId: input.sourceWalletId, destinationWalletId: input.destinationWalletId, amount, reason: input.reason?.trim() || "Internal transfer", status: "COMPLETED", ledgerTransactionId: transaction.id, createdAt: transaction.createdAt, idempotencyKey: input.idempotencyKey };
      this.transfers.set(transfer.id, transfer);
      this.idempotency.set(idemKey, { hash, status: "SUCCEEDED", response: transfer });
      this.outbox.push({ id: randomUUID(), type: "transfer.completed", aggregateId: transfer.id, payload: transfer, createdAt: transaction.createdAt });
      return transfer;
    };
    const previous = this.mutex; let release!: () => void; this.mutex = new Promise<void>(resolve => { release = resolve; }); await previous; try { return await run(); } finally { release(); }
  }

  listTransfers() { return [...this.transfers.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(this.serializeTransfer); }
  getTransfer(id: string) { const transfer = this.transfers.get(id) ?? [...this.transfers.values()].find(item => item.reference === id); if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found"); return this.serializeTransfer(transfer); }
  private serializeTransfer(transfer: Transfer) { return { ...transfer, amount: formatMoney(transfer.amount) }; }
  cancelTransfer(id: string) { const transfer = this.transfers.get(id); if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found"); if (!["PENDING", "PROCESSING"].includes(transfer.status)) throw new LedgerError("INVALID_STATE", "Only pending or processing transfers can be cancelled"); transfer.status = "CANCELLED"; this.outbox.push({ id: randomUUID(), type: "transfer.cancelled", aggregateId: transfer.id, payload: { reason: "operator_cancelled" }, createdAt: new Date().toISOString() }); return this.serializeTransfer(transfer); }
  reverseTransfer(id: string, reason: string) { const transfer = this.transfers.get(id); if (!transfer) throw new LedgerError("NOT_FOUND", "Transfer not found"); if (transfer.status !== "COMPLETED") throw new LedgerError("INVALID_STATE", "Only completed transfers can be reversed"); const source = this.walletAccount(transfer.sourceWalletId); const destination = this.walletAccount(transfer.destinationWalletId); if (this.balance(destination) - this.held(destination) < transfer.amount) { transfer.status = "REVERSAL_PENDING"; return this.serializeTransfer(transfer); } this.post("REVERSAL", `rev_${transfer.reference}`, [{ accountId: destination, type: "DEBIT", amount: transfer.amount }, { accountId: source, type: "CREDIT", amount: transfer.amount }]); transfer.status = "REVERSED"; this.outbox.push({ id: randomUUID(), type: "transfer.reversed", aggregateId: transfer.id, payload: { reason }, createdAt: new Date().toISOString() }); return this.serializeTransfer(transfer); }
  createHold(walletId: string, amount: string | number, reason?: string) { const accountId = this.walletAccount(walletId); const value = parseMoney(amount); if (this.balance(accountId) - this.held(accountId) < value) throw new LedgerError("INSUFFICIENT_FUNDS", "Insufficient available balance for hold"); const hold = { id: randomUUID(), accountId, amount: value, status: "ACTIVE" as const, reason }; this.holds.set(hold.id, hold); return { ...hold, walletId, amount: formatMoney(value) }; }
  listHolds() {
    return [...this.holds.values()].map(hold => {
      const account = this.accounts.get(hold.accountId);
      return {
        id: hold.id,
        walletId: account?.walletId ?? "",
        amount: formatMoney(hold.amount),
        status: hold.status,
        reason: hold.reason ?? null,
        expiresAt: hold.expiresAt ?? null,
      };
    }).sort((a, b) => a.id.localeCompare(b.id));
  }
  releaseHold(id: string) { const hold = this.holds.get(id); if (!hold) throw new LedgerError("NOT_FOUND", "Hold not found"); if (hold.status !== "ACTIVE") throw new LedgerError("INVALID_STATE", "Only active holds can be released"); hold.status = "RELEASED"; return hold; }
  getStatement(walletId: string) { const accountId = this.walletAccount(walletId); return { walletId, currency: "INR", openingBalance: "0", closingBalance: formatMoney(this.balance(accountId)), lines: this.transactions.filter(t => t.entries.some(e => e.accountId === accountId)).map(t => ({ reference: t.reference, amount: formatMoney(t.entries.find(e => e.accountId === accountId)!.type === "CREDIT" ? t.entries.find(e => e.accountId === accountId)!.amount : -t.entries.find(e => e.accountId === accountId)!.amount), createdAt: t.createdAt })) }; }
  listOutboxEvents(limit = 100) {
    return [...this.outbox]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, Math.max(1, Math.min(500, limit)))
      .map(event => ({ ...event }));
  }
  integrity() { return { balancedTransactions: this.transactions.every(t => { const d = t.entries.filter(e => e.type === "DEBIT").reduce((s, e) => s + e.amount, 0n); const c = t.entries.filter(e => e.type === "CREDIT").reduce((s, e) => s + e.amount, 0n); return d === c && t.entries.length >= 2; }), postedTransactions: this.transactions.length, outboxPending: this.outbox.length }; }
}

export const ledger = new LedgerEngine([
  { walletId: "wlt_anna", openingBalance: "184250" },
  { walletId: "wlt_rohan", openingBalance: "92400" },
  { walletId: "wlt_nisha", openingBalance: "68180" },
  { walletId: "wlt_ishaan", openingBalance: "42750" },
]);
