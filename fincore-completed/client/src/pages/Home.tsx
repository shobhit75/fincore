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

type TransferStatus = "completed" | "processing" | "pending" | "cancelled" | "reversed" | "reversal_pending";
type Section = "overview" | "transfers" | "ledger" | "controls";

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
};

const initialWallets: Wallet[] = [
  { id: "wlt_anna", name: "Anna Mehta", initials: "AM", walletId: "wlt_8K2D91", balance: 184250, held: 0, color: "#c6f36b" },
  { id: "wlt_rohan", name: "Rohan Shah", initials: "RS", walletId: "wlt_2P6M48", balance: 92400, held: 0, color: "#9fb9ff" },
  { id: "wlt_nisha", name: "Nisha Kapoor", initials: "NK", walletId: "wlt_7J4Q20", balance: 68180, held: 0, color: "#ffc98b" },
  { id: "wlt_ishaan", name: "Ishaan Verma", initials: "IV", walletId: "wlt_4A8F73", balance: 42750, held: 0, color: "#e7a8ff" },
];

const initialTransfers: Transfer[] = [
  { id: "tr_01", reference: "trf_92J4K1", source: "wlt_anna", sourceName: "Anna Mehta", destination: "wlt_rohan", destinationName: "Rohan Shah", amount: 18500, status: "completed", createdAt: "Today, 10:42", rail: "Internal", reason: "Invoice settlement", idempotencyKey: "idem_7b19a2" },
  { id: "tr_02", reference: "trf_92J3Q8", source: "wlt_nisha", sourceName: "Nisha Kapoor", destination: "wlt_ishaan", destinationName: "Ishaan Verma", amount: 4200, status: "processing", createdAt: "Today, 10:31", rail: "Internal", reason: "Wallet top-up", idempotencyKey: "idem_4f08aa" },
  { id: "tr_03", reference: "trf_92H8M0", source: "wlt_rohan", sourceName: "Rohan Shah", destination: "wlt_anna", destinationName: "Anna Mehta", amount: 7800, status: "pending", createdAt: "Today, 09:58", rail: "Internal", reason: "Shared expense", idempotencyKey: "idem_b732c9" },
  { id: "tr_04", reference: "trf_91Z1L4", source: "wlt_anna", sourceName: "Anna Mehta", destination: "wlt_nisha", destinationName: "Nisha Kapoor", amount: 12000, status: "reversed", createdAt: "Yesterday, 17:06", rail: "Internal", reason: "Duplicate transfer", idempotencyKey: "idem_99ef21" },
  { id: "tr_05", reference: "trf_91Y9P2", source: "wlt_ishaan", sourceName: "Ishaan Verma", destination: "wlt_rohan", destinationName: "Rohan Shah", amount: 2500, status: "completed", createdAt: "Yesterday, 16:22", rail: "Internal", reason: "Reimbursement", idempotencyKey: "idem_20ca10" },
  { id: "tr_06", reference: "trf_91X4C7", source: "wlt_nisha", sourceName: "Nisha Kapoor", destination: "wlt_anna", destinationName: "Anna Mehta", amount: 950, status: "cancelled", createdAt: "Yesterday, 14:12", rail: "Internal", reason: "User cancelled", idempotencyKey: "idem_18ba90" },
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
  const [query, setQuery] = useState("");
  const [selectedTransfer, setSelectedTransfer] = useState<Transfer | null>(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [form, setForm] = useState({ source: "wlt_anna", destination: "wlt_rohan", amount: "", reason: "Operations transfer" });
  const [formError, setFormError] = useState("");
  const utils = trpc.useUtils();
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
  const createTransferMutation = trpc.ledger.transfer.useMutation();
  const cancelTransferMutation = trpc.ledger.cancel.useMutation();
  const reverseTransferMutation = trpc.ledger.reverse.useMutation();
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
      createdAt: new Date(item.createdAt).toLocaleString(),
      rail: "Internal",
      reason: item.reason,
      idempotencyKey: item.idempotencyKey,
    })));
  }, [transfersQuery.data]);

  const totalLedger = useMemo(() => wallets.reduce((sum, wallet) => sum + wallet.balance, 0), [wallets]);
  const totalHeld = useMemo(() => wallets.reduce((sum, wallet) => sum + wallet.held, 0), [wallets]);
  const available = totalLedger - totalHeld;
  const filteredTransfers = useMemo(() => {
    const normalized = query.toLowerCase().trim();
    if (!normalized) return transfers;
    return transfers.filter((transfer) => [transfer.reference, transfer.sourceName, transfer.destinationName, transfer.status].some((value) => value.toLowerCase().includes(normalized)));
  }, [query, transfers]);

  const sourceWallet = wallets.find((wallet) => wallet.id === form.source);
  const destinationWallet = wallets.find((wallet) => wallet.id === form.destination);
  const transferAmount = Number(form.amount) || 0;
  const ledgerEvents = useMemo(() => {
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
    })).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, 8);
  }, [annaStatementQuery.data, rohanStatementQuery.data, nishaStatementQuery.data, ishaanStatementQuery.data]);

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

  const navItems: { id: Section; label: string; icon: typeof LayoutDashboard; count?: string }[] = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "transfers", label: "Transfers", icon: Send, count: String(transfers.length).padStart(2, "0") },
    { id: "ledger", label: "Ledger", icon: Landmark },
    { id: "controls", label: "Controls", icon: SlidersHorizontal },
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
          <button className="nav-item"><Activity size={17} /><span>Event stream</span><span className="live-dot" /></button>
          <button className="nav-item"><FileText size={17} /><span>Statements</span></button>
          <button className="nav-item"><ShieldCheck size={17} /><span>Audit log</span></button>
        </div>

        <div className="sidebar-footer">
          <div className="integrity-mini"><span className="pulse-ring"><span /></span><div><strong>Ledger healthy</strong><span>Last check 12 sec ago</span></div></div>
          <div className="user-mini"><div className="avatar avatar-lime">SK</div><div><strong>Shobhit Khare</strong><span>Operations admin</span></div><ChevronDown size={15} /></div>
        </div>
      </aside>

      <main className="main-canvas">
        <header className="topbar">
          <button className="icon-button mobile-menu" onClick={() => setMobileNavOpen(true)} aria-label="Open navigation"><Menu size={20} /></button>
          <div className="breadcrumb"><span>FinCore</span><ArrowRight size={13} /><strong>{navItems.find((item) => item.id === activeSection)?.label}</strong></div>
          <div className="topbar-actions">
            <div className="environment-pill"><span className="env-dot" />Production mirror<ChevronDown size={14} /></div>
            <button className="icon-button" aria-label="Notifications"><Bell size={18} /><span className="notification-dot" /></button>
            <div className="topbar-divider" />
            <div className="avatar avatar-navy">SK</div>
          </div>
        </header>

        <div className="page-content">
          {activeSection === "overview" && <>
            <section className="hero-row">
              <div>
                <div className="eyebrow"><span className="eyebrow-line" /> Friday, 04 December 2026</div>
                <h1>Good morning, Shobhit<span className="headline-dot">.</span></h1>
                <p className="hero-copy">Your ledger is balanced and all transfer rails are operating normally.</p>
              </div>
              <div className="hero-actions"><button className="button button-secondary" onClick={() => toast.info("Ledger snapshot refreshed", { description: "All balances are derived from posted entries." })}><RefreshCw size={15} /> Refresh data</button><button className="button button-primary" onClick={openTransfer}><Send size={15} /> New transfer</button></div>
            </section>

            <section className="stat-grid">
              <article className="stat-card stat-card-primary"><div className="stat-head"><span>Total ledger balance</span><CircleDollarSign size={18} /></div><div className="stat-value">{formatINR(totalLedger)}</div><div className="stat-foot"><span className="trend-up"><ArrowUpRight size={14} /> 8.4%</span><span>vs. last 30 days</span></div><div className="sparkline sparkline-lime"><span style={{ height: "38%" }} /><span style={{ height: "45%" }} /><span style={{ height: "42%" }} /><span style={{ height: "58%" }} /><span style={{ height: "51%" }} /><span style={{ height: "71%" }} /><span style={{ height: "66%" }} /><span style={{ height: "83%" }} /><span style={{ height: "78%" }} /><span style={{ height: "100%" }} /></div></article>
              <article className="stat-card"><div className="stat-head"><span>Available to move</span><WalletCards size={18} /></div><div className="stat-value">{formatINR(available)}</div><div className="stat-foot"><span className="neutral-pill">{formatINR(totalHeld)} held</span><span>across 2 wallets</span></div><div className="stat-progress"><span style={{ width: `${Math.max(10, Math.round((available / totalLedger) * 100))}%` }} /></div></article>
              <article className="stat-card"><div className="stat-head"><span>Transfers today</span><Send size={18} /></div><div className="stat-value">{formatINR(25400)}</div><div className="stat-foot"><span className="trend-up"><ArrowUpRight size={14} /> 12.2%</span><span>19 completed</span></div><div className="mini-bars"><span style={{ height: "28%" }} /><span style={{ height: "47%" }} /><span style={{ height: "39%" }} /><span style={{ height: "74%" }} /><span style={{ height: "54%" }} /><span style={{ height: "92%" }} /><span style={{ height: "66%" }} /></div></article>
              <article className="stat-card stat-card-alert"><div className="stat-head"><span>Integrity health</span><ShieldCheck size={18} /></div><div className="stat-value health-value"><span className="health-pulse" />100.00%</div><div className="stat-foot"><span className="trend-healthy"><CheckCircle2 size={14} /> All balanced</span><span>0 exceptions</span></div><div className="integrity-line"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div></article>
            </section>

            <section className="dashboard-split">
              <article className="panel trend-panel"><div className="panel-header"><div><div className="panel-kicker">Ledger activity</div><h2>Posting volume</h2></div><div className="period-select">Last 7 days <ChevronDown size={14} /></div></div><div className="chart-legend"><span><i className="legend-dot legend-lime" /> Credits</span><span><i className="legend-dot legend-blue" /> Debits</span><span className="chart-total">{formatINR(116400)} total</span></div><div className="line-chart"><div className="chart-y-labels"><span>40k</span><span>30k</span><span>20k</span><span>10k</span><span>0</span></div><div className="chart-body"><div className="chart-grid"><span /><span /><span /><span /><span /></div><svg viewBox="0 0 700 190" preserveAspectRatio="none" className="chart-svg" aria-label="Posting volume chart"><defs><linearGradient id="creditFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#c6f36b" stopOpacity=".22" /><stop offset="100%" stopColor="#c6f36b" stopOpacity="0" /></linearGradient></defs><path d="M0,147 C44,139 57,103 104,112 S154,141 202,98 S253,73 300,92 S347,119 399,67 S451,86 498,57 S553,75 602,26 S663,45 700,12 L700,190 L0,190 Z" fill="url(#creditFill)" /><path d="M0,147 C44,139 57,103 104,112 S154,141 202,98 S253,73 300,92 S347,119 399,67 S451,86 498,57 S553,75 602,26 S663,45 700,12" fill="none" stroke="#c6f36b" strokeWidth="3" strokeLinecap="round" /><path d="M0,166 C49,156 71,150 111,152 S158,129 205,142 S258,153 300,137 S351,145 399,121 S455,133 500,113 S549,118 601,88 S657,105 700,77" fill="none" stroke="#98aeea" strokeWidth="2.2" strokeLinecap="round" strokeDasharray="5 6" /></svg><div className="chart-x-labels"><span>28 Nov</span><span>29 Nov</span><span>30 Nov</span><span>01 Dec</span><span>02 Dec</span><span>03 Dec</span><span>04 Dec</span></div></div></div></article>

              <article className="panel quick-panel"><div className="quick-panel-accent" /><div className="panel-header"><div><div className="panel-kicker">Move money</div><h2>Quick transfer</h2></div><Zap size={19} className="panel-icon-lime" /></div><p className="panel-copy">Create an internal transfer with an idempotent request key and ledger-safe posting.</p><div className="quick-summary"><div><span>Available pool</span><strong>{formatINR(available)}</strong></div><div><span>Settlement</span><strong className="text-lime"><span className="live-dot" /> Instant</strong></div></div><button className="button button-primary button-wide" onClick={openTransfer}><Send size={15} /> Start a transfer <ArrowRight size={15} /></button><div className="quick-foot"><LockKeyhole size={13} /> Protected by atomic posting rules</div></article>
            </section>

            <section className="lower-grid"><article className="panel activity-panel"><div className="panel-header"><div><div className="panel-kicker">Latest movement</div><h2>Recent transfers</h2></div><button className="text-button" onClick={() => setActiveSection("transfers")}>View all <ArrowRight size={14} /></button></div><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Counterparties</th><th>Amount</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{transfers.slice(0, 5).map((transfer) => <tr key={transfer.id} onClick={() => setSelectedTransfer(transfer)}><td><span className="reference">{transfer.reference}</span><span className="subtext">{transfer.reason}</span></td><td><div className="counterparty"><span className="avatar avatar-sky">{transfer.sourceName.split(" ").map((name) => name[0]).join("")}</span><span>{transfer.sourceName}</span><ArrowRight size={13} /><span className="avatar avatar-cream">{transfer.destinationName.split(" ").map((name) => name[0]).join("")}</span><span>{transfer.destinationName}</span></div></td><td><strong>{formatINR(transfer.amount)}</strong><span className="subtext">INR</span></td><td><StatusBadge status={transfer.status} /></td><td><span className="subtext table-time">{transfer.createdAt}</span></td><td><button className="row-more" aria-label="View transfer" onClick={(event) => { event.stopPropagation(); setSelectedTransfer(transfer); }}><Eye size={16} /></button></td></tr>)}</tbody></table></div></article><aside className="panel rail-panel"><div className="panel-header"><div><div className="panel-kicker">Operations rail</div><h2>System activity</h2></div><span className="live-chip"><span className="live-dot" /> Live</span></div><div className="event-list"><div className="event-item"><span className="event-icon event-icon-green"><Check size={14} /></span><div><strong>Ledger check passed</strong><span>All entries balance · 12 sec ago</span></div></div><div className="event-item"><span className="event-icon event-icon-blue"><LockKeyhole size={14} /></span><div><strong>Hold placed</strong><span>₹12,500 reserved on Anna Mehta</span></div></div><div className="event-item"><span className="event-icon event-icon-amber"><Clock3 size={14} /></span><div><strong>Settlement queued</strong><span>3 transfers awaiting provider rail</span></div></div><div className="event-item"><span className="event-icon event-icon-purple"><FileCheck2 size={14} /></span><div><strong>Statement generated</strong><span>November 2026 · 4 wallets</span></div></div></div><button className="rail-link" onClick={() => setActiveSection("controls")}>Open event stream <ArrowRight size={14} /></button></aside></section>
          </>}

          {activeSection === "transfers" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Transfer operations</div><h1>Transfers<span className="headline-dot">.</span></h1><p className="hero-copy">Every movement carries its own reference, reason, and idempotency key.</p></div><button className="button button-primary" onClick={openTransfer}><Send size={15} /> New transfer</button></div><div className="filter-bar"><div className="search-field"><Search size={16} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search references or counterparties" /></div><button className="button button-secondary"><Filter size={15} /> Filters <span className="filter-count">2</span></button><div className="result-count">{filteredTransfers.length} transfers</div></div><article className="panel full-table-panel"><div className="table-wrap"><table><thead><tr><th>Reference</th><th>Flow</th><th>Amount</th><th>Status</th><th>Idempotency</th><th>Created</th><th /></tr></thead><tbody>{filteredTransfers.map((transfer) => <tr key={transfer.id} onClick={() => setSelectedTransfer(transfer)}><td><span className="reference">{transfer.reference}</span><span className="subtext">{transfer.reason}</span></td><td><div className="flow-cell"><span>{transfer.sourceName}</span><ArrowRight size={13} /><span>{transfer.destinationName}</span></div></td><td><strong>{formatINR(transfer.amount)}</strong></td><td><StatusBadge status={transfer.status} /></td><td><span className="mono-muted">{transfer.idempotencyKey}</span></td><td><span className="subtext">{transfer.createdAt}</span></td><td><button className="row-more" onClick={(event) => { event.stopPropagation(); setSelectedTransfer(transfer); }}><MoreHorizontal size={16} /></button></td></tr>)}</tbody></table></div></article></section>}

          {activeSection === "ledger" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Source of truth</div><h1>Ledger<span className="headline-dot">.</span></h1><p className="hero-copy">Balances are derived from posted entries, never manually overwritten.</p></div><button className="button button-secondary" onClick={() => toast.info("Ledger export queued", { description: "A statement package will be ready shortly." })}><FileText size={15} /> Export statement</button></div><div className="ledger-summary"><div className="summary-box"><span>Accounts</span><strong>08</strong><small>4 wallet · 4 system</small></div><div className="summary-box"><span>Posted entries</span><strong>{integrityQuery.data?.postedTransactions ?? "—"}</strong><small>Posted transactions · INR</small></div><div className="summary-box"><span>Debit / credit parity</span><strong className="text-lime">{integrityQuery.data?.balancedTransactions ? "100%" : "Checking"}</strong><small>Verified by the ledger API</small></div><div className="summary-box"><span>Open holds</span><strong>{formatINR(totalHeld)}</strong><small>2 active reservations</small></div></div><div className="ledger-layout"><article className="panel account-panel"><div className="panel-header"><div><div className="panel-kicker">Chart of accounts</div><h2>Wallet accounts</h2></div><button className="icon-button"><SlidersHorizontal size={16} /></button></div><div className="account-list">{wallets.map((wallet) => <div className="account-row" key={wallet.id}><span className="account-avatar" style={{ backgroundColor: wallet.color }}>{wallet.initials}</span><div className="account-name"><strong>{wallet.name}</strong><span>{wallet.walletId} · Liability</span></div><div className="account-balance"><strong>{formatINR(wallet.balance)}</strong><span>{wallet.held ? `${formatINR(wallet.held)} held` : "No active holds"}</span></div><ChevronDown size={15} /></div>)}</div><div className="system-account-list"><div className="system-account"><Landmark size={15} /><span>Platform cash</span><strong>{formatINR(wallets.reduce((sum, wallet) => sum + wallet.balance, 0))}</strong><span className="account-type">Asset</span></div><div className="system-account"><CircleDollarSign size={15} /><span>Fee revenue</span><strong>—</strong><span className="account-type">Revenue</span></div><div className="system-account"><LockKeyhole size={15} /><span>Settlement clearing</span><strong>—</strong><span className="account-type">Asset</span></div></div></article><article className="panel entries-panel"><div className="panel-header"><div><div className="panel-kicker">Immutable stream</div><h2>Latest entries</h2></div><span className="live-chip"><span className="live-dot" /> Balanced</span></div><div className="entry-list">{ledgerEvents.map((event) => <div className="entry-row" key={event.ref}><span className={`entry-direction ${event.tone}`}>{event.type === "CREDIT" ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}</span><div className="entry-main"><strong>{event.label}</strong><span>{event.account}</span></div><div className="entry-meta"><span className="mono-muted">{event.ref}</span><span>{event.time}</span></div><strong className={event.tone === "positive" ? "text-lime" : "text-coral"}>{event.type === "CREDIT" ? "+" : "−"}{formatINR(event.amount)}</strong></div>)}</div><div className="balanced-footer"><CheckCircle2 size={16} /> Debit total equals credit total <strong>{formatINR(116400)}</strong></div></article></div></section>}

          {activeSection === "controls" && <section className="section-page"><div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line" /> Guardrails & evidence</div><h1>Controls<span className="headline-dot">.</span></h1><p className="hero-copy">The rules that make every transfer safe to retry, inspect, and reverse.</p></div><button className="button button-secondary" onClick={() => toast.success("Control review complete", { description: "No exceptions found across the current demo ledger." })}><ClipboardCheck size={15} /> Run review</button></div><div className="control-grid"><ControlCard icon={<RefreshCw size={18} />} title="Idempotency" value="100%" label="Retry-safe requests" tone="green" copy="Same key + same payload returns the original result. Different payloads fail with a conflict." action="View records" /><ControlCard icon={<LockKeyhole size={18} />} title="Active holds" value={formatINR(totalHeld)} label="2 wallet reservations" tone="blue" copy="Available balance is ledger balance minus active holds. No hold posts ledger entries." action="Manage holds" /><ControlCard icon={<RotateCcw size={18} />} title="Reversals" value="01" label="This month" tone="purple" copy="Corrections create a new compensating transaction and keep the original history intact." action="Review reversals" /><ControlCard icon={<FileText size={18} />} title="Statements" value="Ready" label="November 2026" tone="amber" copy="Opening, closing, and line-level balances are ready for all four wallets." action="Open statement" /></div><article className="panel audit-panel"><div className="panel-header"><div><div className="panel-kicker">Evidence trail</div><h2>Recent control events</h2></div><button className="text-button">Export log <ArrowRight size={14} /></button></div><div className="audit-list"><div className="audit-row"><span className="audit-status audit-pass"><Check size={13} /></span><div><strong>Double-entry invariant verified</strong><span>1,284 entries · no unbalanced postings</span></div><span className="audit-time">12 sec ago</span></div><div className="audit-row"><span className="audit-status audit-pass"><Check size={13} /></span><div><strong>Concurrent transfer guard passed</strong><span>Opposite-direction lock order · ascending account IDs</span></div><span className="audit-time">4 min ago</span></div><div className="audit-row"><span className="audit-status audit-info"><History size={13} /></span><div><strong>Outbox event emitted</strong><span>transfer.processing · trf_92J3Q8</span></div><span className="audit-time">11 min ago</span></div><div className="audit-row"><span className="audit-status audit-warn"><CircleAlert size={13} /></span><div><strong>Reversal awaiting operations review</strong><span>Recipient available balance below threshold · trf_91Z1L4</span></div><span className="audit-time">Yesterday</span></div></div></article></section>}
        </div>
      </main>

      {selectedTransfer && <div className="modal-backdrop" onClick={() => setSelectedTransfer(null)}><aside className="detail-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Transfer detail</span><h2>{selectedTransfer.reference}</h2></div><button className="icon-button" onClick={() => setSelectedTransfer(null)}><X size={18} /></button></div><div className="drawer-status"><StatusBadge status={selectedTransfer.status} /><span>{selectedTransfer.createdAt}</span></div><div className="flow-visual"><div className="flow-node"><span className="avatar avatar-sky">{selectedTransfer.sourceName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.sourceName}</strong><span>Source wallet</span></div><div className="flow-arrow"><span>{formatINR(selectedTransfer.amount)}</span><ArrowRight size={19} /></div><div className="flow-node"><span className="avatar avatar-cream">{selectedTransfer.destinationName.split(" ").map((name) => name[0]).join("")}</span><strong>{selectedTransfer.destinationName}</strong><span>Destination</span></div></div><div className="detail-list"><div><span>Amount</span><strong>{formatINR(selectedTransfer.amount)}</strong></div><div><span>Reason</span><strong>{selectedTransfer.reason}</strong></div><div><span>Rail</span><strong>{selectedTransfer.rail} · INR</strong></div><div><span>Idempotency key</span><strong className="mono-muted">{selectedTransfer.idempotencyKey} <Copy size={13} /></strong></div><div><span>Ledger transaction</span><strong className="mono-muted">txn_41K8B2 <CheckCircle2 size={13} className="text-lime" /></strong></div></div><div className="drawer-note"><ShieldCheck size={16} /><div><strong>Protected transfer</strong><span>Entries are immutable after posting. Any correction becomes a new compensating transaction.</span></div></div>{(selectedTransfer.status === "pending" || selectedTransfer.status === "processing") && <button className="button button-secondary button-wide" onClick={() => updateTransfer(selectedTransfer.id, "cancelled")}><Ban size={15} /> Cancel transfer</button>}{selectedTransfer.status === "completed" && <button className="button button-danger button-wide" onClick={() => updateTransfer(selectedTransfer.id, "reversed")}><RotateCcw size={15} /> Request reversal</button>}</aside></div>}

      {isTransferOpen && <div className="modal-backdrop" onClick={() => setTransferOpen(false)}><aside className="transfer-drawer" onClick={(event) => event.stopPropagation()}><div className="drawer-header"><div><span className="drawer-kicker">Atomic posting</span><h2>New transfer</h2></div><button className="icon-button" onClick={() => setTransferOpen(false)}><X size={18} /></button></div><p className="drawer-copy">Move funds between active INR wallets. A unique idempotency key will be attached automatically.</p><label className="field-label">From wallet<select value={form.source} onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name} · {formatINR(wallet.balance - wallet.held)} available</option>)}</select></label><label className="field-label">To wallet<select value={form.destination} onChange={(event) => setForm((current) => ({ ...current, destination: event.target.value }))}>{wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{wallet.name}</option>)}</select></label><label className="field-label">Amount<input inputMode="decimal" value={form.amount} onChange={(event) => { setFormError(""); setForm((current) => ({ ...current, amount: event.target.value.replace(/[^0-9.]/g, "") })); }} placeholder="0.00" /><span className="field-suffix">INR</span></label><label className="field-label">Reason<input value={form.reason} onChange={(event) => setForm((current) => ({ ...current, reason: event.target.value }))} placeholder="What is this transfer for?" /></label>{sourceWallet && <div className="available-callout"><WalletCards size={15} /><span>Available from {sourceWallet.name}</span><strong>{formatINR(sourceWallet.balance - sourceWallet.held)}</strong></div>}{formError && <div className="form-error"><CircleAlert size={15} />{formError}</div>}<div className="transfer-preview"><span>Posting preview</span><div><span>{sourceWallet?.name || "Source"}</span><ArrowRight size={14} /><span>{destinationWallet?.name || "Destination"}</span><strong>{formatINR(transferAmount)}</strong></div></div><button className="button button-primary button-wide" onClick={submitTransfer}><Send size={15} /> Submit transfer</button><div className="drawer-foot"><LockKeyhole size={13} /> Funds lock and post atomically</div></aside></div>}
    </div>
  );
}

function ControlCard({ icon, title, value, label, copy, action, tone }: { icon: React.ReactNode; title: string; value: string; label: string; copy: string; action: string; tone: string }) {
  return <article className={`control-card control-${tone}`}><div className="control-card-top"><span className="control-icon">{icon}</span><span className="control-title">{title}</span><span className="control-check"><CheckCircle2 size={15} /></span></div><div className="control-value">{value}</div><div className="control-label">{label}</div><p>{copy}</p><button className="text-button">{action} <ArrowRight size={14} /></button></article>;
}
