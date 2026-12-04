import { useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Bell,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Copy,
  CreditCard,
  FileWarning,
  Filter,
  Gauge,
  Inbox,
  LayoutDashboard,
  LifeBuoy,
  MoreHorizontal,
  PanelLeft,
  Play,
  RefreshCcw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Webhook,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";

type View = "Overview" | "Payments" | "Webhooks" | "Refunds" | "Disputes" | "Workers" | "Reconciliation";

type Status = "Succeeded" | "Processing" | "Failed" | "Duplicate" | "Open" | "Review" | "Resolved" | "Mismatch" | "Healthy" | "Delayed";

const nav: { label: View; icon: any; count?: string }[] = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Payments", icon: CreditCard, count: "2,481" },
  { label: "Webhooks", icon: Webhook, count: "3" },
  { label: "Refunds", icon: RotateCcw, count: "18" },
  { label: "Disputes", icon: ShieldAlert, count: "7" },
  { label: "Workers", icon: Activity },
  { label: "Reconciliation", icon: CircleDollarSign, count: "4" },
] as const;

const payments = [
  { id: "pi_3Qx7…93Kd", customer: "Atlas Labs", email: "finance@atlas.io", amount: "$2,480.00", currency: "USD", status: "Succeeded" as Status, provider: "ch_3Qx7…b8N2", time: "2 min ago" },
  { id: "pi_3Qx7…91Lm", customer: "Northstar AI", email: "ops@northstar.ai", amount: "$840.00", currency: "USD", status: "Processing" as Status, provider: "ch_3Qx7…a4P0", time: "4 min ago" },
  { id: "pi_3Qx7…90Bq", customer: "Mosaic Studio", email: "hello@mosaic.studio", amount: "$156.40", currency: "USD", status: "Succeeded" as Status, provider: "ch_3Qx7…6Pq1", time: "7 min ago" },
  { id: "pi_3Qx7…88Fs", customer: "Kite & Co.", email: "payables@kite.co", amount: "$1,200.00", currency: "EUR", status: "Failed" as Status, provider: "ch_3Qx7…2Hk8", time: "11 min ago" },
  { id: "pi_3Qx7…86Tx", customer: "Velvet Commerce", email: "team@velvet.com", amount: "$4,920.00", currency: "USD", status: "Succeeded" as Status, provider: "ch_3Qx7…9Jd4", time: "18 min ago" },
];

const webhooks = [
  { event: "payment_intent.succeeded", id: "evt_1Qx9…A7p", result: "Verified", state: "Processed", attempts: 1, age: "2 min" },
  { event: "charge.refunded", id: "evt_1Qx9…9Fs", result: "Verified", state: "Processed", attempts: 1, age: "9 min" },
  { event: "payment_intent.succeeded", id: "evt_1Qx9…4Lm", result: "Duplicate", state: "Acknowledged", attempts: 2, age: "12 min" },
  { event: "charge.dispute.created", id: "evt_1Qx9…2Kd", result: "Invalid sig", state: "Rejected", attempts: 1, age: "21 min" },
];

const workers = [
  { name: "payment-events", detail: "Verified provider events", health: "Healthy" as Status, processed: "1,842", latency: "410ms", retry: 0 },
  { name: "notifications", detail: "Email + SMS sandbox", health: "Healthy" as Status, processed: "968", latency: "1.2s", retry: 2 },
  { name: "risk-analysis", detail: "Project 5 evaluations", health: "Delayed" as Status, processed: "421", latency: "8.4s", retry: 14 },
  { name: "reconciliation", detail: "Provider comparisons", health: "Healthy" as Status, processed: "36", latency: "2.1s", retry: 0 },
  { name: "webhooks", detail: "Outgoing deliveries", health: "Healthy" as Status, processed: "2,911", latency: "680ms", retry: 3 },
  { name: "statements", detail: "Download generation", health: "Healthy" as Status, processed: "84", latency: "4.8s", retry: 1 },
];

const disputes = [
  { id: "dp_02941", customer: "Mosaic Studio", amount: "$156.40", reason: "Product not received", status: "Open" as Status, age: "2h 14m", evidence: 2 },
  { id: "dp_02938", customer: "Harbor Health", amount: "$920.00", reason: "Fraudulent", status: "Review" as Status, age: "5h 32m", evidence: 4 },
  { id: "dp_02934", customer: "Atlas Labs", amount: "$2,480.00", reason: "Duplicate", status: "Resolved" as Status, age: "1d 03h", evidence: 3 },
];

const exceptions = [
  { ref: "recon_0841", kind: "Amount mismatch", provider: "ch_3Qx7…2Hk8", internal: "$1,200.00", external: "$1,180.00", status: "Mismatch" as Status, created: "Today, 09:42" },
  { ref: "recon_0839", kind: "Missing internally", provider: "ch_3Qx7…4Zp2", internal: "—", external: "$420.00", status: "Open" as Status, created: "Today, 09:18" },
  { ref: "recon_0837", kind: "Duplicate provider", provider: "ch_3Qx7…6Pq1", internal: "$156.40", external: "$156.40 × 2", status: "Review" as Status, created: "Yesterday, 18:24" },
];

function StatusChip({ status }: { status: Status | string }) {
  const tone = status.toLowerCase().replaceAll(" ", "-");
  return <span className={`status-chip ${tone}`}><span className="status-dot" />{status}</span>;
}

function Metric({ label, value, change, icon: Icon, tone = "violet" }: { label: string; value: string; change: string; icon: any; tone?: string }) {
  return <div className="metric-card">
    <div className={`metric-icon ${tone}`}><Icon size={17} /></div>
    <div className="metric-copy"><span>{label}</span><strong>{value}</strong><small className={change.startsWith("+") ? "positive" : change.startsWith("-") ? "negative" : "neutral"}>{change}</small></div>
    <div className="sparkline" aria-hidden="true"><i /><i /><i /><i /><i /><i /><i /></div>
  </div>;
}

function SectionHeading({ eyebrow, title, action }: { eyebrow: string; title: string; action?: string }) {
  return <div className="section-heading"><div><div className="eyebrow">{eyebrow}</div><h2>{title}</h2></div>{action && <button className="ghost-button">{action}<ChevronRight size={14} /></button>}</div>;
}

function ActivityFeed({ items }: { items: { icon: any; tone: string; title: string; detail: string; time: string }[] }) {
  return <div className="activity-feed">{items.map((item, index) => <div className="activity-item" key={`${item.title}-${index}`}><div className={`activity-icon ${item.tone}`}><item.icon size={14} /></div><div><strong>{item.title}</strong><span>{item.detail}</span></div><time>{item.time}</time></div>)}</div>;
}

export default function Home() {
  const [view, setView] = useState<View>("Overview");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<any>(null);
  const [simulations, setSimulations] = useState(0);
  const [filter, setFilter] = useState("All statuses");
  const [activeRange, setActiveRange] = useState("7D");
  const [workerRows, setWorkerRows] = useState(workers);
  const [activity, setActivity] = useState([
    { icon: Check, tone: "lime", title: "Payment settled", detail: "pi_3Qx7…93Kd · $2,480.00", time: "2 min" },
    { icon: Copy, tone: "violet", title: "Duplicate webhook acknowledged", detail: "evt_1Qx9…4Lm · no second posting", time: "12 min" },
    { icon: AlertTriangle, tone: "red", title: "Settlement mismatch raised", detail: "recon_0841 · amount differs", time: "18 min" },
    { icon: RotateCcw, tone: "blue", title: "Refund hold created", detail: "rf_003918 · $156.40", time: "24 min" },
  ]);

  const filteredPayments = useMemo(() => payments.filter((p) => `${p.id} ${p.customer} ${p.provider}`.toLowerCase().includes(query.toLowerCase()) && (filter === "All statuses" || p.status === filter)), [query, filter]);

  const simulate = (label: string) => {
    setSimulations((s) => s + 1);
    setActivity((items) => [{ icon: Zap, tone: "violet", title: `${label} simulated`, detail: "Synthetic sandbox event · audit logged", time: "now" }, ...items].slice(0, 4));
    toast.success(`${label} simulated`, { description: "Synthetic event accepted and added to the activity stream." });
  };
  const retry = (name: string) => {
    setWorkerRows((rows) => rows.map((row) => row.name === name ? { ...row, retry: row.retry + 1, health: "Healthy" as Status } : row));
    setActivity((items) => [{ icon: RefreshCcw, tone: "blue", title: "Manual retry queued", detail: `${name} · audited operator action`, time: "now" }, ...items].slice(0, 4));
    toast.success(`Retry queued for ${name}`, { description: "Manual retry is permissioned and has been audited." });
  };
  const detailAction = selected?.event ? "Replay event" : selected?.kind ? "Resolve exception" : selected?.status === "Open" || selected?.status === "Review" ? "Open review" : selected?.amount ? "Create refund" : "Queue next action";
  const handleDetailAction = () => { const label = detailAction.toLowerCase(); setSelected(null); simulate(label); };

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><span /><span /></div><div><b>FinCore</b><small>OPERATIONS</small></div></div>
      <div className="workspace-switch"><div className="workspace-avatar">AC</div><div><strong>Acme Corp.</strong><span>Production sandbox</span></div><ChevronRight size={14} /></div>
      <div className="nav-label">WORKSPACE</div>
      <nav>{nav.map((item) => <button key={item.label} className={view === item.label ? "nav-item active" : "nav-item"} onClick={() => setView(item.label)}><item.icon size={17} /><span>{item.label}</span>{item.count && <em>{item.count}</em>}</button>)}</nav>
      <div className="sidebar-spacer" />
      <div className="sandbox-card"><div className="live-dot" /><div><strong>Sandbox mode</strong><span>All data is synthetic</span></div><button onClick={() => simulate("Sandbox event")}><Play size={12} /></button></div>
      <button className="nav-item"><LifeBuoy size={17} /><span>Runbooks</span></button>
      <button className="nav-item"><Bell size={17} /><span>Notifications</span><em className="alert-count">3</em></button>
      <div className="user-row"><div className="user-avatar">SK</div><div><strong>Shobhit Khare</strong><span>Operations admin</span></div><MoreHorizontal size={16} /></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="mobile-brand"><PanelLeft size={18} /> FinCore</div><div className="breadcrumb"><span>Operations</span><ChevronRight size={13} /><strong>{view}</strong></div><div className="top-actions"><div className="global-search"><Search size={15} /><input placeholder="Search anything" value={query} onChange={(e) => setQuery(e.target.value)} /><kbd>⌘ K</kbd></div><button className="icon-button"><Bell size={17} /><i /></button><button className="operator-avatar">SK</button></div></header>

      <div className="content-wrap">
        {view === "Overview" && <>
          <div className="page-intro"><div><div className="eyebrow">FRI, 04 DEC 2026 · 11:32 IST</div><h1>Good morning, Shobhit<span>.</span></h1><p>Settlement is clean. Here’s the operational pulse across your sandbox.</p></div><div className="intro-actions"><button className="outline-button" onClick={() => simulate("Payment success")}> <Zap size={15} /> Simulate event</button><button className="primary-button" onClick={() => toast("Export queued", { description: "Your synthetic operations report is being prepared." })}>Export report <ArrowUpRight size={14} /></button></div></div>
          <div className="metrics-grid"><Metric label="Payment volume" value="$184,290.42" change="+12.8% vs last 7d" icon={ArrowUpRight} tone="lime" /><Metric label="Success rate" value="98.72%" change="+0.42% vs last 7d" icon={Gauge} tone="violet" /><Metric label="Refund exposure" value="$6,840.18" change="-8.3% vs last 7d" icon={RotateCcw} tone="blue" /><Metric label="Open disputes" value="7" change="2 need review" icon={ShieldAlert} tone="red" /></div>
          <div className="dashboard-grid"><section className="panel chart-panel"><div className="panel-header"><div><div className="eyebrow">PAYMENT VOLUME</div><h3>Settlement activity</h3></div><div className="range-tabs">{["7D", "30D", "90D"].map((range) => <button key={range} className={activeRange === range ? "selected" : ""} onClick={() => setActiveRange(range)}>{range}</button>)}</div></div><div className="chart-summary"><strong>$184,290.42</strong><span className="positive"><ArrowUpRight size={13} /> 12.8%</span><small>processed volume</small></div><div className="bar-chart">{[42,58,49,76,64,88,72,94,78,100,84,92,68,86,72,96,80,88,78,90,100,86,94,82].map((h, i) => <i key={i} style={{ height: `${h}%` }} className={i > 19 ? "current" : ""} />)}</div><div className="chart-axis"><span>Nov 28</span><span>Nov 30</span><span>Dec 02</span><span>Dec 04</span></div></section><section className="panel health-panel"><div className="panel-header"><div><div className="eyebrow">SYSTEM PULSE</div><h3>Queue health</h3></div><StatusChip status="Healthy" /></div><div className="health-score"><div className="score-ring"><strong>98</strong><span>/100</span></div><div><strong>Everything operational</strong><p>All critical workers are processing within SLA.</p></div></div><div className="queue-mini">{workerRows.slice(0, 4).map((w) => <div key={w.name}><span><i className={`mini-dot ${w.health === "Healthy" ? "lime" : "amber"}`} />{w.name}</span><strong>{w.latency}</strong></div>)}</div><button className="panel-link" onClick={() => setView("Workers")}>Inspect workers <ArrowUpRight size={13} /></button></section></div>
          <div className="lower-grid"><section className="panel table-panel"><div className="panel-header"><div><div className="eyebrow">RECENT ACTIVITY</div><h3>Payment intents</h3></div><button className="ghost-button" onClick={() => setView("Payments")}>View all <ChevronRight size={14} /></button></div><div className="table-wrap"><table><thead><tr><th>Intent</th><th>Customer</th><th>Amount</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{payments.slice(0, 4).map((p) => <tr key={p.id} onClick={() => setSelected(p)}><td><code>{p.id}</code><small>{p.provider}</small></td><td><strong>{p.customer}</strong><small>{p.email}</small></td><td><strong>{p.amount}</strong><small>{p.currency}</small></td><td><StatusChip status={p.status} /></td><td className="muted">{p.time}</td><td><ChevronRight size={14} className="row-chevron" /></td></tr>)}</tbody></table></div></section><section className="panel activity-panel"><div className="panel-header"><div><div className="eyebrow">LIVE STREAM</div><h3>Operator activity</h3></div><span className="streaming"><i /> Live</span></div><ActivityFeed items={activity} /><button className="panel-link" onClick={() => toast("Audit log opened", { description: `${activity.length + simulations} recent operator events in this sandbox.` })}>Open audit log <ArrowUpRight size={13} /></button></section></div>
        </>}

        {view === "Payments" && <><div className="page-intro compact"><div><div className="eyebrow">PAYMENT INTENTS · 2,481 TOTAL</div><h1>Payments</h1><p>Trace every intent from creation to settlement.</p></div><button className="primary-button" onClick={() => simulate("Payment intent")}> <CreditCard size={14} /> Create synthetic intent</button></div><section className="panel table-panel full"><div className="filter-row"><div className="table-search"><Search size={15} /><input placeholder="Search by intent, customer, provider ref" value={query} onChange={(e) => setQuery(e.target.value)} /></div><select value={filter} onChange={(e) => setFilter(e.target.value)}><option>All statuses</option><option>Succeeded</option><option>Processing</option><option>Failed</option></select><button className="outline-button" onClick={() => toast("Filters ready", { description: "Status, currency, provider, and age filters are available in the full API." })}><Filter size={14} /> More filters</button></div><div className="table-wrap"><table><thead><tr><th>Intent</th><th>Customer</th><th>Amount</th><th>Status</th><th>Provider reference</th><th>Created</th><th /></tr></thead><tbody>{filteredPayments.map((p) => <tr key={p.id} onClick={() => setSelected(p)}><td><code>{p.id}</code></td><td><strong>{p.customer}</strong><small>{p.email}</small></td><td><strong>{p.amount}</strong><small>{p.currency}</small></td><td><StatusChip status={p.status} /></td><td><code>{p.provider}</code></td><td className="muted">{p.time}</td><td><ChevronRight size={14} className="row-chevron" /></td></tr>)}</tbody></table></div></section></>}

        {view === "Webhooks" && <WorkspaceView eyebrow="WEBHOOK INBOX · SIGNATURES + IDEMPOTENCY" title="Provider webhooks" subtitle="Verified events, deduplicated before they touch the ledger." action="Replay synthetic event" onAction={() => simulate("Webhook")}><section className="panel table-panel full"><div className="filter-row"><div className="inbox-summary"><span className="summary-pill lime"><Check size={13} /> 2,476 verified</span><span className="summary-pill violet"><Copy size={13} /> 3 duplicates</span><span className="summary-pill red"><X size={13} /> 1 rejected</span></div><button className="outline-button" onClick={() => toast("Inbox filtered", { description: "Showing verified, duplicate, and rejected provider events." })}><Filter size={14} /> Filter inbox</button></div><div className="table-wrap"><table><thead><tr><th>Event</th><th>Event ID</th><th>Signature</th><th>Processing</th><th>Attempts</th><th>Age</th><th /></tr></thead><tbody>{webhooks.map((w) => <tr key={w.id} onClick={() => setSelected(w)}><td><strong>{w.event}</strong><small>Stripe sandbox</small></td><td><code>{w.id}</code></td><td><StatusChip status={w.result} /></td><td><StatusChip status={w.state === "Rejected" ? "Failed" : w.state === "Acknowledged" ? "Duplicate" : "Succeeded"} /></td><td className="mono">{w.attempts}</td><td className="muted">{w.age}</td><td><ChevronRight size={14} className="row-chevron" /></td></tr>)}</tbody></table></div></section></WorkspaceView>}

        {view === "Refunds" && <WorkspaceView eyebrow="REFUND OPERATIONS · HOLDS + IDEMPOTENCY" title="Refunds" subtitle="Keep every refund within the original payment and available balance." action="Create refund" onAction={() => simulate("Refund")}><div className="feature-grid"><section className="panel policy-panel"><div className="eyebrow">REFUND GUARDRAILS</div><h3>Safe by construction</h3><p>Total refunds never exceed the original payment. Funds are held while the provider processes, and every request carries an idempotency key.</p><div className="guardrail"><Check size={14} /><span>Available balance checked before submit</span></div><div className="guardrail"><Check size={14} /><span>Ledger posting waits for provider result</span></div><div className="guardrail"><Check size={14} /><span>Duplicate requests resolve to one outcome</span></div></section><section className="panel table-panel"><div className="panel-header"><div><div className="eyebrow">RECENT REFUNDS</div><h3>Provider processing</h3></div><StatusChip status="Healthy" /></div><div className="refund-list">{payments.slice(0, 4).map((p, i) => <div className="refund-row" key={p.id}><div className="refund-icon"><RotateCcw size={15} /></div><div><strong>{p.customer}</strong><span>{i === 1 ? "Awaiting provider" : "Top-up refund"} · {p.id}</span></div><strong className="refund-amount">{i === 1 ? "$120.00" : i === 2 ? "$156.40" : "—"}</strong><StatusChip status={i === 1 ? "Processing" : i === 2 ? "Succeeded" : "Healthy"} /></div>)}</div></section></div></WorkspaceView>}

        {view === "Disputes" && <WorkspaceView eyebrow="DISPUTE DESK · 7 OPEN · 3 PRIORITY CASES" title="Disputes" subtitle="Review evidence, preserve a complete timeline, and decide with confidence." action="Open review queue" onAction={() => toast("Review queue opened", { description: "Two disputes are waiting for an operator decision." })}><div className="dispute-grid">{disputes.map((d) => <button className="dispute-card" key={d.id} onClick={() => setSelected(d)}><div className="card-top"><code>{d.id}</code><StatusChip status={d.status} /></div><h3>{d.customer}</h3><p>{d.reason}</p><div className="dispute-meta"><strong>{d.amount}</strong><span><FileWarning size={13} /> {d.evidence} evidence files</span><span><Clock3 size={13} /> {d.age}</span></div><div className="card-arrow"><ArrowUpRight size={15} /></div></button>)}</div></WorkspaceView>}

        {view === "Workers" && <WorkspaceView eyebrow="WORKERS + OUTBOX · 6 QUEUES" title="Worker health" subtitle="Idempotent jobs, safe retries, and no silent failures." action="Run failure simulation" onAction={() => simulate("Worker failure")}><div className="worker-grid">{workerRows.map((w) => <section className="panel worker-card" key={w.name}><div className="worker-card-head"><div className="queue-icon"><Activity size={16} /></div><StatusChip status={w.health} /></div><h3>{w.name}</h3><p>{w.detail}</p><div className="worker-stats"><div><span>Processed</span><strong>{w.processed}</strong></div><div><span>Latency</span><strong>{w.latency}</strong></div><div><span>Retries</span><strong className={w.retry > 5 ? "warn" : ""}>{w.retry}</strong></div></div><div className="worker-actions"><button onClick={() => retry(w.name)}><RefreshCcw size={13} /> Manual retry</button><button><MoreHorizontal size={14} /></button></div></section>)}</div></WorkspaceView>}

        {view === "Reconciliation" && <WorkspaceView eyebrow="RECONCILIATION · LAST RUN 11:20 IST · 04 DEC" title="Settlement exceptions" subtitle="Compare provider records to internal postings before they become financial drift." action="Run reconciliation" onAction={() => simulate("Reconciliation run")}><><div className="recon-summary"><div><span>Records compared</span><strong>2,481</strong><small>across 3 providers</small></div><div><span>Matched</span><strong className="positive">2,477</strong><small>99.84% clean</small></div><div><span>Exceptions</span><strong className="negative">4</strong><small>need operator review</small></div><div><span>Last run</span><strong>11:20</strong><small>04 Dec 2026</small></div></div><section className="panel table-panel full"><div className="filter-row"><div className="inbox-summary"><span className="summary-pill red"><AlertTriangle size={13} /> 4 exceptions</span><span className="summary-pill violet"><Clock3 size={13} /> 1 awaiting replay</span></div><button className="outline-button" onClick={() => toast("Exceptions filtered", { description: "Showing unresolved settlement mismatches." })}><Filter size={14} /> Filter exceptions</button></div><div className="table-wrap"><table><thead><tr><th>Exception</th><th>Provider ref</th><th>Internal</th><th>Provider</th><th>Status</th><th>Raised</th><th /></tr></thead><tbody>{exceptions.map((e) => <tr key={e.ref} onClick={() => setSelected(e)}><td><strong>{e.kind}</strong><small><code>{e.ref}</code></small></td><td><code>{e.provider}</code></td><td className="mono">{e.internal}</td><td className="mono">{e.external}</td><td><StatusChip status={e.status} /></td><td className="muted">{e.created}</td><td><ChevronRight size={14} className="row-chevron" /></td></tr>)}</tbody></table></div></section></></WorkspaceView>}
      </div>
    </main>

    {selected && <div className="drawer-backdrop" onClick={() => setSelected(null)}><aside className="detail-drawer" onClick={(e) => e.stopPropagation()}><div className="drawer-header"><div><div className="eyebrow">DETAIL VIEW</div><h2>{selected.customer || selected.event || selected.kind || selected.name}</h2></div><button className="icon-button" onClick={() => setSelected(null)}><X size={17} /></button></div><div className="drawer-hero"><div className="drawer-symbol"><Sparkles size={20} /></div><div><strong>{selected.id || selected.ref || "synthetic_record"}</strong><span>Sandbox record · audit trail enabled</span></div></div><div className="drawer-fields">{Object.entries(selected).filter(([key]) => !["customer", "event", "kind", "id"].includes(key)).map(([key, value]) => <div key={key}><span>{key.replaceAll("_", " ")}</span><strong>{String(value)}</strong></div>)}</div><div className="drawer-timeline"><div className="eyebrow">AUDIT TRAIL</div><div className="timeline-item"><i className="lime" /><div><strong>Record received</strong><span>System event · 2 minutes ago</span></div></div><div className="timeline-item"><i className="violet" /><div><strong>Validation passed</strong><span>Signature and idempotency checks complete</span></div></div><div className="timeline-item"><i className="muted-dot" /><div><strong>Awaiting operator action</strong><span>Review the next safe step</span></div></div></div><button className="primary-button drawer-action" onClick={handleDetailAction}>{detailAction} <ArrowUpRight size={14} /></button></aside></div>}
  </div>;
}

function WorkspaceView({ eyebrow, title, subtitle, action, onAction, children }: { eyebrow: string; title: string; subtitle: string; action: string; onAction: () => void; children: React.ReactNode }) {
  return <><div className="page-intro compact"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{subtitle}</p></div><button className="primary-button" onClick={onAction}><Zap size={14} /> {action}</button></div>{children}</>;
}
