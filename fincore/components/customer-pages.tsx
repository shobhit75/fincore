'use client';

import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  addCustomerBeneficiary,
  approveCustomerBeneficiaryRequest,
  confirmCustomerOwnershipRecovery,
  createCustomerTransfer,
  declineCustomerOwnershipRecovery,
  getCustomerBeneficiaryRequests,
  getCustomerOwnershipHistory,
  getCustomerOwnershipRecoveryRequests,
  rejectCustomerBeneficiaryRequest,
  releaseCustomerWalletOwnership,
  getCustomerBeneficiaries,
  getCustomerStatement,
  getCustomerWalletBalance,
  getCustomerTransfers,
  getCustomerWallets,
  getCustomerPaymentIntents,
  createCustomerPaymentIntent,
  requestCustomerRefund,
  getCustomerRefunds,
  createCustomerDispute,
  getCustomerDisputes,
  getCustomerNotifications,
  markCustomerNotificationRead,
  getCustomerAuthSessions,
  revokeCustomerAuthSession,
  revokeOtherCustomerAuthSessions,
} from "@/lib/fincore-api";
import type {
  CustomerTransfer,
  CustomerWallet,
  CustomerPaymentIntent,
  CustomerRefund,
  CustomerAuthSession,
} from "@/lib/fincore-api";
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Bell, Check, CreditCard, MonitorSmartphone, Plus, RotateCcw, Send, ShieldAlert, ShieldCheck } from "lucide-react";
import { Button, EmptyState, LoadingState, StatusBadge, SuccessNote } from "@/components/ui";

function formatCustomerMoney(value: string, currency = "INR"): string {
  const trimmed = value.trim();
  const negative = trimmed.startsWith("-");
  const unsigned = negative ? trimmed.slice(1) : trimmed;
  const parts = unsigned.split(".");
  const whole = (parts[0] || "0").replace(/^0+(?=\d)/, "");
  const fractionRaw = parts[1] || "";
  const lastThree = whole.slice(-3);
  const leading = whole.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
  const grouped = leading ? leading + "," + lastThree : lastThree;
  const fraction = fractionRaw.replace(/0+$/, "");
  const symbol = currency === "INR" ? "₹" : currency + " ";
  return (negative ? "-" : "") + symbol + (grouped || "0") + (fraction ? "." + fraction : "");
}

function formatCustomerDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date unavailable";
  return date.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function ApiError({ message, retry }: { message: string; retry: () => void }) {
  return (
    <div className="rounded-2xl border border-[#f0c9c4] bg-white p-5 shadow-soft">
      <p className="text-sm font-semibold text-ink">Customer API request failed</p>
      <p className="mt-1 text-xs leading-5 text-[#71808c]">{message}</p>
      <button onClick={retry} className="mt-3 rounded-lg border border-[#d7dad3] px-3 py-2 text-xs font-semibold text-ink hover:bg-[#f4f5f0]">Retry request</button>
    </div>
  );
}

function PageHeading({ title, eyebrow, description, action }: {
  title: string;
  eyebrow: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="mb-7 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
      <div>
        <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.16em] text-[#8a969d]">{eyebrow}</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-[-0.055em] text-ink">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-[#71808c]">{description}</p>
      </div>
      {action}
    </div>
  );
}

function WalletCard({ wallet }: { wallet: CustomerWallet }) {
  return (
    <Link href={"/wallets/" + encodeURIComponent(wallet.walletId)} className="rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft transition hover:-translate-y-0.5 hover:shadow-card">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold text-ink">Wallet {wallet.walletId}</p>
        <StatusBadge status={wallet.status} />
      </div>
      <p className="mt-6 font-mono-ui text-2xl font-bold tracking-[-0.06em] text-ink">{formatCustomerMoney(wallet.available, wallet.currency)}</p>
      <p className="mt-1 text-xs text-[#7b8790]">Available balance</p>
      <div className="mt-5 grid grid-cols-2 gap-3 border-t border-[#eef0ea] pt-4 text-xs">
        <div><p className="text-[#839096]">Ledger balance</p><p className="mt-1 font-semibold text-ink">{formatCustomerMoney(wallet.ledger, wallet.currency)}</p></div>
        <div><p className="text-[#839096]">Held amount</p><p className="mt-1 font-semibold text-ink">{formatCustomerMoney(wallet.held, wallet.currency)}</p></div>
      </div>
    </Link>
  );
}

function TransferRows({ transfers }: { transfers: CustomerTransfer[] }) {
  if (!transfers.length) {
    return <EmptyState title="No transfers yet" detail="Your transfer history will appear here when a transfer involves one of your wallets." />;
  }
  return (
    <div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">
      {transfers.map((transfer) => (
        <div key={transfer.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef0ea] p-4 last:border-0">
          <div className="flex items-center gap-3">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef2f5] text-ink">
              {transfer.direction === "OUTGOING" ? <ArrowUpRight size={16} /> : <ArrowDownLeft size={16} />}
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">{transfer.direction === "OUTGOING" ? "Transfer sent" : "Transfer received"}</p>
              <p className="font-mono-ui mt-1 text-[10px] text-[#89949b]">{transfer.reference} · {formatCustomerDate(transfer.createdAt)}</p>
              <p className="font-mono-ui mt-1 text-[9px] text-[#a0a9ad]">Your wallet: {transfer.walletId}</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <p className="font-mono-ui text-sm font-semibold text-ink">{formatCustomerMoney(transfer.amount)}</p>
            <StatusBadge status={transfer.status} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function CustomerDashboard() {
  const walletsQuery = useQuery({ queryKey: ["fincore", "customer-wallets"], queryFn: getCustomerWallets, retry: false });
  const transfersQuery = useQuery({ queryKey: ["fincore", "customer-transfers"], queryFn: getCustomerTransfers, retry: false });

  return (
    <div className="animate-in">
      <PageHeading title="Your wallet, in plain sight." eyebrow="Customer dashboard" description="Balances and transfer history returned for your authenticated customer account." />
      {walletsQuery.isPending || transfersQuery.isPending ? <LoadingState /> :
        walletsQuery.isError ? <ApiError message={walletsQuery.error.message} retry={() => { void walletsQuery.refetch(); }} /> :
        transfersQuery.isError ? <ApiError message={transfersQuery.error.message} retry={() => { void transfersQuery.refetch(); }} /> :
        <div>
          <section className="balance-glow rounded-3xl p-6 text-white shadow-card sm:p-8">
            <div className="flex items-center justify-between gap-3">
              <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.18em] text-[#97aaba]">Wallets assigned to your identity</p>
              <span className="rounded-xl border border-[#547063] bg-[#1c3942] px-2.5 py-1.5 font-mono-ui text-[9px] uppercase tracking-[0.13em] text-[#c9f5a0]">API VERIFIED</span>
            </div>
            <p className="mt-5 font-mono-ui text-4xl font-bold tracking-[-0.07em] text-lime">{walletsQuery.data.length}</p>
            <p className="mt-2 text-xs text-[#b5c4cf]">Persistent wallet ownership is checked by the backend.</p>
            <div className="mt-7 flex flex-wrap gap-2">
              <Link href="/transfers/new"><Button variant="lime" size="sm"><Send size={14} /> Make a transfer</Button></Link>
              <Link href="/wallets"><Button variant="ghost" size="sm" className="border border-[#3b5266] text-[#dce6ed] hover:bg-[#20364b] hover:text-white">View wallets <ArrowRight size={14} /></Button></Link>
            </div>
          </section>
          <section className="mt-8">
            <div className="mb-4 flex items-end justify-between gap-3">
              <div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Ownership-checked records</p><h2 className="mt-1 text-xl font-semibold tracking-[-0.04em] text-ink">Your wallets</h2></div>
              <Link href="/wallets" className="text-xs font-semibold text-ink">All wallets <ArrowRight size={14} /></Link>
            </div>
            {walletsQuery.data.length ? <div className="grid gap-3 lg:grid-cols-2">{walletsQuery.data.map((wallet) => <WalletCard key={wallet.walletId} wallet={wallet} />)}</div> :
              <EmptyState title="No wallets assigned" detail="Ask an operations administrator to provision a wallet for this customer." />}
          </section>
          <section className="mt-8">
            <div className="mb-4 flex items-end justify-between gap-3">
              <div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Customer transfer history</p><h2 className="mt-1 text-xl font-semibold tracking-[-0.04em] text-ink">Recent transfers</h2></div>
              <Link href="/transfers" className="text-xs font-semibold text-ink">All transfers <ArrowRight size={14} /></Link>
            </div>
            <TransferRows transfers={transfersQuery.data.slice(0, 5)} />
          </section>
        </div>}
    </div>
  );
}

export function CustomerWalletsPage() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["fincore", "customer-wallets"], queryFn: getCustomerWallets, retry: false });
  const recoveryQuery = useQuery({
    queryKey: ["fincore", "customer-wallet-ownership-recovery"],
    queryFn: getCustomerOwnershipRecoveryRequests,
    retry: false,
  });
  const historyQuery = useQuery({
    queryKey: ["fincore", "customer-wallet-ownership-history"],
    queryFn: getCustomerOwnershipHistory,
    retry: false,
  });
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [declineReasons, setDeclineReasons] = useState<Record<string, string>>({});
  const [releaseWalletId, setReleaseWalletId] = useState<string | null>(null);
  const [releaseReason, setReleaseReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const refreshOwnershipData = async () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallets"] }),
    queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallet-ownership-recovery"] }),
    queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallet-ownership-history"] }),
    queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiaries"] }),
    queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiary-requests"] }),
  ]);

  const confirmRecovery = async (requestId: string) => {
    setActionError(null);
    setActionSuccess(null);
    setPendingAction(requestId);
    try {
      await confirmCustomerOwnershipRecovery(requestId);
      await refreshOwnershipData();
      setActionSuccess("Wallet ownership confirmed. Previous beneficiary approvals have been invalidated; senders must request your approval again.");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Wallet recovery could not be confirmed");
    } finally {
      setPendingAction(null);
    }
  };

  const declineRecovery = async (requestId: string) => {
    const reason = declineReasons[requestId]?.trim() ?? "";
    if (reason.length < 3 || reason.length > 255) {
      setActionError("Enter a decline reason between 3 and 255 characters.");
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setPendingAction(requestId);
    try {
      await declineCustomerOwnershipRecovery(requestId, reason);
      await refreshOwnershipData();
      setDeclineReasons((current) => ({ ...current, [requestId]: "" }));
      setActionSuccess("Wallet recovery request declined. No ownership change was made.");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Wallet recovery could not be declined");
    } finally {
      setPendingAction(null);
    }
  };

  const releaseOwnership = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!releaseWalletId) return;
    const reason = releaseReason.trim();
    if (reason.length < 3 || reason.length > 255) {
      setActionError("Enter a release reason between 3 and 255 characters.");
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    setPendingAction(releaseWalletId);
    try {
      await releaseCustomerWalletOwnership(releaseWalletId, reason);
      await refreshOwnershipData();
      setActionSuccess("Wallet ownership released. Its previous beneficiary approvals were invalidated.");
      setReleaseWalletId(null);
      setReleaseReason("");
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Wallet ownership could not be released");
    } finally {
      setPendingAction(null);
    }
  };

  return (
    <div className="animate-in">
      <PageHeading title="Wallets" eyebrow="Money spaces" description="Only wallets assigned to your verified customer identity are shown. Ownership recovery requires your confirmation; voluntary release is allowed only when the wallet is empty and has no active holds or in-flight transfers." />
      {actionError && <p role="alert" className="mb-4 rounded-xl border border-[#f0c9c4] bg-white p-3 text-xs text-[#a33f36]">{actionError}</p>}
      {actionSuccess && <div className="mb-4"><SuccessNote>{actionSuccess}</SuccessNote></div>}

      <section className="mb-8">
        <div className="mb-4">
          <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Your current wallets</p>
          <h2 className="mt-1 text-xl font-semibold text-ink">Wallet ownership</h2>
        </div>
        {query.isPending ? <LoadingState /> : query.isError ? <ApiError message={query.error.message} retry={() => { void query.refetch(); }} /> :
          query.data.length ? <div className="grid gap-4 lg:grid-cols-2">{query.data.map((wallet) => (
            <div key={wallet.walletId} className="space-y-3">
              <WalletCard wallet={wallet} />
              <div className="flex justify-end">
                <Button type="button" size="sm" variant="secondary" disabled={pendingAction !== null} onClick={() => {
                  setActionError(null);
                  setReleaseWalletId((current) => current === wallet.walletId ? null : wallet.walletId);
                  setReleaseReason("");
                }}>
                  {releaseWalletId === wallet.walletId ? "Cancel release" : "Release ownership"}
                </Button>
              </div>
              {releaseWalletId === wallet.walletId && (
                <form onSubmit={releaseOwnership} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
                  <h3 className="text-sm font-semibold text-ink">Release {wallet.walletId}</h3>
                  <p className="mt-1 text-xs leading-5 text-[#71808c]">The server will refuse release unless the ledger balance is zero, no active holds remain, and no transfer is in flight. This does not delete the wallet or its ledger history.</p>
                  <label className="mt-3 block text-xs font-semibold text-ink">Reason
                    <textarea value={releaseReason} onChange={(event) => setReleaseReason(event.target.value)} minLength={3} maxLength={255} required rows={2} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm outline-none focus:border-ink" placeholder="Closing an unused wallet" />
                  </label>
                  <div className="mt-3 flex justify-end">
                    <Button type="submit" size="sm" variant="danger" disabled={pendingAction !== null || releaseReason.trim().length < 3}>
                      {pendingAction === wallet.walletId ? "Releasing..." : "Confirm release"}
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ))}</div> : <EmptyState title="No wallets yet" detail="Ask an operations administrator to provision a wallet for this customer." />}
      </section>

      <section className="mb-8">
        <div className="mb-4">
          <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Account recovery</p>
          <h2 className="mt-1 text-xl font-semibold text-ink">Confirm wallet ownership</h2>
          <p className="mt-1 text-xs leading-5 text-[#71808c]">A recovery is reviewed by a second administrator. The proposed new owner must then confirm it from this authenticated customer account.</p>
        </div>
        {recoveryQuery.isPending ? <LoadingState /> : recoveryQuery.isError ? <ApiError message={recoveryQuery.error.message} retry={() => { void recoveryQuery.refetch(); }} /> :
          recoveryQuery.data.length ? <div className="space-y-3">{recoveryQuery.data.map((request) => (
            <article key={request.requestId} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="font-mono-ui text-sm font-semibold text-ink">{request.walletId}</p>
                  <p className="mt-1 text-xs text-[#71808c]">Previous owner: {request.previousOwnerName} · Requested by {request.requestedByAdminName}</p>
                  <p className="mt-2 text-xs leading-5 text-[#52616a]">{request.reason}</p>
                  <p className="mt-1 text-[10px] text-[#89949b]">Created {formatCustomerDate(request.createdAt)}{request.approvedAt ? " · Approved " + formatCustomerDate(request.approvedAt) : ""}</p>
                </div>
                <StatusBadge status="PENDING_CONFIRMATION" label="Awaiting your confirmation" />
              </div>
              <label className="mt-4 block text-xs font-semibold text-ink">Decline reason (only required when declining)
                <input value={declineReasons[request.requestId] ?? ""} onChange={(event) => setDeclineReasons((current) => ({ ...current, [request.requestId]: event.target.value }))} maxLength={255} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm outline-none focus:border-ink" placeholder="I did not request this wallet" />
              </label>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                <Button type="button" size="sm" variant="danger" disabled={pendingAction !== null || (declineReasons[request.requestId]?.trim().length ?? 0) < 3} onClick={() => { void declineRecovery(request.requestId); }}>
                  {pendingAction === request.requestId ? "Saving..." : "Decline recovery"}
                </Button>
                <Button type="button" size="sm" variant="lime" disabled={pendingAction !== null} onClick={() => { void confirmRecovery(request.requestId); }}>
                  {pendingAction === request.requestId ? "Confirming..." : "Confirm ownership"}
                </Button>
              </div>
            </article>
          ))}</div> : <EmptyState title="No recovery requests" detail="If operations initiates a reviewed recovery for one of your wallets, the confirmation will appear here." />}
      </section>

      <section>
        <div className="mb-4">
          <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Immutable ownership log</p>
          <h2 className="mt-1 text-xl font-semibold text-ink">Ownership history</h2>
        </div>
        {historyQuery.isPending ? <LoadingState /> : historyQuery.isError ? <ApiError message={historyQuery.error.message} retry={() => { void historyQuery.refetch(); }} /> :
          historyQuery.data.length ? <div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">
            {historyQuery.data.map((event) => (
              <div key={event.eventId} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef0ea] p-4 last:border-0">
                <div>
                  <p className="text-sm font-semibold text-ink">{event.eventType.replaceAll("_", " ")}</p>
                  <p className="font-mono-ui mt-1 text-[10px] text-[#89949b]">{event.walletId} · {formatCustomerDate(event.createdAt)}</p>
                  <p className="mt-1 text-xs text-[#71808c]">{event.reason}</p>
                </div>
                <StatusBadge status={event.eventType} />
              </div>
            ))}
          </div> : <EmptyState title="No ownership changes recorded" detail="Initial assignment, release and recovery actions will appear here as immutable audit events." />}
      </section>
    </div>
  );
}

export function CustomerWalletDetailPage({ walletId }: { walletId: string }) {
  const balanceQuery = useQuery({
    queryKey: ["fincore", "wallet-balance", walletId],
    queryFn: () => getCustomerWalletBalance(walletId),
    retry: false,
  });
  const statementQuery = useQuery({
    queryKey: ["fincore", "wallet-statement", walletId],
    queryFn: () => getCustomerStatement(walletId),
    retry: false,
  });
  return (
    <div className="animate-in">
      <PageHeading title="Wallet detail" eyebrow="Customer wallet" description={"The API checks ownership before returning wallet " + walletId + "."} action={<Link href="/wallets"><Button variant="secondary" size="sm"><ArrowLeft size={14} /> All wallets</Button></Link>} />
      {balanceQuery.isPending ? <LoadingState /> : balanceQuery.isError ? <ApiError message={balanceQuery.error.message} retry={() => { void balanceQuery.refetch(); }} /> :
        <section className="balance-glow rounded-3xl p-6 text-white shadow-card sm:p-8">
          <p className="font-mono-ui text-[10px] uppercase tracking-[0.18em] text-[#97aaba]">Available balance</p>
          <p className="mt-4 font-mono-ui text-4xl font-bold tracking-[-0.06em] text-lime">{formatCustomerMoney(balanceQuery.data.available, balanceQuery.data.currency)}</p>
          <div className="mt-6 grid grid-cols-2 gap-4 border-t border-[#31485c] pt-4 sm:grid-cols-3">
            <div><p className="text-[10px] text-[#97aaba]">Ledger</p><p className="mt-1 text-sm font-semibold">{formatCustomerMoney(balanceQuery.data.ledger, balanceQuery.data.currency)}</p></div>
            <div><p className="text-[10px] text-[#97aaba]">Held</p><p className="mt-1 text-sm font-semibold">{formatCustomerMoney(balanceQuery.data.held, balanceQuery.data.currency)}</p></div>
            <div className="col-span-2 sm:col-span-1"><p className="text-[10px] text-[#97aaba]">Wallet</p><p className="mt-1 truncate text-sm font-semibold">{balanceQuery.data.walletId}</p></div>
          </div>
        </section>}
      <section className="mt-8">
        <div className="mb-4"><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Posted ledger history</p><h2 className="mt-1 text-xl font-semibold text-ink">Statement lines</h2></div>
        {statementQuery.isPending ? <LoadingState /> : statementQuery.isError ? <ApiError message={statementQuery.error.message} retry={() => { void statementQuery.refetch(); }} /> :
          statementQuery.data.lines.length ? <div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">
            {statementQuery.data.lines.map((line, index) => <div key={line.reference + "-" + index} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef0ea] p-4 last:border-0">
              <div><p className="font-mono-ui text-xs font-semibold text-ink">{line.reference}</p><p className="mt-1 text-[10px] text-[#89949b]">{formatCustomerDate(line.createdAt)}</p></div>
              <p className="font-mono-ui text-sm font-semibold text-ink">{formatCustomerMoney(line.amount, statementQuery.data.currency)}</p>
            </div>)}
          </div> : <EmptyState title="No posted entries" detail="No ledger lines have been posted to this wallet." />}
      </section>
    </div>
  );
}

export function CustomerTransfersPage({ title = "Transfers", eyebrow = "Money movement" }: { title?: string; eyebrow?: string }) {
  const query = useQuery({ queryKey: ["fincore", "customer-transfers"], queryFn: getCustomerTransfers, retry: false });
  return (
    <div className="animate-in">
      <PageHeading title={title} eyebrow={eyebrow} description="Transfer history is scoped to wallets you own. Counterparty wallet identifiers are not exposed." action={<Link href="/transfers/new"><Button variant="lime" size="sm"><Plus size={14} /> New transfer</Button></Link>} />
      {query.isPending ? <LoadingState /> : query.isError ? <ApiError message={query.error.message} retry={() => { void query.refetch(); }} /> : <TransferRows transfers={query.data} />}
    </div>
  );
}

export function CustomerTransferForm() {
  const queryClient = useQueryClient();
  const walletsQuery = useQuery({ queryKey: ["fincore", "customer-wallets"], queryFn: getCustomerWallets, retry: false });
  const beneficiariesQuery = useQuery({ queryKey: ["fincore", "customer-beneficiaries"], queryFn: getCustomerBeneficiaries, retry: false });
  const [sourceWalletId, setSourceWalletId] = useState("");
  const [destinationWalletId, setDestinationWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [reason, setReason] = useState("");
  const [review, setReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ id: string; reference: string; amount: string; status: string } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKeyRef = useRef<string | null>(null);

  const wallets = walletsQuery.data || [];
  const beneficiaries = beneficiariesQuery.data || [];
  const selectedSourceId = sourceWalletId || (wallets[0] && wallets[0].walletId) || "";
  const selectedDestinationId = destinationWalletId || (beneficiaries[0] && beneficiaries[0].walletId) || "";
  const amountPatternValid = /^\d{1,16}(?:\.\d{1,4})?$/.test(amount.trim());
  const amountIsPositive = amountPatternValid && /[1-9]/.test(amount.trim());
  const amountIsValid = amountPatternValid && amountIsPositive;

  const submit = async () => {
    if (!amountIsValid || !selectedSourceId || !selectedDestinationId || selectedSourceId === selectedDestinationId) {
      setError("Choose different source and beneficiary wallets, and enter a positive amount with up to four decimal places.");
      return;
    }
    const key = idempotencyKeyRef.current || (idempotencyKeyRef.current = window.crypto.randomUUID());
    setSubmitting(true);
    setError(null);
    try {
      const created = await createCustomerTransfer({
        sourceWalletId: selectedSourceId,
        destinationWalletId: selectedDestinationId,
        amount: amount.trim(),
        ...(reason.trim() ? { reason: reason.trim() } : {}),
      }, key);
      setResult(created);
      setReview(false);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallets"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-transfers"] }),
      ]);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The transfer request failed. Retry with the same idempotency key.");
      // Do not rotate the key after a timeout: the original request may have committed.
    } finally {
      setSubmitting(false);
    }
  };

  const changeDraft = (setter: (value: string) => void, value: string) => {
    setter(value);
    idempotencyKeyRef.current = null;
    setError(null);
  };

  if (result) {
    return (
      <div className="mx-auto max-w-2xl rounded-3xl border border-[#dfe1da] bg-white p-7 shadow-card sm:p-10">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#e7f8ee] text-[#2a9c71]"><Check size={28} /></span>
        <p className="font-mono-ui mt-6 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7d8a92]">API response received</p>
        <h2 className="mt-2 text-2xl font-semibold tracking-[-0.05em] text-ink">Transfer request recorded.</h2>
        <p className="mt-3 text-sm leading-6 text-[#71808c]">The status below is the status returned by FinCore. It is not inferred by the browser.</p>
        <div className="mt-6 rounded-2xl bg-[#f7f8f4] p-4">
          <div className="flex justify-between gap-4 border-b border-[#e2e5de] pb-3"><span className="text-xs text-[#71808c]">Reference</span><span className="font-mono-ui text-xs font-semibold text-ink">{result.reference}</span></div>
          <div className="flex justify-between gap-4 border-b border-[#e2e5de] py-3"><span className="text-xs text-[#71808c]">Amount</span><span className="font-mono-ui text-sm font-semibold text-ink">{formatCustomerMoney(result.amount)}</span></div>
          <div className="flex justify-between gap-4 pt-3"><span className="text-xs text-[#71808c]">Status</span><StatusBadge status={result.status} /></div>
        </div>
        <div className="mt-6 flex flex-wrap gap-2">
          <Link href="/transfers"><Button variant="primary">View transfers</Button></Link>
          <Link href="/dashboard"><Button variant="secondary">Back to dashboard</Button></Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeading title="New transfer" eyebrow="Customer transfer" description="The API validates wallet ownership, beneficiary registration, available funds and idempotency." />
      {walletsQuery.isPending || beneficiariesQuery.isPending ? <LoadingState /> :
        walletsQuery.isError ? <ApiError message={walletsQuery.error.message} retry={() => { void walletsQuery.refetch(); }} /> :
        beneficiariesQuery.isError ? <ApiError message={beneficiariesQuery.error.message} retry={() => { void beneficiariesQuery.refetch(); }} /> :
        wallets.length === 0 ? <EmptyState title="No source wallet" detail="A wallet must be provisioned for your customer account before you can transfer." /> :
        beneficiaries.length === 0 ? <div className="rounded-2xl border border-[#dfe1da] bg-white p-5"><p className="text-sm font-semibold text-ink">Add a beneficiary first</p><p className="mt-1 text-xs text-[#71808c]">Transfers can only be sent to an active internal wallet registered as your beneficiary.</p><Link href="/beneficiaries" className="mt-3 inline-flex text-xs font-semibold text-ink">Manage beneficiaries <ArrowRight size={14} /></Link></div> :
        <div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card">
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-xs font-semibold text-ink">From wallet
              <select value={selectedSourceId} onChange={(event) => changeDraft(setSourceWalletId, event.target.value)} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm font-normal outline-none focus:border-ink">
                {wallets.map((wallet) => <option key={wallet.walletId} value={wallet.walletId}>{wallet.walletId} · {formatCustomerMoney(wallet.available, wallet.currency)} available</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink">Beneficiary
              <select value={selectedDestinationId} onChange={(event) => changeDraft(setDestinationWalletId, event.target.value)} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm font-normal outline-none focus:border-ink">
                {beneficiaries.map((beneficiary) => <option key={beneficiary.walletId} value={beneficiary.walletId}>{beneficiary.alias} · {beneficiary.walletId}</option>)}
              </select>
            </label>
            <label className="block text-xs font-semibold text-ink sm:col-span-2">Amount (INR)
              <input inputMode="decimal" value={amount} onChange={(event) => changeDraft(setAmount, event.target.value)} placeholder="0.00" className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 font-mono-ui text-sm outline-none focus:border-ink" />
              <span className="mt-1 block text-[10px] font-normal text-[#89949b]">Decimal string only; up to four fractional digits supported by the ledger API.</span>
            </label>
            <label className="block text-xs font-semibold text-ink sm:col-span-2">Note (optional)
              <input value={reason} maxLength={255} onChange={(event) => changeDraft(setReason, event.target.value)} placeholder="What is this transfer for?" className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm outline-none focus:border-ink" />
            </label>
          </div>
          {selectedSourceId === selectedDestinationId && <p className="mt-3 text-xs text-coral">Source and destination wallets must be different.</p>}
          {error && <p role="alert" className="mt-4 rounded-xl border border-[#f0c9c4] bg-[#fff3f1] p-3 text-xs leading-5 text-[#a33f36]">{error}</p>}
          {!review ? (
            <div className="mt-6 flex justify-end"><Button variant="lime" onClick={() => {
              if (!amountIsValid || selectedSourceId === selectedDestinationId) {
                setError("Enter a valid amount and choose a different destination.");
                return;
              }
              setError(null);
              setReview(true);
            }}>Review transfer <ArrowRight size={15} /></Button></div>
          ) : (
            <div className="mt-6 rounded-2xl bg-[#f0f5e7] p-4">
              <p className="text-sm font-semibold text-ink">Review before sending</p>
              <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2">
                <p><span className="text-[#71808c]">From:</span> {selectedSourceId}</p>
                <p><span className="text-[#71808c]">To:</span> {selectedDestinationId}</p>
                <p><span className="text-[#71808c]">Amount:</span> {formatCustomerMoney(amount, "INR")}</p>
                <p><span className="text-[#71808c]">Currency:</span> INR</p>
              </div>
              <p className="mt-3 text-[10px] leading-5 text-[#71808c]">A stable idempotency key is reused if you retry this same request after a timeout.</p>
              <div className="mt-4 flex flex-wrap justify-end gap-2">
                <Button variant="secondary" onClick={() => setReview(false)} disabled={submitting}>Edit</Button>
                <Button variant="lime" onClick={() => { void submit(); }} disabled={submitting}>{submitting ? "Submitting..." : <>Confirm transfer <ArrowRight size={15} /></>}</Button>
              </div>
            </div>
          )}
        </div>}
    </div>
  );
}

export function CustomerBeneficiariesPage() {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["fincore", "customer-beneficiaries"], queryFn: getCustomerBeneficiaries, retry: false });
  const requestsQuery = useQuery({ queryKey: ["fincore", "customer-beneficiary-requests"], queryFn: getCustomerBeneficiaryRequests, retry: false });
  const [walletId, setWalletId] = useState("");
  const [alias, setAlias] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [respondingId, setRespondingId] = useState<string | null>(null);
  const [requestError, setRequestError] = useState<string | null>(null);

  const add = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError(null);
    setSaved(false);
    if (!walletId.trim() || !alias.trim()) {
      setError("Enter an internal wallet ID and a beneficiary alias.");
      return;
    }
    setSubmitting(true);
    try {
      const result = await addCustomerBeneficiary({ walletId: walletId.trim(), alias: alias.trim() });
      setSaved(!result.alreadyAdded);
      setWalletId("");
      setAlias("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiaries"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiary-requests"] }),
      ]);
      if (result.alreadyAdded) setError("This beneficiary has already been approved.");
      else if (result.alreadyPending) setSaved(true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Beneficiary request could not be submitted");
    } finally {
      setSubmitting(false);
    }
  };

  const respond = async (requestId: string, approve: boolean) => {
    setRequestError(null);
    setRespondingId(requestId);
    try {
      if (approve) await approveCustomerBeneficiaryRequest(requestId);
      else await rejectCustomerBeneficiaryRequest(requestId);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiaries"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-beneficiary-requests"] }),
      ]);
    } catch (cause) {
      setRequestError(cause instanceof Error ? cause.message : "Beneficiary decision could not be saved");
    } finally {
      setRespondingId(null);
    }
  };

  return (
    <div className="animate-in">
      <PageHeading title="Beneficiaries" eyebrow="Recipient-approved destinations" description="A beneficiary request stays pending until the authenticated owner of the destination wallet approves it." />
      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-7">
          <section>
            <p className="font-mono-ui mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Requests to your wallets</p>
            <h2 className="mb-4 text-xl font-semibold text-ink">Incoming approval requests</h2>
            {requestsQuery.isPending ? <LoadingState /> : requestsQuery.isError ? <ApiError message={requestsQuery.error.message} retry={() => { void requestsQuery.refetch(); }} /> :
              requestsQuery.data.length ? <div className="space-y-3">{requestsQuery.data.map((item) => (
                <div key={item.requestId} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="text-sm font-semibold text-ink">{item.requesterName} requested access as a beneficiary</p>
                      <p className="mt-1 text-xs text-[#71808c]">Alias: {item.alias} · {item.currency}</p>
                      <p className="font-mono-ui mt-1 text-[10px] text-[#89949b]">{item.walletId} · {formatCustomerDate(item.createdAt)}</p>
                    </div>
                    <StatusBadge status="PENDING" />
                  </div>
                  <div className="mt-4 flex flex-wrap justify-end gap-2">
                    <Button type="button" variant="secondary" disabled={respondingId !== null} onClick={() => { void respond(item.requestId, false); }}>
                      {respondingId === item.requestId ? "Saving..." : "Reject"}
                    </Button>
                    <Button type="button" variant="lime" disabled={respondingId !== null} onClick={() => { void respond(item.requestId, true); }}>
                      Approve request
                    </Button>
                  </div>
                </div>
              ))}</div> : <EmptyState title="No approval requests" detail="Requests for wallets you own will appear here. Approving a request authorizes that customer to send internal sandbox transfers to your wallet." />}
            {requestError && <p role="alert" className="mt-3 rounded-xl border border-[#f0c9c4] bg-white p-3 text-xs text-[#a33f36]">{requestError}</p>}
          </section>
          <section>
            <p className="font-mono-ui mb-2 text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Server-owned beneficiary list</p>
            <h2 className="mb-4 text-xl font-semibold text-ink">Your beneficiaries</h2>
            {query.isPending ? <LoadingState /> : query.isError ? <ApiError message={query.error.message} retry={() => { void query.refetch(); }} /> :
              query.data.length ? <div className="space-y-3">{query.data.map((item) => (
                <div key={item.walletId} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
                  <p className="text-sm font-semibold text-ink">{item.alias}</p>
                  <p className="font-mono-ui mt-1 text-[10px] text-[#7b8790]">{item.walletId}</p>
                  <div className="mt-3 flex items-center justify-between text-xs">
                    <span className="text-[#71808c]">{item.currency}</span>
                    <StatusBadge status={item.status} />
                  </div>
                  {item.verifiedAt && <p className="mt-2 text-[10px] text-[#89949b]">Approved {formatCustomerDate(item.verifiedAt)}</p>}
                </div>
              ))}</div> : <EmptyState title="No beneficiaries yet" detail="Submit an internal wallet ID. The wallet owner must approve it before you can send a transfer." />}
          </section>
        </div>
        <section className="rounded-3xl border border-[#dfe1da] bg-white p-5 shadow-card">
          <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">New destination</p>
          <h2 className="mt-1 text-lg font-semibold text-ink">Request beneficiary approval</h2>
          <p className="mt-2 text-xs leading-5 text-[#71808c]">Enter an existing active internal wallet ID. Its authenticated owner must approve the request before it can receive your customer transfers.</p>
          <form onSubmit={add} className="mt-5 space-y-4">
            <label className="block text-xs font-semibold text-ink">Internal wallet ID
              <input value={walletId} onChange={(event) => setWalletId(event.target.value)} maxLength={64} required className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 font-mono-ui text-sm outline-none focus:border-ink" placeholder="wallet_reference" />
            </label>
            <label className="block text-xs font-semibold text-ink">Alias
              <input value={alias} onChange={(event) => setAlias(event.target.value)} maxLength={80} required className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm outline-none focus:border-ink" placeholder="Rent / Family / Savings" />
            </label>
            {error && <p role="alert" className="rounded-xl border border-[#f0c9c4] bg-[#fff3f1] p-3 text-xs text-[#a33f36]">{error}</p>}
            {saved && <SuccessNote>Approval request submitted. The destination owner must approve it before it can be used.</SuccessNote>}
            <div className="flex justify-end"><Button type="submit" variant="lime" disabled={submitting}>{submitting ? "Submitting..." : <>Request approval <ArrowRight size={15} /></>}</Button></div>
          </form>
          <p className="mt-5 border-t border-[#eef0ea] pt-4 text-[10px] leading-5 text-[#89949b]">Approval verifies control of the internal FinCore wallet through its authenticated owner. It does not verify a real-world bank account, UPI ID, or recipient identity.</p>
        </section>
      </div>
    </div>
  );
}

export function CustomerStatementsPage() {
  const walletsQuery = useQuery({ queryKey: ["fincore", "customer-wallets"], queryFn: getCustomerWallets, retry: false });
  const [walletId, setWalletId] = useState("");
  const selectedWalletId = walletId || (walletsQuery.data && walletsQuery.data[0] && walletsQuery.data[0].walletId) || "";
  const statementQuery = useQuery({
    queryKey: ["fincore", "wallet-statement", selectedWalletId],
    queryFn: () => getCustomerStatement(selectedWalletId),
    enabled: Boolean(selectedWalletId),
    retry: false,
  });

  return (
    <div className="animate-in">
      <PageHeading title="Statements" eyebrow="Ledger records" description="Statement lines are returned from the authenticated wallet statement API." />
      {walletsQuery.isPending ? <LoadingState /> : walletsQuery.isError ? <ApiError message={walletsQuery.error.message} retry={() => { void walletsQuery.refetch(); }} /> :
        walletsQuery.data.length === 0 ? <EmptyState title="No wallets assigned" detail="A statement becomes available when an administrator provisions a wallet." /> :
        <div>
          <label className="block max-w-lg text-xs font-semibold text-ink">Choose wallet
            <select value={selectedWalletId} onChange={(event) => setWalletId(event.target.value)} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm">
              {walletsQuery.data.map((wallet) => <option key={wallet.walletId} value={wallet.walletId}>{wallet.walletId}</option>)}
            </select>
          </label>
          {statementQuery.isPending ? <div className="mt-5"><LoadingState /></div> : statementQuery.isError ? <div className="mt-5"><ApiError message={statementQuery.error.message} retry={() => { void statementQuery.refetch(); }} /></div> :
            <div className="mt-6 rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft">
              <div className="flex flex-wrap justify-between gap-4 border-b border-[#eef0ea] pb-4">
                <div><p className="text-sm font-semibold text-ink">Wallet {statementQuery.data.walletId}</p><p className="mt-1 text-xs text-[#7b8790]">Opening balance: {formatCustomerMoney(statementQuery.data.openingBalance, statementQuery.data.currency)}</p></div>
                <div className="text-right"><p className="text-[10px] uppercase tracking-wider text-[#7b8790]">Closing ledger balance</p><p className="mt-1 font-mono-ui text-lg font-bold text-ink">{formatCustomerMoney(statementQuery.data.closingBalance, statementQuery.data.currency)}</p></div>
              </div>
              {statementQuery.data.lines.length ? <div className="mt-2">{statementQuery.data.lines.map((line, index) => (
                <div key={line.reference + "-" + index} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef0ea] py-4 last:border-0">
                  <div><p className="font-mono-ui text-xs font-semibold text-ink">{line.reference}</p><p className="mt-1 text-[10px] text-[#89949b]">{formatCustomerDate(line.createdAt)}</p></div>
                  <p className="font-mono-ui text-sm font-semibold text-ink">{formatCustomerMoney(line.amount, statementQuery.data.currency)}</p>
                </div>
              ))}</div> : <div className="pt-5"><EmptyState title="No posted entries" detail="No statement lines are available for this wallet yet." /></div>}
            </div>}
        </div>}
    </div>
  );
}


export function CustomerPaymentsPage() {
  const queryClient = useQueryClient();
  const walletsQuery = useQuery({ queryKey: ["fincore", "customer-wallets"], queryFn: getCustomerWallets, retry: false });
  const [walletId, setWalletId] = useState("");
  const [amount, setAmount] = useState("");
  const [refundDrafts, setRefundDrafts] = useState<Record<string, { amount: string; reason: string }>>({});
  const refundKeysRef = useRef<Record<string, string>>({});
  const [disputeDrafts, setDisputeDrafts] = useState<Record<string, string>>({});
  const [intentKey, setIntentKey] = useState<string | null>(null);
  const [topUpSubmitting, setTopUpSubmitting] = useState(false);
  const intentsQuery = useQuery({
    queryKey: ["fincore", "payment-intents", walletId || (walletsQuery.data?.[0]?.walletId ?? "")],
    queryFn: () => getCustomerPaymentIntents(walletId || (walletsQuery.data?.[0]?.walletId ?? "")),
    refetchInterval: 10000,
    enabled: Boolean(walletId || walletsQuery.data?.[0]?.walletId),
    retry: false,
  });
  const refundsQuery = useQuery({ queryKey: ["fincore", "customer-refunds"], queryFn: getCustomerRefunds, retry: false });
  const disputesQuery = useQuery({ queryKey: ["fincore", "customer-disputes"], queryFn: getCustomerDisputes, retry: false });
  const notificationsQuery = useQuery({ queryKey: ["fincore", "customer-notifications"], queryFn: getCustomerNotifications, retry: false, refetchInterval: 10000 });

  const topUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const selectedWallet = walletId || (walletsQuery.data?.[0]?.walletId ?? "");
    if (!selectedWallet || !/^\d{1,16}(?:\.\d{1,4})?$/.test(amount.trim()) || !/[1-9]/.test(amount.trim())) return;
    const key = intentKey || window.crypto.randomUUID();
    setIntentKey(key);
    setTopUpSubmitting(true);
    try {
      await createCustomerPaymentIntent(selectedWallet, amount.trim(), key);
      setAmount("");
      setIntentKey(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fincore", "payment-intents"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallets"] }),
      ]);
    } catch (error) {
      // Keep the same key while the user retries an uncertain request.
      throw error;
    } finally {
      setTopUpSubmitting(false);
    }
  };

  const refund = async (payment: CustomerPaymentIntent) => {
    const draft = refundDrafts[payment.reference];
    if (!draft?.amount || !draft.reason.trim()) return;
    const idempotencyKey = refundKeysRef.current[payment.reference] || (refundKeysRef.current[payment.reference] = window.crypto.randomUUID());
    try {
      await requestCustomerRefund(payment.reference, draft.amount, draft.reason, idempotencyKey);
      delete refundKeysRef.current[payment.reference];
      setRefundDrafts((current) => ({ ...current, [payment.reference]: { amount: "", reason: "" } }));
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-refunds"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "customer-wallets"] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "wallet-balance", payment.walletId] }),
        queryClient.invalidateQueries({ queryKey: ["fincore", "payment-intents"] }),
      ]);
    } catch (error) {
      throw error;
    }
  };

  const dispute = async (payment: CustomerPaymentIntent) => {
    const reason = disputeDrafts[payment.reference]?.trim();
    if (!reason) return;
    try {
      await createCustomerDispute(payment.reference, reason);
      setDisputeDrafts((current) => ({ ...current, [payment.reference]: "" }));
      await queryClient.invalidateQueries({ queryKey: ["fincore", "customer-disputes"] });
    } catch (error) {
      throw error;
    }
  };

  const currentWallet = walletId || (walletsQuery.data?.[0]?.walletId ?? "");
  const notifications = notificationsQuery.data ?? [];
  return (
    <div className="animate-in">
      <PageHeading title="Payments" eyebrow="Sandbox wallet funding" description="Create simulator payment intents, request eligible wallet refunds, and follow operational notifications. No real card, UPI or bank payment is initiated." />
      <div className="grid gap-6 xl:grid-cols-[0.9fr_1.1fr]">
        <section className="rounded-3xl border border-[#dfe1da] bg-white p-5 shadow-card">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eff8df] text-ink"><CreditCard size={18} /></span>
            <div><p className="text-sm font-semibold text-ink">Create sandbox top-up</p><p className="mt-1 text-[10px] text-[#839096]">A signed simulator callback posts the credit later.</p></div>
          </div>
          {walletsQuery.isPending ? <div className="mt-5"><LoadingState /></div> :
            walletsQuery.isError ? <div className="mt-5"><ApiError message={walletsQuery.error.message} retry={() => { void walletsQuery.refetch(); }} /></div> :
            walletsQuery.data.length === 0 ? <div className="mt-5"><EmptyState title="No wallet assigned" detail="An operations administrator must provision a wallet first." /></div> :
            <form onSubmit={(event) => { void topUp(event).catch((error) => toastApiError(error)); }} className="mt-5 space-y-4">
              <label className="block text-xs font-semibold text-ink">Wallet
                <select value={currentWallet} onChange={(event) => setWalletId(event.target.value)} className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 text-sm font-normal">
                  {walletsQuery.data.map((wallet) => <option key={wallet.walletId} value={wallet.walletId}>{wallet.walletId} · {formatCustomerMoney(wallet.available)} available</option>)}
                </select>
              </label>
              <label className="block text-xs font-semibold text-ink">Amount (INR)
                <input inputMode="decimal" required value={amount} onChange={(event) => { setAmount(event.target.value); setIntentKey(null); }} placeholder="25.00" className="mt-2 w-full rounded-xl border border-[#d7dad3] bg-white p-3 font-mono-ui text-sm" />
              </label>
              <Button type="submit" variant="lime" disabled={!amount.trim() || intentsQuery.isFetching || topUpSubmitting}><Plus size={14} /> {topUpSubmitting ? "Creating intent..." : "Create sandbox intent"}</Button>
            </form>}
          <div className="mt-5 rounded-xl border border-[#eadcae] bg-[#fffaf0] p-3 text-[11px] leading-5 text-[#7b6b41]">
            An intent starts as <strong>CREATED</strong>. It becomes <strong>SUCCEEDED</strong> only after an administrator or test harness submits a valid HMAC-signed sandbox event. Do not treat an intent as money received.
          </div>
        </section>
        <section className="rounded-3xl border border-[#dfe1da] bg-white p-5 shadow-card">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eef2f5] text-ink"><Bell size={18} /></span>
            <div><p className="text-sm font-semibold text-ink">Notifications</p><p className="mt-1 text-[10px] text-[#839096]">Delivered by the transactional outbox worker.</p></div>
          </div>
          {notificationsQuery.isPending ? <div className="mt-4"><LoadingState /></div> :
            notificationsQuery.isError ? <div className="mt-4"><ApiError message={notificationsQuery.error.message} retry={() => { void notificationsQuery.refetch(); }} /></div> :
            notifications.length === 0 ? <div className="mt-4"><EmptyState title="No notifications yet" detail="A wallet top-up, transfer, refund or dispute event will appear here after outbox delivery." /></div> :
            <div className="mt-4 space-y-2">
              {notifications.slice(0, 6).map((item) => (
                <div key={item.id} className="rounded-xl border border-[#eef0ea] p-3">
                  <div className="flex items-start justify-between gap-2"><p className="text-xs font-semibold text-ink">{item.title}</p><span className="text-[9px] text-[#9aa4a9]">{formatCustomerDate(item.createdAt)}</span></div>
                  <p className="mt-1 text-[11px] leading-5 text-[#71808c]">{item.body}</p>
                  {!item.readAt && <button className="mt-2 text-[10px] font-semibold text-ink underline" onClick={() => { void markCustomerNotificationRead(item.id).then(() => queryClient.invalidateQueries({ queryKey: ["fincore", "customer-notifications"] })).catch(toastApiError); }}>Mark read</button>}
                </div>
              ))}
            </div>}
        </section>
      </div>

      <section className="mt-8">
        <PageHeading title="Payment intents" eyebrow="Wallet funding history" description={"Sandbox payment intents for " + (currentWallet || "your selected wallet") + "."} />
        {intentsQuery.isPending ? <LoadingState /> :
          intentsQuery.isError ? <ApiError message={intentsQuery.error.message} retry={() => { void intentsQuery.refetch(); }} /> :
          (intentsQuery.data ?? []).length === 0 ? <EmptyState title="No payment intents" detail="Create a sandbox top-up to begin the payment lifecycle." /> :
          <div className="space-y-3">
            {(intentsQuery.data ?? []).map((payment) => (
              <article key={payment.reference} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><p className="font-mono-ui text-xs font-semibold text-ink">{payment.reference}</p><p className="mt-1 text-[10px] text-[#89949b]">{formatCustomerDate(payment.createdAt)} · {payment.walletId}</p></div>
                  <div className="text-right"><p className="font-mono-ui text-sm font-bold text-ink">{formatCustomerMoney(payment.amount, payment.currency)}</p><StatusBadge status={payment.status === "SUCCEEDED" ? "COMPLETED" : payment.status === "FAILED" ? "REVERSED" : "PENDING"} label={payment.status} /></div>
                </div>
                <p className="mt-2 font-mono-ui break-all text-[9px] text-[#89949b]">Provider {payment.provider} · {payment.providerPaymentId}</p>
                {payment.status === "CREATED" && <p className="mt-2 rounded-lg bg-[#f7f8f4] p-2 text-[10px] leading-5 text-[#71808c]">Waiting for a signed sandbox provider callback. Checkout handle: {payment.checkoutReference}</p>}
                {payment.status === "SUCCEEDED" && (
                  <div className="mt-4 grid gap-4 border-t border-[#eef0ea] pt-4 lg:grid-cols-2">
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-ink">Request partial refund</p>
                      <input aria-label={"Refund amount for " + payment.reference} value={refundDrafts[payment.reference]?.amount ?? ""} onChange={(event) => { delete refundKeysRef.current[payment.reference]; setRefundDrafts((current) => ({ ...current, [payment.reference]: { amount: event.target.value, reason: current[payment.reference]?.reason ?? "" } })); }} placeholder="Amount (INR)" className="w-full rounded-lg border border-[#d7dad3] p-2 text-xs" />
                      <input aria-label={"Refund reason for " + payment.reference} value={refundDrafts[payment.reference]?.reason ?? ""} onChange={(event) => { delete refundKeysRef.current[payment.reference]; setRefundDrafts((current) => ({ ...current, [payment.reference]: { amount: current[payment.reference]?.amount ?? "", reason: event.target.value } })); }} placeholder="Reason" className="w-full rounded-lg border border-[#d7dad3] p-2 text-xs" />
                      <Button variant="secondary" size="sm" onClick={() => { void refund(payment).catch(toastApiError); }}>Request refund</Button>
                    </div>
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-ink">Open dispute</p>
                      <textarea aria-label={"Dispute reason for " + payment.reference} value={disputeDrafts[payment.reference] ?? ""} onChange={(event) => setDisputeDrafts((current) => ({ ...current, [payment.reference]: event.target.value }))} maxLength={500} rows={2} placeholder="Explain what seems wrong" className="w-full rounded-lg border border-[#d7dad3] p-2 text-xs" />
                      <Button variant="secondary" size="sm" onClick={() => { void dispute(payment).catch(toastApiError); }}><ShieldAlert size={14} /> Submit dispute</Button>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>}
      </section>

      <section className="mt-8 grid gap-6 xl:grid-cols-2">
        <div><PageHeading title="Refund history" eyebrow="Refund requests" description="Successful refunds are new compensating ledger postings." />
          {refundsQuery.isError ? <ApiError message={refundsQuery.error.message} retry={() => { void refundsQuery.refetch(); }} /> : (refundsQuery.data ?? []).length === 0 ? <EmptyState title="No refunds yet" detail="Refund results are recorded here." /> : <div className="rounded-2xl border border-[#dfe1da] bg-white p-3 shadow-soft">{(refundsQuery.data ?? []).map((refund) => <div key={refund.reference} className="flex items-center justify-between gap-3 border-b border-[#eef0ea] p-3 last:border-0"><div><p className="font-mono-ui text-[10px] font-semibold text-ink">{refund.reference}</p><p className="mt-1 text-[10px] text-[#89949b]">{refund.reason}</p></div><div className="text-right"><p className="font-mono-ui text-xs font-semibold text-ink">{formatCustomerMoney(refund.amount)}</p><StatusBadge status={refund.status === "SUCCEEDED" ? "COMPLETED" : "REVERSED"} label={refund.status} /></div></div>)}</div>}
        </div>
        <div><PageHeading title="Dispute history" eyebrow="Customer cases" description="Follow each case from open to administrator decision." />
          {disputesQuery.isError ? <ApiError message={disputesQuery.error.message} retry={() => { void disputesQuery.refetch(); }} /> : (disputesQuery.data ?? []).length === 0 ? <EmptyState title="No disputes yet" detail="Dispute submissions appear here with their status." /> : <div className="rounded-2xl border border-[#dfe1da] bg-white p-3 shadow-soft">{(disputesQuery.data ?? []).map((disputeItem) => <div key={disputeItem.reference} className="border-b border-[#eef0ea] p-3 last:border-0"><div className="flex items-center justify-between gap-3"><p className="font-mono-ui text-[10px] font-semibold text-ink">{disputeItem.reference}</p><StatusBadge status={disputeItem.status === "RESOLVED" ? "COMPLETED" : disputeItem.status === "REJECTED" ? "REVERSED" : "PENDING"} label={disputeItem.status} /></div><p className="mt-1 text-[10px] text-[#71808c]">{disputeItem.paymentReference} · {disputeItem.reason}</p></div>)}</div>}
        </div>
      </section>
    </div>
  );
}

export function CustomerDisputesPage() {
  const query = useQuery({ queryKey: ["fincore", "customer-disputes"], queryFn: getCustomerDisputes, retry: false });
  return (
    <div className="animate-in">
      <PageHeading title="Disputes" eyebrow="Customer support" description="Your cases are stored by FinCore and updated by the operations review workflow." />
      {query.isPending ? <LoadingState /> : query.isError ? <ApiError message={query.error.message} retry={() => { void query.refetch(); }} /> :
        query.data.length === 0 ? <EmptyState title="No disputes" detail="You can raise a dispute from a successful sandbox payment on the Payments page." /> :
        <div className="space-y-3">{query.data.map((item) => (
          <article key={item.reference} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft">
            <div className="flex items-center justify-between gap-3"><p className="font-mono-ui text-xs font-semibold text-ink">{item.reference}</p><StatusBadge status={item.status === "RESOLVED" ? "COMPLETED" : item.status === "REJECTED" ? "REVERSED" : "PENDING"} label={item.status} /></div>
            <p className="mt-2 text-xs text-[#71808c]">Payment {item.paymentReference}</p>
            <p className="mt-2 text-sm text-ink">{item.reason}</p>
            <p className="mt-3 text-[10px] text-[#89949b]">Opened {formatCustomerDate(item.openedAt)} · Updated {formatCustomerDate(item.updatedAt)}</p>
          </article>
        ))}</div>}
    </div>
  );
}

export function CustomerSecurityPage() {
  const queryClient = useQueryClient();
  const sessionsQuery = useQuery({
    queryKey: ["fincore", "customer-auth-sessions"],
    queryFn: getCustomerAuthSessions,
    retry: false,
    staleTime: 15_000,
  });
  const [confirmOthers, setConfirmOthers] = useState(false);
  const [confirmSessionId, setConfirmSessionId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const revokeOne = useMutation({
    mutationFn: revokeCustomerAuthSession,
    onSuccess: (result) => {
      setConfirmSessionId(null);
      setNotice(result.revoked
        ? "The selected session has been revoked."
        : "That session was already expired, revoked, or unavailable.");
      void queryClient.invalidateQueries({ queryKey: ["fincore", "customer-auth-sessions"] });
    },
  });

  const revokeOthers = useMutation({
    mutationFn: revokeOtherCustomerAuthSessions,
    onSuccess: (result) => {
      setConfirmOthers(false);
      setNotice(`${result.revokedCount} other session${result.revokedCount === 1 ? "" : "s"} revoked. This browser remains signed in.`);
      void queryClient.invalidateQueries({ queryKey: ["fincore", "customer-auth-sessions"] });
    },
  });

  return (
    <div className="animate-in">
      <PageHeading
        title="Security & sessions"
        eyebrow="Account protection"
        description="Review the active sign-ins attached to your authenticated FinCore account. Session controls are backed by the canonical MySQL session registry."
        action={sessionsQuery.data?.some((session) => !session.isCurrent) ? (
          <button
            type="button"
            onClick={() => { setNotice(null); setConfirmOthers(true); }}
            disabled={revokeOthers.isPending}
            className="rounded-xl border border-[#efc5bf] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#b34b41] hover:bg-[#fff6f4] disabled:opacity-50"
          >
            Log out other devices
          </button>
        ) : undefined}
      />

      {sessionsQuery.isPending ? <LoadingState /> :
        sessionsQuery.isError ? <ApiError message={sessionsQuery.error.message} retry={() => { void sessionsQuery.refetch(); }} /> :
        <div className="space-y-5">
          {notice && <div className="rounded-xl border border-[#bce7cd] bg-white px-4 py-3 text-xs font-medium text-[#287a55]">{notice}</div>}
          {(revokeOne.isError || revokeOthers.isError) && (
            <div className="rounded-xl border border-[#f0c9c4] bg-white px-4 py-3 text-xs text-[#a8443b]">
              {(revokeOne.error ?? revokeOthers.error)?.message ?? "The session action could not be completed."}
            </div>
          )}

          {confirmOthers && (
            <div className="rounded-2xl border border-[#efc5bf] bg-[#fffaf9] p-4">
              <p className="text-sm font-semibold text-ink">End every other active session?</p>
              <p className="mt-1 text-xs leading-5 text-[#71808c]">Other browsers and devices will be signed out on their next API request. This current session will remain active.</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" onClick={() => setConfirmOthers(false)} className="rounded-lg border border-[#d7dad3] bg-white px-3 py-2 text-xs font-semibold text-ink">Cancel</button>
                <button
                  type="button"
                  onClick={() => revokeOthers.mutate()}
                  disabled={revokeOthers.isPending}
                  className="rounded-lg bg-[#b34b41] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {revokeOthers.isPending ? "Revoking…" : "Confirm sign out"}
                </button>
              </div>
            </div>
          )}

          <section className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#eef0ea] p-5">
              <div>
                <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Active sessions</p>
                <h2 className="mt-1 text-lg font-semibold text-ink">Where you are signed in</h2>
                <p className="mt-1 text-xs leading-5 text-[#71808c]">Only your own unexpired sessions are listed. FinCore does not currently collect device fingerprints, IP addresses, or location for this screen.</p>
              </div>
              <span className="rounded-lg bg-[#eef4e8] px-2.5 py-1.5 font-mono-ui text-[10px] font-bold text-[#4d6a3c]">{sessionsQuery.data.length} ACTIVE</span>
            </div>

            {sessionsQuery.data.length === 0 ? (
              <div className="p-5"><EmptyState title="No active sessions found" detail="This request should normally appear as the current session. Refresh after signing in again." /></div>
            ) : (
              <div className="divide-y divide-[#eef0ea]">
                {sessionsQuery.data.map((session: CustomerAuthSession) => (
                  <SessionRow
                    key={session.sessionId}
                    session={session}
                    confirming={confirmSessionId === session.sessionId}
                    pending={revokeOne.isPending && revokeOne.variables === session.sessionId}
                    onRequestRevoke={() => { setNotice(null); setConfirmSessionId(session.sessionId); }}
                    onCancelRevoke={() => setConfirmSessionId(null)}
                    onConfirmRevoke={() => revokeOne.mutate(session.sessionId)}
                  />
                ))}
              </div>
            )}
          </section>

          <div className="rounded-2xl border border-[#dfe1da] bg-[#f4f6f0] p-4">
            <div className="flex items-start gap-3">
              <ShieldCheck size={17} className="mt-0.5 shrink-0 text-[#4d6a3c]" />
              <div>
                <p className="text-sm font-semibold text-ink">How session revocation works</p>
                <p className="mt-1 text-xs leading-5 text-[#71808c]">Revoked sessions are rejected by the API on their next request. Signing out another device does not disclose its token or alter wallet data. Use the main Sign out action to end this session.</p>
              </div>
            </div>
          </div>
        </div>}
    </div>
  );
}

function SessionRow({
  session,
  confirming,
  pending,
  onRequestRevoke,
  onCancelRevoke,
  onConfirmRevoke,
}: {
  session: CustomerAuthSession;
  confirming: boolean;
  pending: boolean;
  onRequestRevoke: () => void;
  onCancelRevoke: () => void;
  onConfirmRevoke: () => void;
}) {
  return (
    <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
      <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${session.isCurrent ? "bg-[#e7f8ee] text-[#2a9c71]" : "bg-[#eef2f5] text-[#607586]"}`}>
        <MonitorSmartphone size={18} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-semibold text-ink">{session.isCurrent ? "This browser" : "Other browser session"}</p>
          {session.isCurrent && <span className="rounded-md bg-[#e7f8ee] px-2 py-0.5 font-mono-ui text-[9px] font-bold uppercase tracking-[0.08em] text-[#287a55]">Current</span>}
        </div>
        <p className="mt-1 text-xs text-[#71808c]">Signed in {formatCustomerDate(session.issuedAt)}</p>
        <p className="mt-0.5 text-[10px] text-[#89949b]">Expires {formatCustomerDate(session.expiresAt)}</p>
        <p className="mt-1 font-mono-ui text-[9px] text-[#a0a9ad]">{session.sessionId}</p>
      </div>
      {session.isCurrent ? (
        <span className="text-xs font-semibold text-[#287a55]">Keep this session</span>
      ) : confirming ? (
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={onCancelRevoke} className="rounded-lg border border-[#d7dad3] px-3 py-2 text-xs font-semibold text-ink">Cancel</button>
          <button type="button" onClick={onConfirmRevoke} disabled={pending} className="rounded-lg bg-[#b34b41] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">{pending ? "Revoking…" : "Confirm revoke"}</button>
        </div>
      ) : (
        <button type="button" onClick={onRequestRevoke} className="rounded-lg border border-[#efc5bf] px-3 py-2 text-xs font-semibold text-[#b34b41] hover:bg-[#fff6f4]">Revoke session</button>
      )}
    </div>
  );
}

function toastApiError(error: unknown) {
  // The API's error message is already a safe, customer-facing domain message.
  const message = error instanceof Error ? error.message : "The request could not be completed";
  if (typeof window !== "undefined") window.alert(message);
}
