import {
  Activity,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Ban,
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  CircleDollarSign,
  ClipboardCheck,
  Clock3,
  Copy,
  CreditCard,
  Eye,
  FileCheck2,
  FileText,
  Filter,
  Gauge,
  History,
  Landmark,
  LayoutDashboard,
  LockKeyhole,
  Menu,
  MoreHorizontal,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  WalletCards,
  X,
  Zap,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import WalletOwnershipRecovery from "@/pages/WalletOwnershipRecovery";
import AccessControlManagement from "@/pages/AccessControlManagement";
import RoleWorkspace from "@/pages/RoleWorkspace";

type TransferStatus = "completed" | "processing" | "pending" | "cancelled" | "reversed" | "reversal_pending";
type Section = "overview" | "transfers" | "ledger" | "controls" | "risk" | "operations" | "ownership" | "access";

type Wallet = {
  id: string;
  name: string;
  initials: string;
  walletId: string;
  balance: number;
  held: number;
  color: string;
};

type Transfer = {
  id: string;
  reference: string;
  source: string;
  sourceName: string;
  destination: string;
  destinationName: string;
  amount: number;
  status: TransferStatus;
  createdAt: string;
  rail: string;
  reason: string;
  idempotencyKey: string;
  ledgerTransactionId: string;
};

const initialWallets: Wallet[] = [
  { id: "wlt_anna", name: "Anna Mehta", initials: "AM", walletId: "wlt_anna", balance: 184250, held: 0, color: "#c6f36b" },
  { id: "wlt_rohan", name: "Rohan Shah", initials: "RS", walletId: "wlt_rohan", balance: 92400, held: 0, color: "#9fb9ff" },
  { id: "wlt_nisha", name: "Nisha Kapoor", initials: "NK", walletId: "wlt_nisha", balance: 68180, held: 0, color: "#ffc98b" },
  { id: "wlt_ishaan", name: "Ishaan Verma", initials: "IV", walletId: "wlt_ishaan", balance: 42750, held: 0, color: "#e7a8ff" },
];

const formatINR = (value: number) =>
  new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(value);

const statusMeta: Record<TransferStatus, { label: string; className: string }> = {
  completed: { label: "Completed", className: "status-completed" },
  processing: { label: "Processing", className: "status-processing" },
  pending: { label: "Pending", className: "status-pending" },
  cancelled: { label: "Cancelled", className: "status-cancelled" },
  reversed: { label: "Reversed", className: "status-reversed" },
  reversal_pending: { label: "Reversal pending", className: "status-reversal" },
};

function StatusBadge({ status }: { status: TransferStatus }) {
  const meta = statusMeta[status];
  return <span className={`status-badge ${meta.className}`}><span className="status-dot" />{meta.label}</span>;
}

function Money({ value, signed = false }: { value: number; signed?: boolean }) {
  return <span className="money">{signed && value > 0 ? "+" : ""}{formatINR(value)}</span>;
}

function OperationsConsole() {
  const [activeSection, setActiveSection] = useState<Section>("overview");
  const [wallets, setWallets] = useState(initialWallets);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [isTransferOpen, setTransferOpen] = useState(false);
  const [isHoldOpen, setHoldOpen] = useState(false);
  const [holdForm, setHoldForm] = useState({ walletId: "wlt_anna", amount: "", reason: "Operations reserve" });
  const [holdError, setHoldError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedTransfer, setSelectedTransfer] = useState<Transfer | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [riskReviewNotes, setRiskReviewNotes] = useState<Record<string, string>>({});
  const [disputeReviewNotes, setDisputeReviewNotes] = useState<Record<string, string>>({});
  const [deadLetterNotes, setDeadLetterNotes] = useState<Record<string, string>>({});
  const [reconciliationDraft, setReconciliationDraft] = useState('[\n  { "externalReference": "sbx_payment_reference", "recordType": "PAYMENT", "amount": "25.00", "currency": "INR", "status": "SETTLED" }\n]');
  const [selectedReconciliationRun, setSelectedReconciliationRun] = useState("");
  const [form, setForm] = useState({ source: "wlt_anna", destination: "wlt_rohan", amount: "", reason: "Operations transfer" });
  const [formError, setFormError] = useState("");
  const utils = trpc.useUtils();
  const currentUserQuery = trpc.auth.me.useQuery(undefined, { staleTime: 30000 });
  const annaBalanceQuery = trpc.ledger.balance.useQuery({ walletId: "wlt_anna" }, { refetchInterval: 15000 });
  const rohanBalanceQuery = trpc.ledger.balance.useQuery({ walletId: "wlt_rohan" }, { refetchInterval: 15000 });
  const nishaBalanceQuery = trpc.ledger.balance.useQuery({ walletId: "wlt_nisha" }, { refetchInterval: 15000 });
  const ishaanBalanceQuery = trpc.ledger.balance.useQuery({ walletId: "wlt_ishaan" }, { refetchInterval: 15000 });
  const transfersQuery = trpc.ledger.transfers.useQuery(undefined, { refetchInterval: 10000 });
  const annaStatementQuery = trpc.ledger.statement.useQuery({ walletId: "wlt_anna" }, { refetchInterval: 30000 });
  const rohanStatementQuery = trpc.ledger.statement.useQuery({ walletId: "wlt_rohan" }, { refetchInterval: 30000 });
  const nishaStatementQuery = trpc.ledger.statement.useQuery({ walletId: "wlt_nisha" }, { refetchInterval: 30000 });
  const ishaanStatementQuery = trpc.ledger.statement.useQuery({ walletId: "wlt_ishaan" }, { refetchInterval: 30000 });
  const integrityQuery = trpc.ledger.integrity.useQuery(undefined, { refetchInterval: 15000 });
  const riskAssessmentsQuery = trpc.risk.assessments.useQuery(undefined, { refetchInterval: 30000 });
  const operationsSnapshotQuery = trpc.operations.snapshot.useQuery(undefined, { refetchInterval: 15000 });
  const readinessQuery = trpc.operations.readiness.useQuery(undefined, { refetchInterval: 15000 });
  const paymentIntentsQuery = trpc.operations.paymentIntents.useQuery(undefined, { refetchInterval: 10000 });
  const refundsQuery = trpc.operations.refunds.useQuery(undefined, { refetchInterval: 15000 });
  const disputesQuery = trpc.operations.disputes.useQuery(undefined, { refetchInterval: 15000 });
  const reconciliationRunsQuery = trpc.operations.reconciliationRuns.useQuery(undefined, { refetchInterval: 15000 });
  const reconciliationDetailQuery = trpc.operations.reconciliationRun.useQuery(
    { id: selectedReconciliationRun },
    { enabled: Boolean(selectedReconciliationRun) },
  );
  const outboxDeliveriesQuery = trpc.operations.outboxDeliveries.useQuery(undefined, { refetchInterval: 10000 });
  const operationsAuditQuery = trpc.operations.auditEvents.useQuery(undefined, { refetchInterval: 15000 });
  const holdsQuery = trpc.ledger.holds.useQuery(undefined, { refetchInterval: 15000 });
  const createTransferMutation = trpc.ledger.transfer.useMutation();
  const cancelTransferMutation = trpc.ledger.cancel.useMutation();
  const reverseTransferMutation = trpc.ledger.reverse.useMutation();
  const createHoldMutation = trpc.ledger.hold.useMutation();
  const releaseHoldMutation = trpc.ledger.releaseHold.useMutation();
  const reviewDisputeMutation = trpc.operations.reviewDispute.useMutation({
    onSuccess: async (dispute) => {
      setDisputeReviewNotes((current) => ({ ...current, [dispute.id]: "" }));
      toast.success("Dispute updated: " + dispute.status);
      await Promise.all([utils.operations.disputes.invalidate(), utils.operations.auditEvents.invalidate()]);
    },
    onError: (error) => toast.error(error.message),
  });
  const simulateSandboxEventMutation = trpc.operations.simulateSandboxPaymentEvent.useMutation({
    onSuccess: async (result) => {
      toast.success("Sandbox event processed: " + result.processingStatus);
      await Promise.all([
        utils.operations.paymentIntents.invalidate(),
        utils.operations.snapshot.invalidate(),
        utils.operations.auditEvents.invalidate(),
        utils.operations.outboxDeliveries.invalidate(),
      ]);
    },
    onError: (error) => toast.error(error.message),
  });
  const reconcileSandboxMutation = trpc.operations.reconcileSandbox.useMutation({
    onSuccess: async (result) => {
      setSelectedReconciliationRun(result.id);
      toast.success("Reconciliation completed: " + result.exceptionItems + " exceptions");
      await Promise.all([utils.operations.reconciliationRuns.invalidate(), utils.operations.auditEvents.invalidate()]);
    },
    onError: (error) => toast.error(error.message),
  });
  const retryDeadLetterMutation = trpc.operations.retryDeadLetter.useMutation({
    onSuccess: async (result) => {
      setDeadLetterNotes((current) => ({ ...current, [result.id]: "" }));
      toast.success("Delivery returned to the pending queue");
      await Promise.all([utils.operations.outboxDeliveries.invalidate(), utils.operations.auditEvents.invalidate()]);
    },
    onError: (error) => toast.error(error.message),
  });
  const assessRiskMutation = trpc.risk.assessTransfer.useMutation({
    onSuccess: async (assessment) => {
      toast.success(assessment.assessmentStatus === "SUCCEEDED"
        ? `Risk assessment saved: ${assessment.decision}`
        : `Assessment failed and was recorded: ${assessment.errorCode ?? "service unavailable"}`);
      await utils.risk.assessments.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const reviewRiskMutation = trpc.risk.review.useMutation({
    onSuccess: async (assessment) => {
      setRiskReviewNotes((current) => ({ ...current, [assessment.id]: "" }));
      toast.success(`Risk assessment marked ${assessment.reviewStatus.toLowerCase()}`);
      await utils.risk.assessments.invalidate();
    },
    onError: (error) => toast.error(error.message),
  });
  const idempotencyKeyRef = useRef(`idem_${crypto.randomUUID()}`);

  useEffect(() => {
    const snapshots = [annaBalanceQuery.data, rohanBalanceQuery.data, nishaBalanceQuery.data, ishaanBalanceQuery.data];
    if (!snapshots.some(Boolean)) return;
    setWallets((current) => current.map((wallet) => {
      const snapshot = snapshots.find((item) => item?.walletId === wallet.id);
      if (!snapshot) return wallet;
      return { ...wallet, balance: Number(snapshot.ledger), held: Number(snapshot.held) };
    }));
  }, [annaBalanceQuery.data, rohanBalanceQuery.data, nishaBalanceQuery.data, ishaanBalanceQuery.data]);

  useEffect(() => {
    if (!transfersQuery.data) return;
    const labels = new Map(initialWallets.map((wallet) => [wallet.id, wallet.name]));
    const statusMap: Record<string, TransferStatus> = {
      PENDING: "pending", PROCESSING: "processing", COMPLETED: "completed",
      CANCELLED: "cancelled", REVERSED: "reversed", REVERSAL_PENDING: "reversal_pending",
    };
    setTransfers(transfersQuery.data.map((item) => ({
      id: item.id,
      reference: item.reference,
      source: item.sourceWalletId,
      sourceName: labels.get(item.sourceWalletId) ?? item.sourceWalletId,
      destination: item.destinationWalletId,
      destinationName: labels.get(item.destinationWalletId) ?? item.destinationWalletId,
      amount: Number(item.amount),
      status: statusMap[item.status] ?? "pending",
      createdAt: item.createdAt,
      rail: "Internal",
      reason: item.reason,
      idempotencyKey: item.idempotencyKey,
      ledgerTransactionId: item.ledgerTransactionId,
    })));
  }, [transfersQuery.data]);

  const totalLedger = useMemo(() => wallets.reduce((sum, wallet) => sum + wallet.balance, 0), [wallets]);
  const totalHeld = useMemo(() => wallets.reduce((sum, wallet) => sum + wallet.held, 0), [wallets]);
  const activeHolds = (holdsQuery.data ?? []).filter((hold) => hold.status === "ACTIVE");
  const currentUserName = currentUserQuery.data?.name?.trim() || currentUserQuery.data?.email?.split("@")[0] || "Not signed in";
  const currentUserRole = currentUserQuery.data?.roles?.map(role => role.replaceAll("_", " ")).join(" · ") || (currentUserQuery.data ? "No active access role" : "Authentication required");
  const isPlatformAdmin = currentUserQuery.data?.roles?.includes("platform_admin") === true;
  const currentUserInitials = currentUserName.split(/[\\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "NA";
  const riskAssessments = riskAssessmentsQuery.data ?? [];
  const riskCounts = useMemo(() => ({
    decline: riskAssessments.filter((item) => item.decision === "DECLINE").length,
    review: riskAssessments.filter((item) => item.decision === "REVIEW").length,
    approve: riskAssessments.filter((item) => item.decision === "APPROVE").length,
    pending: riskAssessments.filter((item) => item.reviewStatus === "PENDING_REVIEW").length,
    failed: riskAssessments.filter((item) => item.assessmentStatus === "FAILED").length,
  }), [riskAssessments]);

  const available = totalLedger - totalHeld;
  const filteredTransfers = useMemo(() => {
    const normalized = query.toLowerCase().trim();
    if (!normalized) return transfers;
    return transfers.filter((transfer) => [transfer.reference, transfer.sourceName, transfer.destinationName, transfer.status].some((value) => value.toLowerCase().includes(normalized)));
  }, [query, transfers]);

  const sourceWallet = wallets.find((wallet) => wallet.id === form.source);
  const destinationWallet = wallets.find((wallet) => wallet.id === form.destination);
  const transferAmount = Number(form.amount) || 0;
  const allLedgerEvents = useMemo(() => {
    const sources = [
      { walletId: "wlt_anna", name: "Anna Mehta", lines: annaStatementQuery.data?.lines ?? [] },
      { walletId: "wlt_rohan", name: "Rohan Shah", lines: rohanStatementQuery.data?.lines ?? [] },
      { walletId: "wlt_nisha", name: "Nisha Kapoor", lines: nishaStatementQuery.data?.lines ?? [] },
      { walletId: "wlt_ishaan", name: "Ishaan Verma", lines: ishaanStatementQuery.data?.lines ?? [] },
    ];
    return sources.flatMap((source) => source.lines.map((line) => {
      const value = Number(line.amount);
      const isCredit = value >= 0;
      return {
        type: isCredit ? "CREDIT" : "DEBIT",
        label: isCredit ? "Wallet credit" : "Wallet debit",
        ref: line.reference,
        account: `${source.walletId} · ${source.name}`,
        amount: Math.abs(value),
        time: new Date(line.createdAt).toLocaleString(),
        createdAt: line.createdAt,
        tone: isCredit ? "positive" : "negative",
      };
    })).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  }, [annaStatementQuery.data, rohanStatementQuery.data, nishaStatementQuery.data, ishaanStatementQuery.data]);

  const ledgerEvents = allLedgerEvents.slice(0, 8);
  const postingDays = useMemo(() => {
    const now = new Date();
    const days = Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now);
      date.setDate(now.getDate() - (6 - index));
      const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
      return { key, label: date.toLocaleDateString(undefined, { day: "2-digit", month: "short" }), credits: 0, debits: 0 };
    });
    const lookup = new Map(days.map((day) => [day.key, day]));
    for (const event of allLedgerEvents) {
      const date = new Date(event.createdAt);
      const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
      const bucket = lookup.get(key);
      if (!bucket) continue;
      if (event.type === "CREDIT") bucket.credits += event.amount;
      else bucket.debits += event.amount;
    }
    return days;
  }, [allLedgerEvents]);
  const postingMax = Math.max(1, ...postingDays.map((day) => Math.max(day.credits, day.debits)));
  const postingVolume = postingDays.reduce((sum, day) => sum + day.credits + day.debits, 0);
  const transfersToday = transfers.filter((transfer) => new Date(transfer.createdAt).toDateString() === new Date().toDateString());
  const transfersTodayAmount = transfersToday.reduce((sum, transfer) => sum + transfer.amount, 0);


  const openTransfer = () => {
    setFormError("");
    setTransferOpen(true);
  };

  const submitTransfer = async () => {
    if (!transferAmount || transferAmount <= 0) {
      setFormError("Enter an amount greater than ₹0.");
      return;
    }
    if (form.source === form.destination) {
      setFormError("Source and destination wallets must be different.");
      return;
    }
    if (!sourceWallet || !destinationWallet) return;
    const sourceAvailable = sourceWallet.balance - sourceWallet.held;
    if (transferAmount > sourceAvailable) {
      setFormError(`Insufficient available balance. ${sourceWallet.name} has ${formatINR(sourceAvailable)} available.`);
      return;
    }

    try {
      const created = await createTransferMutation.mutateAsync({
        idempotencyKey: idempotencyKeyRef.current,
        sourceWalletId: form.source,
        destinationWalletId: form.destination,
        amount: form.amount,
        reason: form.reason,
      });
      idempotencyKeyRef.current = `idem_${crypto.randomUUID()}`;
      await Promise.all([
        utils.ledger.balance.invalidate(),
        utils.ledger.transfers.invalidate(),
        utils.ledger.integrity.invalidate(),
      ]);
      setTransferOpen(false);
      setForm({ source: sourceWallet.id, destination: destinationWallet.id, amount: "", reason: "Operations transfer" });
      toast.success("Transfer posted to ledger", { description: `${formatINR(Number(created.amount))} · ${created.reference}` });
    } catch (error) {
      setFormError(error instanceof Error ? error.message : "Transfer could not be posted.");
    }
  };

  const updateTransfer = async (id: string, status: TransferStatus) => {
    try {
      if (status === "cancelled") {
        await cancelTransferMutation.mutateAsync({ id });
      } else if (status === "reversed") {
        await reverseTransferMutation.mutateAsync({ id, reason: "Operator requested reversal" });
      }
      await Promise.all([
        utils.ledger.balance.invalidate(),
        utils.ledger.transfers.invalidate(),
        utils.ledger.integrity.invalidate(),
      ]);
      const next = transfers.find((transfer) => transfer.id === id);
      toast.success(status === "cancelled" ? "Transfer cancelled" : "Reversal recorded", { description: next?.reference ?? id });
      setSelectedTransfer(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Transfer state change failed.");
    }
  };

  const openHoldManager = () => {
    setHoldError("");
    setHoldOpen(true);
  };

  const submitHold = async () => {
    if (!holdForm.amount || Number(holdForm.amount) <= 0) {
      setHoldError("Enter a hold amount greater than ₹0.");
      return;
    }
    try {
      const hold = await createHoldMutation.mutateAsync({
        walletId: holdForm.walletId,
        amount: holdForm.amount,
        reason: holdForm.reason,
      });
      await Promise.all([
        utils.ledger.balance.invalidate(),
        utils.ledger.statement.invalidate(),
        utils.ledger.holds.invalidate(),
        utils.ledger.integrity.invalidate(),
      ]);
      setHoldForm((current) => ({ ...current, amount: "", reason: "Operations reserve" }));
      setHoldError("");
      toast.success("Wallet funds placed on hold", { description: `${formatINR(Number(hold.amount))} · ${hold.walletId}` });
    } catch (error) {
      setHoldError(error instanceof Error ? error.message : "The hold could not be created.");
    }
  };

  const releaseHold = async (id: string) => {
    try {
      await releaseHoldMutation.mutateAsync({ id });
      await Promise.all([
        utils.ledger.balance.invalidate(),
        utils.ledger.holds.invalidate(),
        utils.ledger.integrity.invalidate(),
      ]);
      toast.success("Wallet hold released");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "The hold could not be released.");
    }
  };

  const navItems: { id: Section; label: string; icon: typeof LayoutDashboard; count?: string }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "transfers", label: "Transfers", icon: Send, count: String(transfers.length).padStart(2, "0") },
    { id: "ledger", label: "Ledger", icon: Landmark },
    { id: "controls", label: "Controls", icon: SlidersHorizontal },
    { id: "risk", label: "Risk & analytics", icon: Gauge },
    { id: "operations", label: "Payment operations", icon: CreditCard },
    ...(isPlatformAdmin ? [
      { id: "ownership" as const, label: "Wallet recovery", icon: History },
      { id: "access" as const, label: "Access control", icon: ShieldCheck },
    ] : []),
  ];

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileNavOpen ? "sidebar-open" : ""}`}>
        <div className="brand-lockup">
          <div className="brand-mark"><span /><span /></div>
          <div><div className="brand-name">FinCore</div><div className="brand-subtitle">Ledger control center</div></div>
          <button className="icon-button mobile-close" onClick={() => setMobileNavOpen(false)} aria-label="Close navigation"><X size={18} /></button>
        </div>

        <div className="rail-label">Workspace</div>
        <nav className="side-nav">
          {navItems.map((item) => {
            const Icon = item.icon;
            return <button key={item.id} className={`nav-item ${activeSection === item.id ? "active" : ""}`} onClick={() => { setActiveSection(item.id); setMobileNavOpen(false); }}>
              <Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>{item.count && <span className="nav-count">{item.count}</span>}
            </button>;
          })}
        </nav>

        <div className="rail-label rail-label-spaced">System</div>
        <div className="system-links">
          <button className="nav-item" onClick={() => setActiveSection("controls")}><Activity size={17} /><span>Event stream</span><span className="live-dot" /></button>
          <button className="nav-item" onClick={() => setActiveSection("ledger")}><FileText size={17} /><span>Statements</span></button>
          <button className="nav-item" onClick={() => setActiveSection("controls")}><ShieldCheck size={17} /><span>Audit log</span></button>
        </div>

        <div className="sidebar-footer">
          <div className="integrity-mini"><span className="pulse-ring"><span /></span><div><strong>{integrityQuery.data?.balancedTransactions ? "Ledger healthy" : "Ledger status"}</strong><span>{integrityQuery.isLoading ? "Checking ledger…" : integrityQuery.isError ? "API check failed" : integrityQuery.data?.balancedTransactions ? "Balanced transactions verified" : "Review required"}</span></div></div>
          <div className="user-mini"><div className="avatar avatar-lime">{currentUserInitials}</div><div><strong>{currentUserName}</strong><span>{currentUserRole}</span></div><ChevronDown size={15} /></div>
        </div>
      </aside>

      <main className="main-canvas">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="breadcrumb"><span>FinCore</span><ArrowRight size={13} /><strong>{navItems.find((item) => item.id === activeSection)?.label}</strong></div>
          <div className="topbar-actions">
            <div className="environment-pill"><span className="env-dot" />Database-backed demo<ChevronDown size={14} /></div>
            <button className="icon-button" aria-label="Notifications"><Bell size={18} /><span className="notification-dot" /></button>
            <div className="topbar-divider" />
            <div className="avatar avatar-navy">{currentUserInitials}</div>
          </div>
        </header>

        <div className="page-content">
          {activeSection === "overview" && <>
            <section className="hero-row">
              <div>
                <div className="eyebrow"><span className="eyebrow-line" /> {new Date().toLocaleDateString(undefined, { weekday: "long", day: "2-digit", month: "long", year: "numeric" })}</div>
                <h1>Welcome, {currentUserName}<span className="headline-dot">.</span></h1>
                <p className="hero-copy">{integrityQuery.data?.balancedTransactions ? "Every posted transaction currently balances in the ledger." : "Ledger integrity is loading or requires operator review."} External payment rails are not connected.</p>
              </div>
              <div className="hero-actions"><button className="button button-secondary" onClick={() => { void Promise.all([utils.ledger.balance.invalidate(), utils.ledger.statement.invalidate(), utils.ledger.transfers.invalidate(), utils.ledger.integrity.invalidate()]); toast.success("Ledger data refresh requested"); }}><RefreshCw size={15} /> Refresh data</button><button className="button button-primary" onClick={openTransfer}><Send size={15} /> New transfer</button></div>
            </section>

            <section className="stat-grid">
              <article className="stat-card stat-card-primary"><div className="stat-head"><span>Total ledger balance</span><CircleDollarSign size={18} /></div><div className="stat-value">{formatINR(totalLedger)}</div><div className="stat-foot"><span className="trend-up">{wallets.length} wallets</span><span>INR demo ledger</span></div><div className="sparkline sparkline-lime">{postingDays.map((day) => <span key={day.key} title={`${day.label}: ${formatINR(day.credits + day.debits)}`} style={{ height: `${Math.max(4, ((day.credits + day.debits) / postingMax) * 100)}%` }} />)}</div></article>
              <article className="stat-card"><div className="stat-head"><span>Available to move</span><WalletCards size={18} /></div><div className="stat-value">{formatINR(available)}</div><div className="stat-foot"><span className="neutral-pill">{formatINR(totalHeld)} held</span><span>across {wallets.filter((wallet) => wallet.held > 0).length} wallets</span></div><div className="stat-progress"><span style={{ width: `${totalLedger > 0 ? Math.max(0, Math.min(100, Math.round((available / totalLedger) * 100))) : 0}%` }} /></div></article>
              <article className="stat-card"><div className="stat-head"><span>Transfers today</span><Send size={18} /></div><div className="stat-value">{formatINR(transfersTodayAmount)}</div><div className="stat-foot"><span className="trend-up">{transfersToday.filter((transfer) => transfer.status === "completed").length} completed</span><span>{transfersToday.length} total</span></div><div className="mini-bars">{postingDays.map((day) => <span key={day.key} title={`${day.label}: ${formatINR(day.credits + day.debits)}`} style={{ height: `${Math.max(4, ((day.credits + day.debits) / postingMax) * 100)}%` }} />)}</div></article>
              <article className="stat-card stat-card-alert"><div className="stat-head"><span>Integrity health</span><ShieldCheck size={18} /></div><div className="stat-value health-value"><span className="health-pulse" />{integrityQuery.isLoading ? "Checking" : integrityQuery.data?.balancedTransactions ? "100.00%" : "Review"}</div><div className="stat-foot"><span className="trend-healthy"><CheckCircle2 size={14} /> {integrityQuery.data?.balancedTransactions ? "All balanced" : "Checking"}</span><span>{integrityQuery.data?.balancedTransactions ? "0 posting errors" : "No verified result"}</span></div><div className="integrity-line"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div></article>
            </section>

            <section className="dashboard-split">
              <article className="panel trend-panel"><div className="panel-header"><div><div className="panel-kicker">Ledger activity</div><h2>Posting volume</h2></div><div className="period-select">Last 7 days</div></div><div className="chart-legend"><span><i className="legend-dot legend-lime" /> Credits</span><span><i className="legend-dot legend-blue" /> Debits</span><span className="chart-total">{formatINR(postingVolume)} total movement</span></div><div className="posting-bars">{postingDays.map((day) => <div className="posting-day" key={day.key}><div className="posting-day-bars"><span className="posting-credit" title={`Credits ${formatINR(day.credits)}`} style={{ height: `${Math.max(2, (day.credits / postingMax) * 100)}%` }} /><span className="posting-debit" title={`Debits ${formatINR(day.debits)}`} style={{ height: `${Math.max(2, (day.debits / postingMax) * 100)}%` }} /></div><span>{day.label}</span></div>)}</div></article>

              <article className="panel quick-panel"><div className="quick-panel-accent" /><div className="panel-header"><div><div className="panel-kicker">Move money</div><h2>Quick transfer</h2></div><Zap size={19} className="panel-icon-lime" /></div><p className="panel-copy">Create an internal transfer with an idempotent request key and ledger-safe posting.</p><div className="quick-summary"><div><span>Available pool</span><strong>{formatINR(available)}</strong></div><div><span>Settlement</span><strong className="text-lime"><span className="live-dot" /> Internal only</strong></div></div><button className="button button-primary button-wide" onClick={openTransfer}><Send size={15} /> Start a transfer <ArrowRight size={15} /></button><div className="quick-foot"><LockKeyhole size={13} /> Protected by atomic posting rules</div></article>
            </section>

            <section className="lower-grid"><article className="panel activity-panel"><div className="panel-header"><div><div className="panel-kicker">Latest movement</div><h2>Recent transfers</h2></div><button className="text-button" onClick={() => setActiveSection("transfers")}>View all <ArrowRight size={14} /></button></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Counterparties</th><th>Amount</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{transfers.slice(0, 5).map((transfer) => <tr key={transfer.id} onClick={() => setSelectedTransfer(transfer)}><td><span className="reference">{transfer.reference}</span><span className="subtext">{transfer.reason}</span></td><td><div className="counterparty"><span className="avatar avatar-sky">{transfer.sourceName.split(" ").map((name) => name[0]).join("")}</span><span>{transfer.sourceName}</span><ArrowRight size={13} /><span className="avatar avatar-cream">{transfer.destinationName.split(" ").map((name) => name[0]).join("")}</span><span>{transfer.destinationName}</span></div></td><td><strong>{formatINR(transfer.amount)}</strong><span className="subtext">INR</span></td><td><StatusBadge status={transfer.status} /></td><td><span className="subtext table-time">{transfer.createdAt}</span></td><td><button className="row-more" aria-label="View transfer" onClick={(event) => { event.stopPropagation(); setSelectedTransfer(transfer); }}><Eye size={16} /></button></td></tr>)}</tbody></table></div></article><aside className="panel rail-panel"><div className="panel-header"><div><div className="panel-kicker">Operations rail</div><h2>System activity</h2></div><span className="live-chip"><span className="live-dot" /> Live</span></div><div className="event-list"><div className="event-item"><span className="event-icon event-icon-green"><Check size={14} /></span><div><strong>Ledger integrity</strong><span>{integrityQuery.data?.balancedTransactions ? "All posted transactions balance" : "Waiting for ledger verification"}</span></div></div><div className="event-item"><span className="event-icon event-icon-blue"><LockKeyhole size={14} /></span><div><strong>Active holds</strong><span>{formatINR(totalHeld)} reserved across wallet accounts</span></div></div><div className="event-item"><span className="event-icon event-icon-amber"><Clock3 size={14} /></span><div><strong>Transfers loaded</strong><span>{transfers.length} persisted transfer records</span></div></div><div className="event-item"><span className="event-icon event-icon-purple"><FileCheck2 size={14} /></span><div><strong>Outbox backlog</strong><span>{integrityQuery.data?.outboxPending ?? "—"} unpublished events</span></div></div></div><button className="rail-link" onClick={() => setActiveSection("controls")}>Open controls <ArrowRight size={14} /></button></aside></section>
          </>}

          {activeSection === "transfers" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Transfer operations</div><h1>Transfers<span className="headline-dot">.</span></h1><p className="hero-copy">Every movement carries its own reference, reason, and idempotency key.</p></div><button className="button button-primary" onClick={openTransfer}><Send size={15} /> New transfer</button></div><div className="filter-bar"><div className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search references or counterparties" /></div><div className="result-count">{filteredTransfers.length} transfers</div></div><article className="panel full-table-panel"><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Flow</th><th>Amount</th><th>Status</th><th>Idempotency</th><th>Created</th><th /></tr></thead><tbody>{filteredTransfers.map((transfer) => <tr key={transfer.id} onClick={() => setSelectedTransfer(transfer)}><td><span className="reference">{transfer.reference}</span><span className="subtext">{transfer.reason}</span></td><td><div className="flow-cell"><span>{transfer.sourceName}</span><ArrowRight size={13} /><span>{transfer.destinationName}</span></div></td><td><strong>{formatINR(transfer.amount)}</strong></td><td><StatusBadge status={transfer.status} /></td><td><span className="mono-muted">{transfer.idempotencyKey}</span></td><td><span className="subtext">{transfer.createdAt}</span></td><td><button className="row-more" onClick={(event) => { event.stopPropagation(); setSelectedTransfer(transfer); }}><MoreHorizontal size={16} /></button></td></tr>)}</tbody></table></div></article></section>}

          {activeSection === "ledger" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Source of truth</div><h1>Ledger<span className="headline-dot">.</span></h1><p className="hero-copy">Balances are derived from posted entries, never manually overwritten.</p></div><button className="button button-secondary" onClick={() => setActiveSection("ledger")}><FileText size={15} /> View statement lines</button></div><div className="ledger-summary"><div className="summary-box"><span>Accounts</span><strong>08</strong><small>4 wallet · 4 system</small></div><div className="summary-box"><span>Posted entries</span><strong>{integrityQuery.data?.postedTransactions ?? "—"}</strong><small>Posted transactions · INR</small></div><div className="summary-box"><span>Debit / credit parity</span><strong className="text-lime">{integrityQuery.data?.balancedTransactions ? "100%" : "Checking"}</strong><small>Verified by the ledger API</small></div><div className="summary-box"><span>Open holds</span><strong>{formatINR(totalHeld)}</strong><small>{activeHolds.length} active reservations</small></div></div><div className="ledger-layout"><article className="panel account-panel"><div className="panel-header"><div><div className="panel-kicker">Chart of accounts</div><h2>Wallet accounts</h2></div><button className="icon-button" disabled aria-label="Account filters are not available yet"><SlidersHorizontal size={16} /></button></div><div className="account-list">{wallets.map((wallet) => <div className="account-row" key={wallet.id}><span className="account-avatar" style={{ backgroundColor: wallet.color }}>{wallet.initials}</span><div className="account-name"><strong>{wallet.name}</strong><span>{wallet.walletId} · Liability</span></div><div className="account-balance"><strong>{formatINR(wallet.balance)}</strong><span>{wallet.held ? `${formatINR(wallet.held)} held` : "No active holds"}</span></div><ChevronDown size={15} /></div>)}</div><div className="system-account-list"><div className="system-account"><Landmark size={15} /><span>Platform cash</span><strong>Not surfaced</strong><span className="account-type">Asset</span></div><div className="system-account"><CircleDollarSign size={15} /><span>Fee revenue</span><strong>—</strong><span className="account-type">Revenue</span></div><div className="system-account"><LockKeyhole size={15} /><span>Settlement clearing</span><strong>—</strong><span className="account-type">Asset</span></div></div></article><article className="panel entries-panel"><div className="panel-header"><div><div className="panel-kicker">Immutable stream</div><h2>Latest entries</h2></div><span className="live-chip"><span className="live-dot" /> Balanced</span></div><div className="entry-list">{ledgerEvents.map((event) => <div className="entry-row" key={event.ref}><span className={`entry-direction ${event.tone}`}>{event.type === "CREDIT" ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span><div className="entry-main"><strong>{event.label}</strong><span>{event.account}</span></div><div className="entry-meta"><span className="mono-muted">{event.ref}</span><span>{event.time}</span></div><strong className={event.tone === "positive" ? "text-lime" : "text-coral"}>{event.type === "CREDIT" ? "+" : "−"}{formatINR(event.amount)}</strong></div>)}</div><div className="balanced-footer"><CheckCircle2 size={16} /> Debit total equals credit total <strong>{formatINR(postingVolume)}</strong></div></article></div></section>}

          {activeSection === "risk" && (
            <section className="section-page">
              <div className="section-heading">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> Internal FastAPI service · persisted assessments</div>
                  <h1>Risk & analytics<span className="headline-dot">.</span></h1>
                  <p className="hero-copy">Scores are advisory. REVIEW and DECLINE recommendations require an explicit human decision; no risk result automatically changes a transfer or ledger balance.</p>
                </div>
                <button className="button button-secondary" onClick={() => void riskAssessmentsQuery.refetch()}>
                  <RefreshCw size={15} /> Refresh assessments
                </button>
              </div>

              <div className="ledger-summary">
                <div className="summary-box"><span>Assessment records</span><strong>{riskAssessments.length}</strong><small>Persisted in MySQL</small></div>
                <div className="summary-box"><span>Decline recommendations</span><strong>{riskCounts.decline}</strong><small>Advisory · manual review only</small></div>
                <div className="summary-box"><span>Review recommendations</span><strong>{riskCounts.review}</strong><small>Awaiting an operator decision</small></div>
                <div className="summary-box"><span>Pending / failed</span><strong>{riskCounts.pending + riskCounts.failed}</strong><small>{riskCounts.pending} review · {riskCounts.failed} service failures</small></div>
              </div>

              <article className="panel full-table-panel">
                <div className="panel-header">
                  <div><div className="panel-kicker">On-demand assessment</div><h2>Assess persisted transfers</h2></div>
                  <span className="live-chip"><span className="live-dot" /> Server-to-server</span>
                </div>
                <p className="panel-copy">The Node API derives recent source-wallet counts and an opaque customer reference, then calls the private Python service. Failed calls are stored visibly and do not reverse or block the completed transfer.</p>
                <div className="table-wrap">
                  <table>
                    <thead><tr><th>Reference</th><th>Wallet flow</th><th>Amount</th><th>Transfer status</th><th>Risk action</th></tr></thead>
                    <tbody>
                      {transfers.slice(0, 20).map((transfer) => (
                        <tr key={transfer.id}>
                          <td><span className="reference">{transfer.reference}</span><span className="subtext">{new Date(transfer.createdAt).toLocaleString()}</span></td>
                          <td><span className="mono-muted">{transfer.source} → {transfer.destination}</span></td>
                          <td><strong>{formatINR(transfer.amount)}</strong></td>
                          <td><StatusBadge status={transfer.status} /></td>
                          <td>
                            <button
                              className="button button-secondary"
                              disabled={assessRiskMutation.isPending}
                              onClick={() => assessRiskMutation.mutate({
                                transferId: transfer.id,
                                idempotencyKey: `risk_${transfer.id}_${crypto.randomUUID()}`,
                              })}
                            >
                              <Gauge size={14} /> {assessRiskMutation.isPending ? "Assessing…" : "Run assessment"}
                            </button>
                          </td>
                        </tr>
                      ))}
                      {transfers.length === 0 && <tr><td colSpan={5}><span className="drawer-copy">No persisted transfers are available to assess.</span></td></tr>}
                    </tbody>
                  </table>
                </div>
              </article>

              <article className="panel full-table-panel">
                <div className="panel-header">
                  <div><div className="panel-kicker">Explainable, persisted result</div><h2>Transfer assessments</h2></div>
                  <span className="status-badge status-pending">{riskCounts.pending} pending review</span>
                </div>
                {riskAssessmentsQuery.isLoading ? <p className="drawer-copy">Loading stored risk assessments…</p> :
                  riskAssessmentsQuery.isError ? <p className="form-error"><CircleAlert size={15} />Risk assessment query failed. Check administrator access and database availability.</p> :
                  riskAssessments.length === 0 ? <p className="drawer-copy">No risk assessments have been requested yet. Run an assessment above.</p> :
                  <div className="table-wrap"><table>
                    <thead><tr><th>Reference</th><th>Amount</th><th>Score</th><th>Recommendation</th><th>Assessment</th><th>Review</th></tr></thead>
                    <tbody>{riskAssessments.map((assessment) => (
                      <tr key={assessment.id}>
                        <td><span className="reference">{assessment.transferReference}</span><span className="subtext">{new Date(assessment.createdAt).toLocaleString()}</span><span className="mono-muted">{assessment.rulesetVersion ?? assessment.errorCode ?? "No ruleset result"}</span></td>
                        <td><strong>{formatINR(Number(assessment.amount))}</strong></td>
                        <td><strong>{assessment.score === null ? "—" : `${assessment.score}/100`}</strong></td>
                        <td><span className={`risk-badge risk-${assessment.decision === "DECLINE" ? "high" : assessment.decision === "REVIEW" ? "medium" : "low"}`}>{assessment.decision ?? "Unavailable"}</span></td>
                        <td><span className="subtext">{assessment.assessmentStatus}</span>{assessment.errorCode && <span className="form-error">{assessment.errorCode}</span>}<span className="subtext">{assessment.reasons.slice(0, 2).map((reason) => `${reason.description} (+${reason.points})`).join(" · ") || "No reason details returned"}</span></td>
                        <td>
                          {assessment.reviewStatus === "PENDING_REVIEW" ? (
                            <div className="risk-review-actions">
                              <input
                                value={riskReviewNotes[assessment.id] ?? ""}
                                onChange={(event) => setRiskReviewNotes((current) => ({ ...current, [assessment.id]: event.target.value }))}
                                placeholder="Required review note"
                                maxLength={500}
                                aria-label={`Review note for ${assessment.transferReference}`}
                              />
                              <div className="risk-review-buttons">
                                <button className="button button-secondary" disabled={reviewRiskMutation.isPending || !(riskReviewNotes[assessment.id] ?? "").trim()} onClick={() => reviewRiskMutation.mutate({ assessmentId: assessment.id, decision: "APPROVED", note: (riskReviewNotes[assessment.id] ?? "").trim() })}>Approve</button>
                                <button className="button button-danger" disabled={reviewRiskMutation.isPending || !(riskReviewNotes[assessment.id] ?? "").trim()} onClick={() => reviewRiskMutation.mutate({ assessmentId: assessment.id, decision: "REJECTED", note: (riskReviewNotes[assessment.id] ?? "").trim() })}>Reject</button>
                              </div>
                            </div>
                          ) : (
                            <div><span className="subtext">{assessment.reviewStatus}</span>{assessment.reviewNote && <span className="subtext">{assessment.reviewNote}</span>}</div>
                          )}
                        </td>
                      </tr>
                    ))}</tbody>
                  </table></div>}
              </article>

              <article className="panel audit-panel">
                <div className="panel-header"><div><div className="panel-kicker">Model boundary</div><h2>Signals and known gaps</h2></div><span className="status-badge status-pending">Simulation only</span></div>
                <div className="audit-list">
                  <div className="audit-row"><span className="audit-status audit-info"><Activity size={13} /></span><div><strong>Velocity</strong><span>Counts earlier transfers from the source wallet in ten-minute and 24-hour windows.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-info"><Gauge size={13} /></span><div><strong>High-value transfer</strong><span>Uses exact INR decimal thresholds in the Python service.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-info"><CreditCard size={13} /></span><div><strong>New beneficiary</strong><span>Marks a destination not previously observed for this source wallet.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-warn"><CircleAlert size={13} /></span><div><strong>Missing telemetry</strong><span>Failed-attempt counters are currently zero because the ledger does not yet persist customer attempt failures. Device/IP, provider failures and chargeback signals are also unavailable.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-warn"><ClipboardCheck size={13} /></span><div><strong>Human review only</strong><span>Review decisions are recorded with reviewer identity, timestamp and mandatory note; they do not alter transfer or ledger status.</span></div></div>
                </div>
              </article>
            </section>
          )}

          {activeSection === "operations" && (
            <section className="section-page">
              <div className="section-heading">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> Persisted payment operations</div>
                  <h1>Payment operations<span className="headline-dot">.</span></h1>
                  <p className="hero-copy">Manage sandbox payment callbacks, refunds, disputes, settlement reconciliation and durable outbox delivery. No live payment network is connected.</p>
                </div>
                <button className="button button-secondary" onClick={() => {
                  void Promise.all([
                    operationsSnapshotQuery.refetch(), readinessQuery.refetch(), paymentIntentsQuery.refetch(),
                    refundsQuery.refetch(), disputesQuery.refetch(), outboxDeliveriesQuery.refetch(),
                    reconciliationRunsQuery.refetch(), operationsAuditQuery.refetch(),
                  ]);
                }}>
                  <RefreshCw size={15} /> Refresh operations
                </button>
              </div>

              <div className="ledger-summary">
                <div className="summary-box"><span>Sandbox payment intents</span><strong>{paymentIntentsQuery.data?.length ?? "—"}</strong><small>Persistent payment lifecycle</small></div>
                <div className="summary-box"><span>Refund records</span><strong>{refundsQuery.data?.length ?? "—"}</strong><small>Partial refunds and failures</small></div>
                <div className="summary-box"><span>Open disputes</span><strong>{disputesQuery.data?.filter((item) => item.status === "OPEN" || item.status === "UNDER_REVIEW").length ?? "—"}</strong><small>Awaiting an operator decision</small></div>
                <div className="summary-box"><span>Pending / dead-letter</span><strong>{outboxDeliveriesQuery.data?.filter((item) => item.status === "PENDING" || item.status === "PROCESSING").length ?? "—"} / {outboxDeliveriesQuery.data?.filter((item) => item.status === "DEAD_LETTER").length ?? "—"}</strong><small>Durable notification queue</small></div>
              </div>

              <div className="control-grid">
                <article className="control-card control-green">
                  <div className="control-card-top"><span className="control-icon"><CheckCircle2 size={18} /></span><span className="control-title">Database readiness</span></div>
                  <div className="control-value">{readinessQuery.data?.components.database ?? "Checking"}</div>
                  <div className="control-label">Migrations: {readinessQuery.data?.components.migrations ?? "UNKNOWN"}</div>
                  <p>Readiness verifies MySQL connectivity and the latest checked-in migration.</p>
                </article>
                <article className="control-card control-blue">
                  <div className="control-card-top"><span className="control-icon"><WebhookIcon /></span><span className="control-title">Outbox worker</span></div>
                  <div className="control-value">{readinessQuery.data?.components.outboxWorker ?? "NOT_SEEN"}</div>
                  <div className="control-label">{outboxDeliveriesQuery.data?.filter((item) => item.status === "PENDING").length ?? 0} pending deliveries</div>
                  <p>Separate worker claims rows with leases, retries failures and moves exhausted work to dead letter.</p>
                </article>
                <article className="control-card control-purple">
                  <div className="control-card-top"><span className="control-icon"><CreditCard size={18} /></span><span className="control-title">Payment rails</span></div>
                  <div className="control-value">Sandbox only</div>
                  <div className="control-label">No live PSP or bank connection</div>
                  <p>Callbacks are timestamped HMAC-signed simulator events and post through the canonical ledger.</p>
                </article>
                <article className="control-card control-amber">
                  <div className="control-card-top"><span className="control-icon"><RotateCcw size={18} /></span><span className="control-title">Reconciliation</span></div>
                  <div className="control-value">{reconciliationRunsQuery.data?.length ?? "—"} runs</div>
                  <div className="control-label">{reconciliationRunsQuery.data?.filter((item) => item.exceptionItems > 0).length ?? 0} with exceptions</div>
                  <p>Imported settlement rows are compared with successful sandbox payments and refunds; no ledger entry is silently rewritten.</p>
                </article>
              </div>

              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Sandbox provider simulator</div><h2>Payment intents</h2></div><span className="status-badge status-pending">No real money</span></div>
                {paymentIntentsQuery.isLoading ? <p className="drawer-copy">Loading payment intents…</p> : paymentIntentsQuery.isError ? <p className="form-error"><CircleAlert size={15} />Payment intent inventory could not be loaded.</p> :
                  <div className="table-wrap"><table><thead><tr><th>Payment reference</th><th>Wallet</th><th>Provider ID</th><th>Amount</th><th>Status</th><th>Simulator callback</th></tr></thead><tbody>
                    {(paymentIntentsQuery.data ?? []).map((payment) => (
                      <tr key={payment.reference}>
                        <td><span className="reference">{payment.reference}</span><span className="subtext">{new Date(payment.createdAt).toLocaleString()}</span></td>
                        <td className="mono-muted">{payment.walletId}</td>
                        <td className="mono-muted">{payment.providerPaymentId}</td>
                        <td><strong>{formatINR(Number(payment.amount))}</strong></td>
                        <td><span className="subtext">{payment.status}</span></td>
                        <td>{payment.status === "CREATED" ? <div className="flex flex-wrap gap-1">
                          <button className="button button-secondary" disabled={simulateSandboxEventMutation.isPending} onClick={() => simulateSandboxEventMutation.mutate({ paymentReference: payment.reference, type: "payment.succeeded" })}>Simulate success</button>
                          <button className="button button-danger" disabled={simulateSandboxEventMutation.isPending} onClick={() => simulateSandboxEventMutation.mutate({ paymentReference: payment.reference, type: "payment.failed" })}>Simulate failure</button>
                        </div> : <span className="subtext">{payment.completedAt ? new Date(payment.completedAt).toLocaleString() : "Final state"}</span>}</td>
                      </tr>
                    ))}
                    {(paymentIntentsQuery.data ?? []).length === 0 && <tr><td colSpan={6}><span className="drawer-copy">No sandbox payment intents have been created.</span></td></tr>}
                  </tbody></table></div>}
              </article>

              <div className="grid gap-4 xl:grid-cols-2">
                <article className="panel full-table-panel">
                  <div className="panel-header"><div><div className="panel-kicker">Compensating ledger entries</div><h2>Refunds</h2></div></div>
                  {refundsQuery.isLoading ? <p className="drawer-copy">Loading refunds…</p> : refundsQuery.isError ? <p className="form-error"><CircleAlert size={15} />Refund inventory could not be loaded.</p> :
                    <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Payment intent</th><th>Amount</th><th>Result</th></tr></thead><tbody>
                      {(refundsQuery.data ?? []).map((refund) => <tr key={refund.reference}><td><span className="reference">{refund.reference}</span><span className="subtext">{refund.reason}</span></td><td className="mono-muted">{refund.paymentIntentId}</td><td><strong>{formatINR(Number(refund.amount))}</strong></td><td><span className="subtext">{refund.status}</span>{refund.errorCode && <span className="risk-status-detail">{refund.errorCode}</span>}</td></tr>)}
                      {(refundsQuery.data ?? []).length === 0 && <tr><td colSpan={4}><span className="drawer-copy">No refund records.</span></td></tr>}
                    </tbody></table></div>}
                </article>

                <article className="panel full-table-panel">
                  <div className="panel-header"><div><div className="panel-kicker">Customer case lifecycle</div><h2>Dispute review</h2></div></div>
                  {disputesQuery.isLoading ? <p className="drawer-copy">Loading disputes…</p> : disputesQuery.isError ? <p className="form-error"><CircleAlert size={15} />Dispute queue could not be loaded.</p> :
                    <div className="table-wrap"><table><thead><tr><th>Dispute</th><th>Reason</th><th>Status</th><th>Operator action</th></tr></thead><tbody>
                      {(disputesQuery.data ?? []).map((dispute) => (
                        <tr key={dispute.id}>
                          <td><span className="reference">{dispute.reference}</span><span className="subtext">{dispute.paymentReference}</span></td>
                          <td><span className="subtext">{dispute.reason}</span></td>
                          <td><span className="subtext">{dispute.status}</span></td>
                          <td>{dispute.status === "OPEN" || dispute.status === "UNDER_REVIEW" ? <div className="risk-review-actions">
                            <input aria-label={"Review note for " + dispute.reference} value={disputeReviewNotes[dispute.id] ?? ""} onChange={(event) => setDisputeReviewNotes((current) => ({ ...current, [dispute.id]: event.target.value }))} placeholder="Required audit note" maxLength={1000} />
                            <div className="risk-review-buttons">
                              {dispute.status === "OPEN" ? <button className="button button-secondary" disabled={!((disputeReviewNotes[dispute.id] ?? "").trim()) || reviewDisputeMutation.isPending} onClick={() => reviewDisputeMutation.mutate({ disputeId: dispute.id, status: "UNDER_REVIEW", note: (disputeReviewNotes[dispute.id] ?? "").trim() })}>Start review</button> : <>
                                <button className="button button-primary" disabled={!((disputeReviewNotes[dispute.id] ?? "").trim()) || reviewDisputeMutation.isPending} onClick={() => reviewDisputeMutation.mutate({ disputeId: dispute.id, status: "RESOLVED", note: (disputeReviewNotes[dispute.id] ?? "").trim() })}>Resolve</button>
                                <button className="button button-danger" disabled={!((disputeReviewNotes[dispute.id] ?? "").trim()) || reviewDisputeMutation.isPending} onClick={() => reviewDisputeMutation.mutate({ disputeId: dispute.id, status: "REJECTED", note: (disputeReviewNotes[dispute.id] ?? "").trim() })}>Reject</button>
                              </>}
                            </div>
                          </div> : <span className="subtext">Closed · {dispute.closedAt ? new Date(dispute.closedAt).toLocaleString() : "—"}</span>}</td>
                        </tr>
                      ))}
                      {(disputesQuery.data ?? []).length === 0 && <tr><td colSpan={4}><span className="drawer-copy">No customer disputes.</span></td></tr>}
                    </tbody></table></div>}
                </article>
              </div>

              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Settlement file comparison · sandbox</div><h2>Reconciliation import</h2></div><span className="status-badge status-pending">No live provider feed</span></div>
                <p className="panel-copy">Paste JSON records exported from the sandbox settlement simulator. References are provider payment IDs for PAYMENT rows and refund references for REFUND rows.</p>
                <label className="field-label">Settlement records (JSON array)<textarea rows={5} value={reconciliationDraft} onChange={(event) => setReconciliationDraft(event.target.value)} /></label>
                <button className="button button-primary" disabled={reconcileSandboxMutation.isPending} onClick={() => {
                  try {
                    const parsed: unknown = JSON.parse(reconciliationDraft);
                    if (!Array.isArray(parsed) || parsed.length === 0) throw new Error("Provide a non-empty JSON array of settlement rows.");
                    reconcileSandboxMutation.mutate({ records: parsed as Array<{ externalReference: string; recordType: "PAYMENT" | "REFUND"; amount: string; currency: string; status: "SETTLED" | "FAILED" }> });
                  } catch (error) {
                    toast.error(error instanceof Error ? error.message : "Invalid settlement JSON");
                  }
                }}>{reconcileSandboxMutation.isPending ? "Reconciling…" : "Import and reconcile"}</button>
                <div className="drawer-section-title">Recent reconciliation runs</div>
                {reconciliationRunsQuery.isError ? <p className="form-error">Reconciliation history could not be loaded.</p> : <div className="table-wrap"><table><thead><tr><th>Run</th><th>Status</th><th>Matched</th><th>Exceptions</th><th /></tr></thead><tbody>
                  {(reconciliationRunsQuery.data ?? []).map((run) => <tr key={run.id}><td><button className="text-button" onClick={() => setSelectedReconciliationRun(run.id)}>{run.reference}</button></td><td>{run.status}</td><td>{run.matchedItems}</td><td>{run.exceptionItems}</td><td><button className="row-more" aria-label={"View reconciliation " + run.reference} onClick={() => setSelectedReconciliationRun(run.id)}><Eye size={15} /></button></td></tr>)}
                  {(reconciliationRunsQuery.data ?? []).length === 0 && <tr><td colSpan={5}><span className="drawer-copy">No reconciliation runs imported yet.</span></td></tr>}
                </tbody></table></div>}
                {selectedReconciliationRun && <div className="mt-4 rounded-xl border border-[#e1e5dc] bg-[#fafbf8] p-3">
                  <div className="flex items-center justify-between"><strong className="text-xs">Run details · {selectedReconciliationRun}</strong><button className="text-button" onClick={() => setSelectedReconciliationRun("")}>Close</button></div>
                  {reconciliationDetailQuery.isLoading ? <p className="drawer-copy">Loading run details…</p> : reconciliationDetailQuery.data && <div className="table-wrap mt-2"><table><thead><tr><th>External reference</th><th>Internal reference</th><th>Expected</th><th>Observed</th><th>Exception</th></tr></thead><tbody>
                    {reconciliationDetailQuery.data.items.map((item) => <tr key={item.id}><td className="mono-muted">{item.externalReference}</td><td className="mono-muted">{item.internalReference ?? "—"}</td><td>{item.expectedAmount ?? "—"}</td><td>{item.observedAmount ?? "—"}</td><td className="subtext">{item.exceptionCode ?? "MATCHED"}</td></tr>)}
                  </tbody></table></div>}
                </div>}
              </article>

              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Durable transactional outbox</div><h2>Delivery queue</h2></div><span className="status-badge status-pending">{readinessQuery.data?.components.outboxWorker ?? "Checking worker"}</span></div>
                {outboxDeliveriesQuery.isLoading ? <p className="drawer-copy">Loading delivery queue…</p> : outboxDeliveriesQuery.isError ? <p className="form-error">Outbox queue could not be loaded.</p> :
                  <div className="table-wrap"><table><thead><tr><th>Event</th><th>Aggregate</th><th>State</th><th>Attempts</th><th>Last error</th><th>Retry</th></tr></thead><tbody>
                    {(outboxDeliveriesQuery.data ?? []).map((delivery) => <tr key={delivery.id}>
                      <td><span className="reference">{delivery.eventType}</span><span className="subtext">{delivery.id} · {delivery.createdAt ? new Date(delivery.createdAt).toLocaleString() : "—"}</span></td>
                      <td className="mono-muted">{delivery.aggregateId}</td><td>{delivery.status}</td><td>{delivery.attemptCount}</td><td><span className="subtext">{delivery.lastError ?? "—"}</span></td>
                      <td>{delivery.status === "DEAD_LETTER" ? <div className="risk-review-actions"><input aria-label={"Retry note for delivery " + delivery.id} value={deadLetterNotes[delivery.id] ?? ""} onChange={(event) => setDeadLetterNotes((current) => ({ ...current, [delivery.id]: event.target.value }))} placeholder="Required retry reason" maxLength={1000} /><button className="button button-secondary" disabled={!((deadLetterNotes[delivery.id] ?? "").trim()) || retryDeadLetterMutation.isPending} onClick={() => retryDeadLetterMutation.mutate({ deliveryId: delivery.id, note: (deadLetterNotes[delivery.id] ?? "").trim() })}>Retry dead letter</button></div> : <span className="subtext">—</span>}</td>
                    </tr>)}
                    {(outboxDeliveriesQuery.data ?? []).length === 0 && <tr><td colSpan={6}><span className="drawer-copy">The durable queue is empty.</span></td></tr>}
                  </tbody></table></div>}
              </article>

              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Append-only operations journal</div><h2>Administrator audit events</h2></div><button className="text-button" onClick={() => void operationsAuditQuery.refetch()}>Refresh <RefreshCw size={13} /></button></div>
                {operationsAuditQuery.isError ? <p className="form-error">Operations audit journal could not be loaded.</p> : <div className="table-wrap"><table><thead><tr><th>Action</th><th>Actor</th><th>Target</th><th>Note / details</th><th>When</th></tr></thead><tbody>
                  {(operationsAuditQuery.data ?? []).map((event) => <tr key={event.id}><td><span className="reference">{event.action}</span><span className="subtext">#{event.id}</span></td><td className="mono-muted">{event.actorUserId}</td><td><span className="subtext">{event.targetType}</span><span className="mono-muted">{event.targetReference}</span></td><td><span className="subtext">{event.note ?? event.details}</span></td><td className="subtext">{event.createdAt ? new Date(event.createdAt).toLocaleString() : "—"}</td></tr>)}
                  {(operationsAuditQuery.data ?? []).length === 0 && <tr><td colSpan={5}><span className="drawer-copy">No administrator audit actions have been recorded yet.</span></td></tr>}
                </tbody></table></div>}
              </article>
            </section>
          )}

          {activeSection === "ownership" && isPlatformAdmin && <WalletOwnershipRecovery />}
          {activeSection === "access" && isPlatformAdmin && <AccessControlManagement currentUserId={currentUserQuery.data?.id ?? 0} />}

          {activeSection === "controls" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Guardrails & evidence</div><h1>Controls<span className="headline-dot">.</span></h1><p className="hero-copy">The rules that make every transfer safe to retry, inspect, and reverse.</p></div><button className="button button-secondary" onClick={async () => { const result = await integrityQuery.refetch(); if (result.data?.balancedTransactions) toast.success("Ledger integrity verified"); else toast.error("Ledger integrity could not be verified"); }}><ClipboardCheck size={15} /> Run review</button></div><div className="control-grid"><ControlCard icon={<RefreshCw size={18} />} title="Idempotency" value="Active" label="Persistent idempotency records" tone="green" copy="Same key + same payload returns the original result. Different payloads fail with a conflict." action="View transfers" onClick={() => { setQuery(""); setActiveSection("transfers"); }} /><ControlCard icon={<LockKeyhole size={18} />} title="Active holds" value={formatINR(totalHeld)} label={`${activeHolds.length} active reservations`} tone="blue" copy="Available balance is ledger balance minus active holds. Holds reserve funds without posting ledger entries." action="Manage holds" onClick={openHoldManager} /><ControlCard icon={<RotateCcw size={18} />} title="Reversals" value={String(transfers.filter((transfer) => transfer.status === "reversed").length).padStart(2, "0")} label="Reversals in loaded history" tone="purple" copy="Corrections create a new compensating transaction and keep the original history intact." action="Review reversals" onClick={() => { setQuery("rev"); setActiveSection("transfers"); }} /><ControlCard icon={<FileText size={18} />} title="Statements" value="Live" label="Statement API" tone="amber" copy="Current balances and posting lines come from the ledger API. Date-range statement exports are not implemented." action="Open statement" onClick={() => setActiveSection("ledger")} /></div><article className="panel audit-panel"><div className="panel-header"><div><div className="panel-kicker">Evidence trail</div><h2>Recent control events</h2></div><button className="text-button" onClick={() => toast.info("Audit log export is not implemented yet")}>Export log <ArrowRight size={14} /></button></div><div className="audit-list"><div className="audit-row"><span className="audit-status audit-pass"><Check size={13} /></span><div><strong>Double-entry invariant</strong><span>{integrityQuery.data?.balancedTransactions ? "Every posted transaction has matching debits and credits" : "Ledger verification is loading or has failed"}</span></div><span className="audit-time">Live</span></div><div className="audit-row"><span className="audit-status audit-info"><History size={13} /></span><div><strong>Posted ledger transactions</strong><span>{integrityQuery.data?.postedTransactions ?? "—"} persisted transactions</span></div><span className="audit-time">Live</span></div><div className="audit-row"><span className="audit-status audit-info"><LockKeyhole size={13} /></span><div><strong>Idempotency protection</strong><span>Keys are scoped to the authenticated operator and stored with the transfer</span></div><span className="audit-time">Enabled</span></div><div className="audit-row"><span className="audit-status audit-warn"><CircleAlert size={13} /></span><div><strong>Outbox delivery</strong><span>{integrityQuery.data?.outboxPending ?? "—"} events await a dispatcher; delivery is not yet implemented</span></div><span className="audit-time">Open gap</span></div></div></article></section>}
        </div>
      </main>

      {selectedTransfer && <div className="modal-backdrop" onClick={() => setSelectedTransfer(null)}><aside className="detail-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Transfer detail</span><h2>{selectedTransfer.reference}</h2></div><button className="icon-button" onClick={() => setSelectedTransfer(null)}><X size={18} /></button></div><div className="drawer-status"><StatusBadge status={selectedTransfer.status} /><span>{selectedTransfer.createdAt}</span></div><div className="flow-visual"><div className="flow-node"><span className="avatar avatar-sky">{selectedTransfer.sourceName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.sourceName}</strong><span>Source wallet</span></div><div className="flow-arrow"><span>{formatINR(selectedTransfer.amount)}</span><ArrowRight size={19} /></div><div className="flow-node"><span className="avatar avatar-cream">{selectedTransfer.destinationName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.destinationName}</strong><span>Destination</span></div></div><div className="detail-list"><div><span>Amount</span><strong>{formatINR(selectedTransfer.amount)}</strong></div><div><span>Reason</span><strong>{selectedTransfer.reason}</strong></div><div><span>Rail</span><strong>{selectedTransfer.rail} · INR</strong></div><div><span>Idempotency key</span><strong className="mono-muted">{selectedTransfer.idempotencyKey} <Copy size={13} /></strong></div><div><span>Ledger transaction</span><strong className="mono-muted">{selectedTransfer.ledgerTransactionId || "Not available"} <CheckCircle2 size={13} className="text-lime" /></strong></div></div><div className="drawer-note"><ShieldCheck size={16} /><div><strong>Protected transfer</strong><span>Entries are immutable after posting. Any correction becomes a new compensating transaction.</span></div></div>{(selectedTransfer.status === "pending" || selectedTransfer.status === "processing") && <button className="button button-secondary button-wide" onClick={() => updateTransfer(selectedTransfer.id, "cancelled")}><Ban size={15} /> Cancel transfer</button>}{(selectedTransfer.status === "completed" || selectedTransfer.status === "reversal_pending") && <button className="button button-danger button-wide" onClick={() => updateTransfer(selectedTransfer.id, "reversed")}><RotateCcw size={15} /> Request reversal</button>}</aside></div>}


      {isHoldOpen && <div className="modal-backdrop" onClick={() => setHoldOpen(false)}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Funds reservation</span><h2>Manage wallet holds</h2></div><button className="icon-button" onClick={() => setHoldOpen(false)}><X size={18} /></button></div><p className="drawer-copy">A hold reduces available balance without creating a debit or credit posting. Release it when the reservation is no longer required.</p><label className="field-label">Wallet<select value={holdForm.walletId} onChange={(event) => setHoldForm((current) => ({ ...current, walletId: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {formatINR(wallet.balance - wallet.held)} available</option>)}</select></label><label className="field-label">Amount<input inputMode="decimal" value={holdForm.amount} onChange={(event) => { setHoldError(""); setHoldForm((current) => ({ ...current, amount: event.target.value.replace(/[^0-9.]/g, "") })); }} placeholder="0.00" /><span className="field-suffix">INR</span></label><label className="field-label">Reason<input value={holdForm.reason} onChange={(event) => setHoldForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Why are these funds reserved?" /></label>{holdError && <div className="form-error"><CircleAlert size={15} />{holdError}</div>}<button className="button button-primary button-wide" onClick={submitHold} disabled={createHoldMutation.isPending}><LockKeyhole size={15} /> Place hold</button><div className="drawer-section-title">Active holds ({activeHolds.length})</div><div className="hold-list">{activeHolds.length === 0 ? <p className="drawer-copy">No active holds are recorded.</p> : activeHolds.map((hold) => <div className="hold-row" key={hold.id}><div><strong>{wallets.find((wallet) => wallet.id === hold.walletId)?.name ?? hold.walletId}</strong><span>{hold.reason || "Reserved funds"} · {hold.id}</span></div><strong>{formatINR(Number(hold.amount))}</strong><button className="text-button" onClick={() => releaseHold(hold.id)} disabled={releaseHoldMutation.isPending}>Release</button></div>)}</div></aside></div>}

      {isTransferOpen && <div className="modal-backdrop" onClick={() => setTransferOpen(false)}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Atomic posting</span><h2>New transfer</h2></div><button className="icon-button" onClick={() => setTransferOpen(false)}><X size={18} /></button></div><p className="drawer-copy">Move funds between active INR wallets. A unique idempotency key will be attached automatically.</p><label className="field-label">From wallet<select value={form.source} onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {formatINR(wallet.balance - wallet.held)} available</option>)}</select></label><label className="field-label">To wallet<select value={form.destination} onChange={(event) => setForm((current) => ({ ...current, destination: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></label><label className="field-label">Amount<input inputMode="decimal" value={form.amount} onChange={(event) => { setFormError(""); setForm((current) => ({ ...current, amount: event.target.value.replace(/[^0-9.]/g, "") })); }} placeholder="0.00" /><span className="field-suffix">INR</span></label><label className="field-label">Reason<input value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} placeholder="What is this transfer for?" /></label>{sourceWallet && <div className="available-callout"><WalletCards size={15} /><span>Available from {sourceWallet.name}</span><strong>{formatINR(sourceWallet.balance - sourceWallet.held)}</strong></div>}{formError && <div className="form-error"><CircleAlert size={15} />{formError}</div>}<div className="transfer-preview"><span>Posting preview</span><div><span>{sourceWallet?.name || "Source"}</span><ArrowRight size={14} /><span>{destinationWallet?.name || "Destination"}</span><strong>{formatINR(transferAmount)}</strong></div></div><button className="button button-primary button-wide" onClick={submitTransfer}><Send size={15} /> Submit transfer</button><div className="drawer-foot"><LockKeyhole size={13} /> Funds lock and post atomically</div></aside></div>}
    </div>
  );
}

function WebhookIcon() { return <Bell size={18} />; }

function ControlCard({ icon, title, value, label, copy, action, tone, onClick }: { icon: React.ReactNode; title: string; value: string; label: string; copy: string; action: string; tone: string; onClick: () => void }) {
  return <article className={`control-card control-${tone}`}><div className="control-card-top"><span className="control-icon">{icon}</span><span className="control-title">{title}</span><span className="control-check"><CheckCircle2 size={15} /></span></div><div className="control-value">{value}</div><div className="control-label">{label}</div><p>{copy}</p><button className="text-button" onClick={onClick}>{action} <ArrowRight size={14} /></button></article>;
}


/** Role-aware entry point: staff roles see only their own workspace; customer users
 * authenticate through the separate Next.js customer portal. */
export default function Home() {
  const meQuery = trpc.auth.me.useQuery(undefined, { retry: false, staleTime: 15_000 });
  if (meQuery.isLoading) {
    return <main className="min-h-screen grid place-items-center bg-slate-50 text-sm text-slate-600">Resolving FinCore access roles…</main>;
  }
  if (meQuery.isError || !meQuery.data) {
    return <main className="min-h-screen grid place-items-center bg-slate-50 p-6"><section className="max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-semibold text-slate-900">Sign-in required</h1><p className="mt-2 text-sm text-slate-600">A valid persistent FinCore session is required to open this workspace.</p></section></main>;
  }
  const roles = meQuery.data.roles ?? [];
  const permissions = meQuery.data.permissions ?? [];
  const displayName = meQuery.data.name?.trim() || meQuery.data.email?.split("@")[0] || "FinCore user";

  if (roles.includes("platform_admin") || roles.includes("finance_admin")) {
    return <OperationsConsole />;
  }
  if (roles.includes("support_agent") || roles.includes("operations_analyst")) {
    return <RoleWorkspace roles={roles} permissions={permissions} displayName={displayName} />;
  }
  if (roles.includes("customer")) {
    return <main className="min-h-screen grid place-items-center bg-slate-50 p-6"><section className="max-w-xl rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-semibold text-slate-900">Customer workspace</h1><p className="mt-2 text-sm text-slate-600">Customer wallet and payment access is provided by the separate Next.js customer portal in the fincore directory. This operator console does not expose staff-only tools to customer accounts.</p></section></main>;
  }
  return <main className="min-h-screen grid place-items-center bg-slate-50 p-6"><section className="max-w-lg rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm"><h1 className="text-xl font-semibold text-slate-900">No active role assigned</h1><p className="mt-2 text-sm text-slate-600">Ask a platform administrator to review your account access.</p></section></main>;
}
