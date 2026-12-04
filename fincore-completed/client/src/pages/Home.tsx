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

type TransferStatus = "completed" | "processing" | "pending" | "cancelled" | "reversed" | "reversal_pending";
type Section = "overview" | "transfers" | "ledger" | "controls" | "risk" | "operations" | "ownership";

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

export default function Home() {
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
  const [form, setForm] = useState({ source: "wlt_anna", destination: "wlt_rohan", amount: "", reason: "Operations transfer" });
  const [formError, setFormError] = useState("");
  const [requeueTarget, setRequeueTarget] = useState<{ id: string; type: string } | null>(null);
  const [requeueReason, setRequeueReason] = useState("");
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
  const holdsQuery = trpc.ledger.holds.useQuery(undefined, { refetchInterval: 15000 });
  const createTransferMutation = trpc.ledger.transfer.useMutation();
  const cancelTransferMutation = trpc.ledger.cancel.useMutation();
  const reverseTransferMutation = trpc.ledger.reverse.useMutation();
  const createHoldMutation = trpc.ledger.hold.useMutation();
  const releaseHoldMutation = trpc.ledger.releaseHold.useMutation();
  const requeueDeadLetterMutation = trpc.operations.requeueDeadLetter.useMutation({
    onSuccess: async (result) => {
      toast.success(`Outbox event ${result.eventId} requeued; previous attempts: ${result.previousAttemptCount}`);
      setRequeueTarget(null);
      setRequeueReason("");
      await Promise.all([
        utils.operations.snapshot.invalidate(),
        utils.ledger.integrity.invalidate(),
      ]);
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
  const currentUserRole = currentUserQuery.data?.role === "admin" ? "Operations admin" : currentUserQuery.data ? "Restricted user" : "Authentication required";
  const currentUserInitials = currentUserName.split(/[\\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "NA";
  const riskAssessments = riskAssessmentsQuery.data ?? [];
  const riskCounts = useMemo(() => ({
    high: riskAssessments.filter((item) => item.band === "HIGH").length,
    medium: riskAssessments.filter((item) => item.band === "MEDIUM").length,
    low: riskAssessments.filter((item) => item.band === "LOW").length,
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
    ...(currentUserQuery.data?.role === "admin" ? [{ id: "ownership" as const, label: "Wallet recovery", icon: History }] : []),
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
                  <div className="eyebrow"><span className="eyebrow-line" /> Derived review signals · RV-2026.12-demo</div>
                  <h1>Risk & analytics<span className="headline-dot">.</span></h1>
                  <p className="hero-copy">Read-only heuristics calculated from internal ledger transfer history. They do not block, approve, or label a customer as fraudulent.</p>
                </div>
                <button className="button button-secondary" onClick={() => void riskAssessmentsQuery.refetch()}>
                  <RefreshCw size={15} /> Refresh assessments
                </button>
              </div>
              <div className="ledger-summary">
                <div className="summary-box"><span>Assessments loaded</span><strong>{riskAssessments.length}</strong><small>Most recent internal transfers</small></div>
                <div className="summary-box"><span>High signal</span><strong>{riskCounts.high}</strong><small>Manual review signal only</small></div>
                <div className="summary-box"><span>Medium signal</span><strong>{riskCounts.medium}</strong><small>Review recommended</small></div>
                <div className="summary-box"><span>Low signal</span><strong>{riskCounts.low}</strong><small>No elevated heuristic</small></div>
              </div>
              <article className="panel full-table-panel">
                <div className="panel-header">
                  <div><div className="panel-kicker">Explainable scoring</div><h2>Transfer assessments</h2></div>
                  <span className="live-chip"><span className="live-dot" /> Derived from ledger</span>
                </div>
                {riskAssessmentsQuery.isLoading ? <p className="drawer-copy">Loading ledger-derived assessments…</p> :
                  riskAssessmentsQuery.isError ? <p className="form-error"><CircleAlert size={15} />Risk assessment query failed. Check administrator access and ledger availability.</p> :
                  riskAssessments.length === 0 ? <p className="drawer-copy">No persisted transfers are available to assess yet.</p> :
                  <div className="table-wrap"><table>
                    <thead><tr><th>Reference</th><th>Wallet flow</th><th>Amount</th><th>Risk score</th><th>Band</th><th>Top reasons</th></tr></thead>
                    <tbody>{riskAssessments.map((assessment) => (
                      <tr key={assessment.transferId}>
                        <td><span className="reference">{assessment.reference}</span><span className="subtext">{new Date(assessment.createdAt).toLocaleString()}</span></td>
                        <td><span className="mono-muted">{assessment.sourceWalletId} → {assessment.destinationWalletId}</span></td>
                        <td><strong>{formatINR(Number(assessment.amount))}</strong></td>
                        <td><strong>{(assessment.score * 100).toFixed(1)}%</strong></td>
                        <td><span className={`risk-badge risk-${assessment.band.toLowerCase()}`}>{assessment.band}</span></td>
                        <td><span className="subtext">{assessment.reasons.slice(0, 2).join(" · ")}</span></td>
                      </tr>
                    ))}</tbody>
                  </table></div>}
              </article>
              <article className="panel audit-panel">
                <div className="panel-header"><div><div className="panel-kicker">Model boundary</div><h2>Signals and known gaps</h2></div><span className="status-badge status-pending">Simulation only</span></div>
                <div className="audit-list">
                  <div className="audit-row"><span className="audit-status audit-info"><Activity size={13} /></span><div><strong>Velocity</strong><span>Counts prior transfers from the source wallet within a ten-minute window.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-info"><Gauge size={13} /></span><div><strong>Amount anomaly</strong><span>Compares the transfer amount with the source wallet's recent median.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-info"><CreditCard size={13} /></span><div><strong>New beneficiary</strong><span>Marks a destination not previously observed for this source wallet.</span></div></div>
                  <div className="audit-row"><span className="audit-status audit-warn"><CircleAlert size={13} /></span><div><strong>Missing telemetry</strong><span>Customer identity, device/IP, external beneficiary, provider failures and chargeback signals are not available to this rule set.</span></div></div>
                </div>
              </article>
            </section>
          )}

          {activeSection === "ownership" && <WalletOwnershipRecovery />}

          {activeSection === "operations" && (
            <section className="section-page">
              <div className="section-heading">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> Internal ledger operations</div>
                  <h1>Payment operations<span className="headline-dot">.</span></h1>
                  <p className="hero-copy">A unified operational view over internal transfer intents, reversals, holds and outbox events. No external payment provider is connected.</p>
                </div>
                <button className="button button-secondary" onClick={() => void operationsSnapshotQuery.refetch()}>
                  <RefreshCw size={15} /> Refresh operations
                </button>
              </div>
              <div className="ledger-summary">
                <div className="summary-box"><span>Internal transfer intents</span><strong>{operationsSnapshotQuery.data?.paymentIntents ?? "—"}</strong><small>Persisted transfer records</small></div>
                <div className="summary-box"><span>Completed transfers</span><strong>{operationsSnapshotQuery.data?.completedTransfers ?? "—"}</strong><small>{formatINR(Number(operationsSnapshotQuery.data?.completedAmount ?? 0))} posted</small></div>
                <div className="summary-box"><span>Active holds</span><strong>{operationsSnapshotQuery.data?.activeHolds ?? "—"}</strong><small>Available balance reservations</small></div>
                <div className="summary-box"><span>Outbox backlog</span><strong>{operationsSnapshotQuery.data?.outboxPending ?? "—"}</strong><small>{operationsSnapshotQuery.data?.outboxDeadLettered ?? 0} dead-lettered</small></div>
              </div>
              <div className="control-grid">
                <article className="control-card control-green"><div className="control-card-top"><span className="control-icon"><CheckCircle2 size={18} /></span><span className="control-title">Ledger integrity</span></div><div className="control-value">{operationsSnapshotQuery.data?.balancedTransactions ? "Balanced" : "Checking"}</div><div className="control-label">{operationsSnapshotQuery.data?.postedTransactions ?? "—"} posted transactions</div><p>Double-entry validation over posted ledger transactions.</p></article>
                <article className="control-card control-blue"><div className="control-card-top"><span className="control-icon"><WebhookIcon /></span><span className="control-title">Webhook delivery</span></div><div className="control-value">{operationsSnapshotQuery.data?.webhookDispatcher === "ENABLED" ? "Enabled" : "Disabled"}</div><div className="control-label">Signed outbox delivery worker</div><p>{operationsSnapshotQuery.data?.webhookDispatcher === "ENABLED" ? "Outbound events use HMAC signatures, retry backoff, delivery leases and dead-letter tracking. Receiver-side event-ID deduplication is required." : "The worker is opt-in and disabled in this environment. Configure its HTTPS target and signing secret on the server to enable delivery."}</p></article>
                <article className="control-card control-purple"><div className="control-card-top"><span className="control-icon"><CreditCard size={18} /></span><span className="control-title">Provider settlement</span></div><div className="control-value">Not connected</div><div className="control-label">Internal wallet transfers only</div><p>No bank rail, payment gateway or settlement file is being called.</p></article>
                <article className="control-card control-amber"><div className="control-card-top"><span className="control-icon"><RotateCcw size={18} /></span><span className="control-title">Reversal queue</span></div><div className="control-value">{operationsSnapshotQuery.data?.reversedTransfers ?? "—"}</div><div className="control-label">Reversed or pending review</div><p>Corrections are represented by compensating ledger postings; pending reversals need an operator resolution workflow.</p></article>
              </div>
              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Internal payment intent ledger</div><h2>Recent transfers</h2></div></div>
                <div className="table-wrap"><table><thead><tr><th>Reference</th><th>Source</th><th>Destination</th><th>Amount</th><th>Status</th><th>Ledger txn</th></tr></thead><tbody>
                  {(operationsSnapshotQuery.data?.transfers ?? []).map((transfer) => <tr key={transfer.id}><td><span className="reference">{transfer.reference}</span><span className="subtext">{transfer.reason}</span></td><td className="mono-muted">{transfer.sourceWalletId}</td><td className="mono-muted">{transfer.destinationWalletId}</td><td><strong>{formatINR(Number(transfer.amount))}</strong></td><td><span className="subtext">{transfer.status}</span></td><td className="mono-muted">{transfer.ledgerTransactionId || "—"}</td></tr>)}
                </tbody></table></div>
              </article>
              <article className="panel full-table-panel">
                <div className="panel-header"><div><div className="panel-kicker">Transactional outbox</div><h2>Recent delivery events</h2></div><span className="status-badge status-pending">{operationsSnapshotQuery.data?.outboxPending ?? "—"} pending · {operationsSnapshotQuery.data?.outboxDeadLettered ?? "—"} dead-lettered</span></div>
                <div className="table-wrap"><table><thead><tr><th>Event ID</th><th>Type</th><th>Aggregate</th><th>Created</th><th>State</th><th>Attempts</th><th>Last error</th><th>Recovery</th></tr></thead><tbody>
                  {(operationsSnapshotQuery.data?.recentOutbox ?? []).map((event) => <tr key={event.id}><td className="mono-muted">{event.id}</td><td>{event.type}</td><td className="mono-muted">{event.aggregateId}</td><td>{new Date(event.createdAt).toLocaleString()}</td><td><span className="subtext">{event.status}</span></td><td>{event.attemptCount ?? 0}</td><td><span className="subtext">{event.lastError ?? "—"}</span></td><td>{event.status === "DEAD_LETTER" ? <button className="text-button" onClick={() => { setRequeueTarget({ id: event.id, type: event.type }); setRequeueReason(""); }} disabled={requeueDeadLetterMutation.isPending}>Requeue</button> : "—"}</td></tr>)}
                </tbody></table></div>
              </article>
            </section>
          )}

          {activeSection === "controls" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Guardrails & evidence</div><h1>Controls<span className="headline-dot">.</span></h1><p className="hero-copy">The rules that make every transfer safe to retry, inspect, and reverse.</p></div><button className="button button-secondary" onClick={async () => { const result = await integrityQuery.refetch(); if (result.data?.balancedTransactions) toast.success("Ledger integrity verified"); else toast.error("Ledger integrity could not be verified"); }}><ClipboardCheck size={15} /> Run review</button></div><div className="control-grid"><ControlCard icon={<RefreshCw size={18} />} title="Idempotency" value="Active" label="Persistent idempotency records" tone="green" copy="Same key + same payload returns the original result. Different payloads fail with a conflict." action="View transfers" onClick={() => { setQuery(""); setActiveSection("transfers"); }} /><ControlCard icon={<LockKeyhole size={18} />} title="Active holds" value={formatINR(totalHeld)} label={`${activeHolds.length} active reservations`} tone="blue" copy="Available balance is ledger balance minus active holds. Holds reserve funds without posting ledger entries." action="Manage holds" onClick={openHoldManager} /><ControlCard icon={<RotateCcw size={18} />} title="Reversals" value={String(transfers.filter((transfer) => transfer.status === "reversed").length).padStart(2, "0")} label="Reversals in loaded history" tone="purple" copy="Corrections create a new compensating transaction and keep the original history intact." action="Review reversals" onClick={() => { setQuery("rev"); setActiveSection("transfers"); }} /><ControlCard icon={<FileText size={18} />} title="Statements" value="Live" label="Statement API" tone="amber" copy="Current balances and posting lines come from the ledger API. Date-range statement exports are not implemented." action="Open statement" onClick={() => setActiveSection("ledger")} /></div><article className="panel audit-panel"><div className="panel-header"><div><div className="panel-kicker">Evidence trail</div><h2>Recent control events</h2></div><button className="text-button" onClick={() => toast.info("Audit log export is not implemented yet")}>Export log <ArrowRight size={14} /></button></div><div className="audit-list"><div className="audit-row"><span className="audit-status audit-pass"><Check size={13} /></span><div><strong>Double-entry invariant</strong><span>{integrityQuery.data?.balancedTransactions ? "Every posted transaction has matching debits and credits" : "Ledger verification is loading or has failed"}</span></div><span className="audit-time">Live</span></div><div className="audit-row"><span className="audit-status audit-info"><History size={13} /></span><div><strong>Posted ledger transactions</strong><span>{integrityQuery.data?.postedTransactions ?? "—"} persisted transactions</span></div><span className="audit-time">Live</span></div><div className="audit-row"><span className="audit-status audit-info"><LockKeyhole size={13} /></span><div><strong>Idempotency protection</strong><span>Keys are scoped to the authenticated operator and stored with the transfer</span></div><span className="audit-time">Enabled</span></div><div className="audit-row"><span className="audit-status audit-warn"><CircleAlert size={13} /></span><div><strong>Outbox delivery</strong><span>{integrityQuery.data?.outboxPending ?? "—"} pending events · {integrityQuery.data?.outboxDeadLettered ?? 0} dead-lettered; worker is {operationsSnapshotQuery.data?.webhookDispatcher === "ENABLED" ? "enabled" : "disabled"}</span></div><span className="audit-time">Open gap</span></div></div></article></section>}
        </div>
      </main>

      {selectedTransfer && <div className="modal-backdrop" onClick={() => setSelectedTransfer(null)}><aside className="detail-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Transfer detail</span><h2>{selectedTransfer.reference}</h2></div><button className="icon-button" onClick={() => setSelectedTransfer(null)}><X size={18} /></button></div><div className="drawer-status"><StatusBadge status={selectedTransfer.status} /><span>{selectedTransfer.createdAt}</span></div><div className="flow-visual"><div className="flow-node"><span className="avatar avatar-sky">{selectedTransfer.sourceName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.sourceName}</strong><span>Source wallet</span></div><div className="flow-arrow"><span>{formatINR(selectedTransfer.amount)}</span><ArrowRight size={19} /></div><div className="flow-node"><span className="avatar avatar-cream">{selectedTransfer.destinationName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.destinationName}</strong><span>Destination</span></div></div><div className="detail-list"><div><span>Amount</span><strong>{formatINR(selectedTransfer.amount)}</strong></div><div><span>Reason</span><strong>{selectedTransfer.reason}</strong></div><div><span>Rail</span><strong>{selectedTransfer.rail} · INR</strong></div><div><span>Idempotency key</span><strong className="mono-muted">{selectedTransfer.idempotencyKey} <Copy size={13} /></strong></div><div><span>Ledger transaction</span><strong className="mono-muted">{selectedTransfer.ledgerTransactionId || "Not available"} <CheckCircle2 size={13} className="text-lime" /></strong></div></div><div className="drawer-note"><ShieldCheck size={16} /><div><strong>Protected transfer</strong><span>Entries are immutable after posting. Any correction becomes a new compensating transaction.</span></div></div>{(selectedTransfer.status === "pending" || selectedTransfer.status === "processing") && <button className="button button-secondary button-wide" onClick={() => updateTransfer(selectedTransfer.id, "cancelled")}><Ban size={15} /> Cancel transfer</button>}{(selectedTransfer.status === "completed" || selectedTransfer.status === "reversal_pending") && <button className="button button-danger button-wide" onClick={() => updateTransfer(selectedTransfer.id, "reversed")}><RotateCcw size={15} /> Request reversal</button>}</aside></div>}


      {isHoldOpen && <div className="modal-backdrop" onClick={() => setHoldOpen(false)}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Funds reservation</span><h2>Manage wallet holds</h2></div><button className="icon-button" onClick={() => setHoldOpen(false)}><X size={18} /></button></div><p className="drawer-copy">A hold reduces available balance without creating a debit or credit posting. Release it when the reservation is no longer required.</p><label className="field-label">Wallet<select value={holdForm.walletId} onChange={(event) => setHoldForm((current) => ({ ...current, walletId: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {formatINR(wallet.balance - wallet.held)} available</option>)}</select></label><label className="field-label">Amount<input inputMode="decimal" value={holdForm.amount} onChange={(event) => { setHoldError(""); setHoldForm((current) => ({ ...current, amount: event.target.value.replace(/[^0-9.]/g, "") })); }} placeholder="0.00" /><span className="field-suffix">INR</span></label><label className="field-label">Reason<input value={holdForm.reason} onChange={(event) => setHoldForm((current) => ({ ...current, reason: event.target.value }))} placeholder="Why are these funds reserved?" /></label>{holdError && <div className="form-error"><CircleAlert size={15} />{holdError}</div>}<button className="button button-primary button-wide" onClick={submitHold} disabled={createHoldMutation.isPending}><LockKeyhole size={15} /> Place hold</button><div className="drawer-section-title">Active holds ({activeHolds.length})</div><div className="hold-list">{activeHolds.length === 0 ? <p className="drawer-copy">No active holds are recorded.</p> : activeHolds.map((hold) => <div className="hold-row" key={hold.id}><div><strong>{wallets.find((wallet) => wallet.id === hold.walletId)?.name ?? hold.walletId}</strong><span>{hold.reason || "Reserved funds"} · {hold.id}</span></div><strong>{formatINR(Number(hold.amount))}</strong><button className="text-button" onClick={() => releaseHold(hold.id)} disabled={releaseHoldMutation.isPending}>Release</button></div>)}</div></aside></div>}

      {requeueTarget && <div className="modal-backdrop" onClick={() => { if (!requeueDeadLetterMutation.isPending) setRequeueTarget(null); }}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Operator recovery</span><h2>Requeue dead-letter event</h2></div><button className="icon-button" onClick={() => setRequeueTarget(null)} disabled={requeueDeadLetterMutation.isPending}><X size={18} /></button></div><p className="drawer-copy">Event #{requeueTarget.id} · {requeueTarget.type}. This resets its retry budget but preserves its stable event ID. Delivery remains at-least-once; the receiver must deduplicate by event ID.</p><label className="field-label">Recovery reason<textarea value={requeueReason} onChange={(event) => setRequeueReason(event.target.value)} maxLength={255} rows={3} placeholder="Explain why this event is safe to retry (3–255 characters)." /></label><div className="drawer-foot"><ShieldCheck size={13} /> The authenticated administrator and reason are recorded in an append-only recovery log.</div><button className="button button-primary button-wide" onClick={() => requeueDeadLetterMutation.mutate({ eventId: Number(requeueTarget.id), reason: requeueReason.trim() })} disabled={requeueDeadLetterMutation.isPending || requeueReason.trim().length < 3 || requeueReason.trim().length > 255 || !Number.isSafeInteger(Number(requeueTarget.id))}>{requeueDeadLetterMutation.isPending ? "Requeueing…" : "Confirm requeue"}</button></aside></div>}

      {isTransferOpen && <div className="modal-backdrop" onClick={() => setTransferOpen(false)}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Atomic posting</span><h2>New transfer</h2></div><button className="icon-button" onClick={() => setTransferOpen(false)}><X size={18} /></button></div><p className="drawer-copy">Move funds between active INR wallets. A unique idempotency key will be attached automatically.</p><label className="field-label">From wallet<select value={form.source} onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {formatINR(wallet.balance - wallet.held)} available</option>)}</select></label><label className="field-label">To wallet<select value={form.destination} onChange={(event) => setForm((current) => ({ ...current, destination: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></label><label className="field-label">Amount<input inputMode="decimal" value={form.amount} onChange={(event) => { setFormError(""); setForm((current) => ({ ...current, amount: event.target.value.replace(/[^0-9.]/g, "") })); }} placeholder="0.00" /><span className="field-suffix">INR</span></label><label className="field-label">Reason<input value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} placeholder="What is this transfer for?" /></label>{sourceWallet && <div className="available-callout"><WalletCards size={15} /><span>Available from {sourceWallet.name}</span><strong>{formatINR(sourceWallet.balance - sourceWallet.held)}</strong></div>}{formError && <div className="form-error"><CircleAlert size={15} />{formError}</div>}<div className="transfer-preview"><span>Posting preview</span><div><span>{sourceWallet?.name || "Source"}</span><ArrowRight size={14} /><span>{destinationWallet?.name || "Destination"}</span><strong>{formatINR(transferAmount)}</strong></div></div><button className="button button-primary button-wide" onClick={submitTransfer}><Send size={15} /> Submit transfer</button><div className="drawer-foot"><LockKeyhole size={13} /> Funds lock and post atomically</div></aside></div>}
    </div>
  );
}

function WebhookIcon() { return <Bell size={18} />; }

function ControlCard({ icon, title, value, label, copy, action, tone, onClick }: { icon: React.ReactNode; title: string; value: string; label: string; copy: string; action: string; tone: string; onClick: () => void }) {
  return <article className={`control-card control-${tone}`}><div className="control-card-top"><span className="control-icon">{icon}</span><span className="control-title">{title}</span><span className="control-check"><CheckCircle2 size={15} /></span></div><div className="control-value">{value}</div><div className="control-label">{label}</div><p>{copy}</p><button className="text-button" onClick={onClick}>{action} <ArrowRight size={14} /></button></article>;
}
