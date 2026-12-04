import { useMemo, useState, type ElementType } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  Calculator,
  Check,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Database,
  Download,
  FileBarChart,
  Filter,
  Gauge,
  Info,
  LayoutDashboard,
  Menu,
  RefreshCw,
  Search,
  Server,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import {
  addDecimals,
  alertsSeed,
  assessmentsSeed,
  calculateFee,
  calculateInterest,
  calculateReconciliation,
  calculateStatement,
  evaluateRisk,
  formatMoney,
  percent,
  reconciliationRows,
  signalMeta,
  velocitySeries,
  volumeSeries,
  type Alert,
  type AlertStatus,
  type Assessment,
  type RiskBand,
  type Signals,
} from "@/lib/analytics";
import { cn } from "@/lib/utils";

 type View = "overview" | "assessments" | "alerts" | "calculators" | "reports" | "system";
 type CalcMode = "fee" | "interest" | "statement" | "reconciliation";

const navItems: Array<{ id: View; label: string; description: string; icon: ElementType }> = [
  { id: "overview", label: "Overview", description: "Risk posture", icon: LayoutDashboard },
  { id: "assessments", label: "Assessments", description: "Evaluate transfers", icon: ShieldCheck },
  { id: "alerts", label: "Alerts", description: "Review queue", icon: Bell },
  { id: "calculators", label: "Calculators", description: "Precision-safe math", icon: Calculator },
  { id: "reports", label: "Reports", description: "Velocity & volume", icon: FileBarChart },
];

const viewCopy: Record<View, { eyebrow: string; title: string; body: string }> = {
  overview: { eyebrow: "Operations / daily signal", title: "Risk posture, without the noise.", body: "A clear read on today’s transfer signals, alert load, and reconciliation health." },
  assessments: { eyebrow: "Decision support / risk engine", title: "Review the signals behind every decision.", body: "Score a transfer against the current rule version and keep the reason trail visible." },
  alerts: { eyebrow: "Operations / review queue", title: "Resolve what needs a human eye.", body: "Medium and high signals become explainable work items. No alert action changes the ledger." },
  calculators: { eyebrow: "Finance / controlled calculations", title: "Calculate a result with precision.", body: "Documented formulas, string-safe money values, and clear assumptions at the point of use." },
  reports: { eyebrow: "Analytics / controlled views", title: "See the shape of activity.", body: "Velocity, volume, and reconciliation reporting built for operational questions." },
  system: { eyebrow: "Runtime / service boundary", title: "Know when analytics is ready.", body: "Service health, data freshness, evaluation retries, and read-only guarantees in one place." },
};

const riskColor: Record<RiskBand, string> = { low: "#42a77a", medium: "#d69b42", high: "#da6658" };
const statusLabel: Record<AlertStatus, string> = { open: "Open", in_review: "In review", resolved: "Resolved" };

function IconButton({ label, children, onClick }: { label: string; children: React.ReactNode; onClick?: () => void }) {
  return <button className="icon-button" aria-label={label} title={label} onClick={onClick}>{children}</button>;
}

function StatusPill({ tone, children }: { tone: "green" | "amber" | "red" | "blue" | "gray"; children: React.ReactNode }) {
  return <span className={cn("status-pill", `status-${tone}`)}><span className="status-dot" />{children}</span>;
}

function RiskBadge({ band }: { band: RiskBand }) {
  return <span className={cn("risk-badge", `risk-${band}`)}>{band}</span>;
}

function MetricCard({ label, value, detail, trend, tone = "default", icon: Icon }: { label: string; value: string; detail: string; trend?: string; tone?: "default" | "lime" | "amber" | "coral"; icon: ElementType }) {
  return <div className={cn("metric-card", `metric-${tone}`)}>
    <div className="metric-top"><span className="eyebrow">{label}</span><span className="metric-icon"><Icon size={16} strokeWidth={1.8} /></span></div>
    <div className="metric-value">{value}</div>
    <div className="metric-foot"><span>{detail}</span>{trend && <span className="metric-trend">{trend}</span>}</div>
  </div>;
}

function SignalMeter({ label, value, weight, description }: { label: string; value: number; weight: number; description?: string }) {
  return <div className="signal-row">
    <div className="signal-label"><span>{label}</span><strong>{percent(value)}</strong></div>
    <div className="meter-track"><span className="meter-fill" style={{ width: `${value * 100}%` }} /></div>
    <div className="signal-meta"><span>Weight {Math.round(weight * 100)}%</span>{description && <span>{description}</span>}</div>
  </div>;
}

function ScoreRing({ score, band }: { score: number; band: RiskBand }) {
  return <div className="score-ring-wrap">
    <div className="score-ring" style={{ background: `conic-gradient(${riskColor[band]} ${score * 100}%, #e8edf1 0)` }}>
      <div className="score-ring-inner"><span className="eyebrow">Risk score</span><strong>{score.toFixed(2)}</strong><RiskBadge band={band} /></div>
    </div>
  </div>;
}

function SectionHeader({ eyebrow, title, action, onAction }: { eyebrow?: string; title: string; action?: string; onAction?: () => void }) {
  return <div className="section-header">
    <div>{eyebrow && <div className="eyebrow">{eyebrow}</div>}<h2>{title}</h2></div>
    {action && <button className="text-action" onClick={onAction}>{action}<ChevronRight size={15} /></button>}
  </div>;
}

function ReadOnlyNote({ compact = false }: { compact?: boolean }) {
  return <div className={cn("readonly-note", compact && "readonly-note-compact")}><ShieldCheck size={16} /><span><strong>Read-only boundary.</strong> Analytics never posts, edits, or deletes ledger records.</span></div>;
}

function Overview({ assessments, alerts, onNavigate }: { assessments: Assessment[]; alerts: Alert[]; onNavigate: (view: View) => void }) {
  const highRisk = assessments.filter(item => item.band === "high").length;
  const mediumRisk = assessments.filter(item => item.band === "medium").length;
  const openAlerts = alerts.filter(item => item.status !== "resolved").length;
  const activity = assessments.slice(0, 4);
  const distribution = [{ name: "Low", value: assessments.filter(item => item.band === "low").length }, { name: "Medium", value: mediumRisk }, { name: "High", value: highRisk }];

  return <div className="view-stack">
    <ReadOnlyNote />
    <div className="metric-grid">
      <MetricCard label="Transfers assessed" value="1,284" detail="Last 24 hours" trend="+8.4%" tone="lime" icon={Activity} />
      <MetricCard label="Open alerts" value={String(openAlerts).padStart(2, "0")} detail="2 require review today" trend="-12.0%" icon={Bell} />
      <MetricCard label="Risk exposure" value={`${highRisk + mediumRisk}`} detail="Medium + high bands" trend="+2 since 08:00" tone="amber" icon={Gauge} />
      <MetricCard label="Reconciliation" value="99.8%" detail="Last batch · 2.4s" trend="Healthy" tone="lime" icon={CheckCircle2} />
    </div>

    <div className="dashboard-grid dashboard-grid-primary">
      <section className="panel hero-panel">
        <div className="panel-heading"><div><div className="eyebrow">Today / score distribution</div><h2>Signal load is contained.</h2><p className="muted">Most assessed transfers are staying below the medium-risk threshold.</p></div><StatusPill tone="green">Within operating range</StatusPill></div>
        <div className="hero-chart-row">
          <div className="distribution-chart"><div className="chart-legend"><span><i className="legend-swatch legend-low" />Low</span><span><i className="legend-swatch legend-medium" />Medium</span><span><i className="legend-swatch legend-high" />High</span></div><div className="bar-distribution">{distribution.map(item => <div key={item.name} className="distribution-col"><div className="distribution-count">{item.value}</div><div className={cn("distribution-bar", `bar-${item.name.toLowerCase()}`)} style={{ height: `${Math.max(18, item.value / Math.max(...distribution.map(item => item.value), 1) * 130)}px` }} /><span>{item.name}</span></div>)}</div></div>
          <div className="hero-callout"><div className="hero-callout-icon"><Sparkles size={19} /></div><div><div className="eyebrow">Rule version</div><strong>RV-2026.12</strong><p>Weighted signals are tuned for review, not proof of fraud.</p></div></div>
        </div>
        <div className="panel-footer"><span className="mono">SOURCE / controlled transfer view</span><span className="freshness"><span className="pulse-dot" />Updated 42 sec ago</span></div>
      </section>

      <section className="panel health-panel">
        <div className="panel-heading"><div><div className="eyebrow">Service health</div><h2>Ready for work.</h2></div><IconButton label="Refresh service health" onClick={() => toast.success("Health snapshot refreshed") }><RefreshCw size={16} /></IconButton></div>
        <div className="health-list">
          <div className="health-row"><span className="health-icon health-ok"><Server size={15} /></span><span><strong>Analytics API</strong><small>Available · p95 112ms</small></span><StatusPill tone="green">Online</StatusPill></div>
          <div className="health-row"><span className="health-icon health-ok"><Database size={15} /></span><span><strong>Controlled views</strong><small>Fresh through 11:44 UTC</small></span><StatusPill tone="green">Fresh</StatusPill></div>
          <div className="health-row"><span className="health-icon health-warn"><Clock3 size={15} /></span><span><strong>Evaluation queue</strong><small>3 retries in the last hour</small></span><StatusPill tone="amber">Monitor</StatusPill></div>
        </div>
        <button className="panel-link" onClick={() => onNavigate("system")}>Open system status <ChevronRight size={15} /></button>
      </section>
    </div>

    <div className="dashboard-grid dashboard-grid-lower">
      <section className="panel table-panel">
        <div className="panel-heading"><div><div className="eyebrow">Recent assessments</div><h2>Latest decision trail</h2></div><button className="text-action" onClick={() => onNavigate("assessments")}>View all <ChevronRight size={15} /></button></div>
        <AssessmentTable assessments={activity} compact onSelect={() => onNavigate("assessments")} />
      </section>
      <section className="panel alert-panel">
        <div className="panel-heading"><div><div className="eyebrow">Review queue</div><h2>Needs attention</h2></div><span className="queue-count">{openAlerts}</span></div>
        <div className="mini-alert-list">{alerts.filter(item => item.status !== "resolved").slice(0, 3).map(alert => <button key={alert.id} className="mini-alert" onClick={() => onNavigate("alerts")}><span className={cn("mini-alert-accent", `accent-${alert.severity}`)} /><span className="mini-alert-copy"><strong>{alert.customer}</strong><small>{alert.id} · {alert.createdAt}</small></span><span className="mini-alert-score">{alert.score.toFixed(2)}</span><ChevronRight size={15} /></button>)}</div>
        <button className="panel-link" onClick={() => onNavigate("alerts")}>Review alert queue <ChevronRight size={15} /></button>
      </section>
    </div>
  </div>;
}

function AssessmentTable({ assessments, compact = false, onSelect }: { assessments: Assessment[]; compact?: boolean; onSelect?: (assessment: Assessment) => void }) {
  return <div className="data-table-wrap"><table className="data-table"><thead><tr><th>Assessment</th><th>Customer / transfer</th><th>Score</th><th>Band</th><th>Status</th><th>Created</th></tr></thead><tbody>{assessments.map(item => <tr key={item.id} onClick={() => onSelect?.(item)} className={onSelect ? "row-clickable" : ""}><td><span className="mono strong">{item.id}</span></td><td><span className="table-primary">{item.customer}</span><span className="table-secondary mono">{item.transferId} · {formatMoney(item.amount)}</span></td><td><span className="score-text" style={{ color: riskColor[item.band] }}>{item.score.toFixed(2)}</span></td><td><RiskBadge band={item.band} /></td><td><StatusPill tone={item.status === "resolved" ? "gray" : item.status === "in_review" ? "amber" : "blue"}>{statusLabel[item.status]}</StatusPill></td><td className="muted table-time">{item.createdAt}</td></tr>)}</tbody></table>{compact && <div className="table-footnote"><Info size={14} />Showing the latest {assessments.length} assessments from the synthetic read-only fixture.</div>}</div>;
}

function AssessmentDetail({ assessment, onClose }: { assessment: Assessment; onClose: () => void }) {
  return <aside className="detail-drawer"><div className="drawer-heading"><div><div className="eyebrow">Assessment detail</div><h3>{assessment.id}</h3></div><IconButton label="Close assessment detail" onClick={onClose}><X size={17} /></IconButton></div><div className="drawer-score"><ScoreRing score={assessment.score} band={assessment.band} /><div><div className="eyebrow">Transfer</div><strong className="mono">{assessment.transferId}</strong><p>{assessment.customer}<br />{formatMoney(assessment.amount)} {assessment.currency}</p></div></div><div className="drawer-section"><div className="drawer-label">Why this score</div>{assessment.reasons.map(reason => <div className="reason-row" key={reason}><span className="reason-check"><Check size={13} /></span><span>{reason}</span></div>)}</div><div className="drawer-section"><div className="drawer-label">Signal mix</div>{signalMeta.map(item => <SignalMeter key={item.key} label={item.label} value={assessment.signals[item.key]} weight={item.weight} />)}</div><div className="drawer-meta"><span>Rule version <strong className="mono">{assessment.ruleVersion}</strong></span><span>Created {assessment.createdAt}</span></div><ReadOnlyNote compact /></aside>;
}

function AssessmentsView({ assessments, onAdd }: { assessments: Assessment[]; onAdd: (assessment: Assessment) => void }) {
  const [selected, setSelected] = useState<Assessment | null>(null);
  const [customer, setCustomer] = useState("Atlas Commerce");
  const [transferId, setTransferId] = useState("TR-901889");
  const [amount, setAmount] = useState("4250.00");
  const [signals, setSignals] = useState<Signals>({ velocity: 0.8, amountAnomaly: 0.6, beneficiaryRisk: 0.5, failureFrequency: 0.2, timingAnomaly: 0 });
  const result = evaluateRisk(signals);

  const evaluate = () => {
    const newAssessment: Assessment = { id: `RA-${20482 + assessments.length}`, transferId, customer, amount, currency: "USD", band: result.band, score: result.score, signals, reasons: result.reasons, ruleVersion: result.ruleVersion, createdAt: "just now", status: result.band === "low" ? "resolved" : "open" };
    onAdd(newAssessment);
    setSelected(newAssessment);
    toast.success(result.band === "low" ? "Assessment saved as low risk" : "Assessment saved; alert added to review queue", { description: `${newAssessment.id} · ${result.score.toFixed(2)} ${result.band}` });
  };

  return <div className="view-stack"><div className="split-workspace"><section className="panel assessment-builder"><div className="panel-heading"><div><div className="eyebrow">Evaluate a transfer</div><h2>Explain the score before it travels.</h2><p className="muted">Adjust the five normalized signals. The assessment is derived only; the ledger stays untouched.</p></div><span className="rule-chip"><Sparkles size={14} />{result.ruleVersion}</span></div><div className="form-grid form-grid-two"><label><span>Customer</span><input value={customer} onChange={event => setCustomer(event.target.value)} /></label><label><span>Transfer ID</span><input className="mono" value={transferId} onChange={event => setTransferId(event.target.value)} /></label><label><span>Amount (USD)</span><input className="mono" value={amount} onChange={event => setAmount(event.target.value)} /></label><label><span>Source</span><div className="readonly-field"><Database size={14} />Controlled transfer view</div></label></div><div className="signal-editor">{signalMeta.map(item => <div className="signal-editor-row" key={item.key}><div className="signal-editor-title"><span><b>{item.short}</b>{item.label}</span><strong>{percent(signals[item.key])}</strong></div><input type="range" min="0" max="1" step="0.05" value={signals[item.key]} onChange={event => setSignals(prev => ({ ...prev, [item.key]: Number(event.target.value) }))} /><div className="signal-editor-help">{item.description}<span>Weight {Math.round(item.weight * 100)}%</span></div></div>)}</div><div className="assessment-actions"><div className="helper-line"><Info size={15} />Medium and high bands create an alert with reasons and rule version.</div><button className="primary-button" onClick={evaluate}><ShieldCheck size={16} />Evaluate transfer</button></div></section><section className="panel live-result"><div className="eyebrow">Live result</div><div className="result-top"><ScoreRing score={result.score} band={result.band} /><div><h2>{result.band === "low" ? "Low signal" : result.band === "medium" ? "Review recommended" : "High signal"}</h2><p className="muted">{result.score.toFixed(2)} weighted score across five signals.</p></div></div><div className="formula-box"><span className="mono">R = 0.30V + 0.25A + 0.20B + 0.15F + 0.10T</span><span className="formula-result">{result.score.toFixed(2)}</span></div><div className="result-reasons"><div className="drawer-label">Top reasons</div>{result.reasons.map(reason => <div className="reason-row" key={reason}><span className="reason-check"><Check size={13} /></span><span>{reason}</span></div>)}</div><div className="result-boundary"><AlertTriangle size={16} /><span>A high score is a review signal, not proof of fraud.</span></div></section></div><section className="panel"><div className="panel-heading"><div><div className="eyebrow">Assessment history</div><h2>Recent evaluations</h2></div><span className="mono muted">{assessments.length} records</span></div><AssessmentTable assessments={assessments} onSelect={setSelected} /></section>{selected && <AssessmentDetail assessment={selected} onClose={() => setSelected(null)} />}</div>;
}

function AlertsView({ alerts, onStatusChange }: { alerts: Alert[]; onStatusChange: (id: string, status: AlertStatus) => void }) {
  const [severity, setSeverity] = useState<"all" | RiskBand>("all");
  const [status, setStatus] = useState<"all" | AlertStatus>("all");
  const [selected, setSelected] = useState<Alert | null>(null);
  const filtered = alerts.filter(item => (severity === "all" || item.severity === severity) && (status === "all" || item.status === status));
  const counts = { all: alerts.length, open: alerts.filter(item => item.status === "open").length, in_review: alerts.filter(item => item.status === "in_review").length, resolved: alerts.filter(item => item.status === "resolved").length };
  return <div className="view-stack"><ReadOnlyNote /><div className="subnav-row"><div className="filter-tabs"><button className={severity === "all" ? "active" : ""} onClick={() => setSeverity("all")}>All <span>{counts.all}</span></button><button className={severity === "high" ? "active" : ""} onClick={() => setSeverity("high")}>High <span>{alerts.filter(item => item.severity === "high").length}</span></button><button className={severity === "medium" ? "active" : ""} onClick={() => setSeverity("medium")}>Medium <span>{alerts.filter(item => item.severity === "medium").length}</span></button></div><div className="inline-filters"><SlidersHorizontal size={15} /><select value={status} onChange={event => setStatus(event.target.value as typeof status)}><option value="all">All statuses</option><option value="open">Open · {counts.open}</option><option value="in_review">In review · {counts.in_review}</option><option value="resolved">Resolved · {counts.resolved}</option></select></div></div><div className="alert-list">{filtered.map(alert => <div className={cn("alert-card", selected?.id === alert.id && "alert-card-selected")} key={alert.id} onClick={() => setSelected(alert)}><div className={cn("alert-severity-line", `line-${alert.severity}`)} /><div className="alert-card-main"><div className="alert-card-top"><RiskBadge band={alert.severity} /><span className="mono muted">{alert.id}</span><span className="muted">{alert.createdAt}</span><span className="alert-card-score">{alert.score.toFixed(2)}</span></div><h3>{alert.customer} <span className="mono muted">· {alert.transferId}</span></h3><div className="alert-reasons">{alert.reasons.slice(0, 2).map(reason => <span key={reason}><Check size={13} />{reason}</span>)}</div></div><div className="alert-card-side"><StatusPill tone={alert.status === "resolved" ? "gray" : alert.status === "in_review" ? "amber" : "blue"}>{statusLabel[alert.status]}</StatusPill><ChevronRight size={17} /></div></div>)}{filtered.length === 0 && <div className="empty-state"><Filter size={24} /><h3>No alerts match this view</h3><p>Try a broader severity or status filter.</p></div>}</div><div className="alert-detail-strip"><div><div className="eyebrow">Queue guidance</div><strong>Human review is the action layer.</strong><p className="muted">Resolve an alert here for the review queue only. Ledger posting remains handled by another service.</p></div><div className="queue-summary"><span><b>{counts.open}</b> open</span><span><b>{counts.in_review}</b> in review</span><span><b>{counts.resolved}</b> resolved</span></div></div>{selected && <div className="modal-backdrop" onClick={() => setSelected(null)}><div className="alert-modal" onClick={event => event.stopPropagation()}><div className="drawer-heading"><div><div className="eyebrow">Alert review</div><h3>{selected.id}</h3></div><IconButton label="Close alert" onClick={() => setSelected(null)}><X size={17} /></IconButton></div><div className="modal-alert-head"><RiskBadge band={selected.severity} /><strong>{selected.customer}</strong><span className="mono muted">{selected.transferId}</span><span className="modal-score">{selected.score.toFixed(2)}</span></div><div className="drawer-section"><div className="drawer-label">Reasons recorded</div>{selected.reasons.map(reason => <div className="reason-row" key={reason}><span className="reason-check"><Check size={13} /></span><span>{reason}</span></div>)}</div><div className="drawer-section"><div className="drawer-label">Update review status</div><div className="status-actions"><button className={selected.status === "open" ? "selected" : ""} onClick={() => { onStatusChange(selected.id, "open"); setSelected({ ...selected, status: "open" }); toast.success("Alert returned to open queue"); }}>Open</button><button className={selected.status === "in_review" ? "selected" : ""} onClick={() => { onStatusChange(selected.id, "in_review"); setSelected({ ...selected, status: "in_review" }); toast.success("Alert marked in review"); }}>In review</button><button className={selected.status === "resolved" ? "selected" : ""} onClick={() => { onStatusChange(selected.id, "resolved"); setSelected({ ...selected, status: "resolved" }); toast.success("Alert resolved in analytics queue"); }}>Resolve</button></div></div><ReadOnlyNote compact /></div></div>}</div>;
}

function CalculatorsView() {
  const [mode, setMode] = useState<CalcMode>("fee");
  const [values, setValues] = useState({ amount: "1250.75", feeRate: "0.015", principal: "1250.75", annualRate: "0.05", days: "30", opening: "10000.00", credits: "4500.00", debits: "2200.00", internal: "842610.40", provider: "842610.40" });
  const setValue = (key: keyof typeof values, value: string) => setValues(prev => ({ ...prev, [key]: value }));
  let result = "0.00";
  let resultLabel = "Calculated result";
  let formula = "";
  let helper = "";
  try {
    if (mode === "fee") { result = calculateFee(values.amount, values.feeRate); resultLabel = "Fee"; formula = "amount × rate · rounded 2dp half-up"; helper = `Total with fee · ${addDecimals(values.amount, result)}`; }
    if (mode === "interest") { result = calculateInterest(values.principal, values.annualRate, values.days); resultLabel = "Simple interest"; formula = "principal × annual rate × days ÷ 365"; helper = `Principal plus interest · ${addDecimals(values.principal, result)}`; }
    if (mode === "statement") { result = calculateStatement(values.opening, values.credits, values.debits); resultLabel = "Closing balance"; formula = "opening + credits − debits"; helper = "No final rounding step is applied."; }
    if (mode === "reconciliation") { result = calculateReconciliation(values.internal, values.provider); resultLabel = "Difference"; formula = "internal amount − provider amount"; helper = result === "0" ? "Matched · no variance" : "Review variance before provider settlement."; }
  } catch { result = "—"; helper = "Enter valid decimal values to calculate."; }
  const fields: Record<CalcMode, Array<{ key: keyof typeof values; label: string; suffix?: string }>> = { fee: [{ key: "amount", label: "Amount" }, { key: "feeRate", label: "Fee rate", suffix: "decimal" }], interest: [{ key: "principal", label: "Principal" }, { key: "annualRate", label: "Annual rate", suffix: "decimal" }, { key: "days", label: "Days" }], statement: [{ key: "opening", label: "Opening balance" }, { key: "credits", label: "Credits" }, { key: "debits", label: "Debits" }], reconciliation: [{ key: "internal", label: "Internal amount" }, { key: "provider", label: "Provider amount" }] };
  return <div className="view-stack"><ReadOnlyNote /><div className="calculator-tabs">{(["fee", "interest", "statement", "reconciliation"] as CalcMode[]).map(item => <button key={item} className={mode === item ? "active" : ""} onClick={() => setMode(item)}><span>{item === "fee" ? "Fee" : item === "interest" ? "Simple interest" : item === "statement" ? "Statement" : "Reconciliation"}</span><small>{item === "fee" ? "2dp half-up" : item === "interest" ? "365-day basis" : item === "statement" ? "Closing balance" : "Provider variance"}</small></button>)}</div><div className="split-workspace calculator-workspace"><section className="panel calculator-form"><div className="panel-heading"><div><div className="eyebrow">{mode === "fee" ? "Fee calculation" : mode === "interest" ? "Interest calculation" : mode === "statement" ? "Statement calculation" : "Reconciliation calculation"}</div><h2>Keep the arithmetic inspectable.</h2></div><span className="mono calc-version">Decimal-safe</span></div><div className="form-grid">{fields[mode].map(field => <label key={field.key}><span>{field.label}</span><div className="input-with-suffix"><input className="mono" value={values[field.key]} onChange={event => setValue(field.key, event.target.value)} /><span>{field.suffix || "USD"}</span></div></label>)}</div><div className="formula-display"><span className="eyebrow">Documented rule</span><strong className="mono">{formula}</strong><span className="muted">Build Decimal values from strings; never float.</span></div><div className="calc-boundary"><Info size={15} /><span>Boundary coverage includes zero, negatives, half-paisa values, large values, maximum precision, and malformed input.</span></div></section><section className="panel calc-result-panel"><div className="eyebrow">{resultLabel}</div><div className={cn("big-result", mode === "reconciliation" && result !== "0" && "big-result-warn")}>{mode === "reconciliation" && result !== "0" ? "" : ""}{result === "—" ? result : formatMoney(result)}</div><div className="result-status">{mode === "reconciliation" ? <>{result === "0" ? <StatusPill tone="green">Matched</StatusPill> : <StatusPill tone="amber">Variance to review</StatusPill>}</> : <StatusPill tone="green">Calculated locally</StatusPill>}</div><p className="calc-helper">{helper}</p><div className="calc-output"><span className="mono">JSON value</span><code>"{result}"</code></div><button className="secondary-button" onClick={() => toast.success("Calculation copied to review notes") }><ClipboardCheck size={16} />Copy derived result</button></section></div></div>;
}

function ReportsView() {
  const [report, setReport] = useState<"velocity" | "volume" | "reconciliation">("velocity");
  const [range, setRange] = useState("Last 7 days");
  const [status, setStatus] = useState("All statuses");
  const maxTransfers = Math.max(...velocitySeries.map(item => item.transfers));
  return <div className="view-stack"><div className="report-toolbar"><div className="report-tabs">{(["velocity", "volume", "reconciliation"] as const).map(item => <button key={item} className={report === item ? "active" : ""} onClick={() => setReport(item)}>{item === "velocity" ? <Zap size={15} /> : item === "volume" ? <BarChart3 size={15} /> : <ClipboardCheck size={15} />}{item[0].toUpperCase() + item.slice(1)}</button>)}</div><div className="report-filters"><select value={range} onChange={event => setRange(event.target.value)}><option>Last 7 days</option><option>Last 30 days</option><option>Current batch</option></select><select value={status} onChange={event => setStatus(event.target.value)}><option>All statuses</option><option>Completed</option><option>Failed</option><option>Review</option></select><button className="secondary-button small" onClick={() => toast.success("Report export prepared", { description: "Synthetic CSV ready for download" })}><Download size={15} />Export</button></div></div>{report === "velocity" && <div className="report-grid"><section className="panel report-chart-panel"><div className="panel-heading"><div><div className="eyebrow">GET /analytics/transactions/velocity</div><h2>Transfer velocity</h2><p className="muted">Observed transfers versus flagged activity, {range.toLowerCase()}.</p></div><StatusPill tone="green">Read-only view</StatusPill></div><div className="chart-box"><div className="velocity-bars">{velocitySeries.map(item => <div className="velocity-col" key={item.label}><div className="velocity-bars-inner"><div className="velocity-bar-main" style={{ height: `${item.transfers / maxTransfers * 150}px` }}><span>{item.transfers}</span></div><div className="velocity-bar-flagged" style={{ height: `${item.flagged * 6}px` }} /></div><span>{item.label}</span></div>)}</div><div className="chart-legend"><span><i className="legend-swatch legend-blue" />All transfers</span><span><i className="legend-swatch legend-coral" />Flagged</span></div></div><div className="report-stats"><div><span className="eyebrow">Peak day</span><strong>Friday</strong><small>256 transfers</small></div><div><span className="eyebrow">Flag rate</span><strong>5.1%</strong><small>+0.8pp vs prior</small></div><div><span className="eyebrow">Window</span><strong>2 min</strong><small>velocity rule</small></div></div></section><section className="panel explanation-panel"><div className="eyebrow">What this means</div><h2>Velocity is a signal, not a verdict.</h2><p className="muted">The report helps operations spot bursts in transfer activity. The risk engine combines velocity with four other signals before creating a review alert.</p><div className="explanation-list"><div><span className="number-chip">01</span><span><strong>Watch the slope</strong><small>Thursday and Friday carry the highest transfer load.</small></span></div><div><span className="number-chip">02</span><span><strong>Cross-check the mix</strong><small>Pair volume with beneficiary and failure-frequency signals.</small></span></div><div><span className="number-chip">03</span><span><strong>Stay on the view</strong><small>This report reads controlled data; it never writes it.</small></span></div></div></section></div>}{report === "volume" && <div className="report-grid"><section className="panel report-chart-panel"><div className="panel-heading"><div><div className="eyebrow">GET /analytics/reports/volume</div><h2>Transaction volume</h2><p className="muted">Hourly transfer volume across the selected window.</p></div><StatusPill tone="green">Read-only view</StatusPill></div><div className="volume-chart"><div className="volume-axis"><span>80k</span><span>60k</span><span>40k</span><span>20k</span><span>0</span></div><div className="volume-plot">{volumeSeries.map(item => <div className="volume-col" key={item.label}><div className="volume-line" style={{ height: `${item.volume / 80 * 100}%` }}><span>{item.volume}k</span></div><span>{item.label}</span></div>)}</div></div><div className="report-stats"><div><span className="eyebrow">Total volume</span><strong>$265k</strong><small>{status}</small></div><div><span className="eyebrow">Busiest window</span><strong>12:00</strong><small>78k in sample</small></div><div><span className="eyebrow">Transfer type</span><strong>Outbound</strong><small>71% of volume</small></div></div></section><section className="panel explanation-panel"><div className="eyebrow">Filter context</div><h2>Use volume to frame risk.</h2><p className="muted">High volume can be normal for a customer or provider. The report is designed to give the risk assessment a comparable operating baseline.</p><div className="filter-context"><div><span className="context-dot context-blue" /><span>Completed</span><strong>92%</strong></div><div><span className="context-dot context-amber" /><span>Review</span><strong>5%</strong></div><div><span className="context-dot context-coral" /><span>Failed</span><strong>3%</strong></div></div></section></div>}{report === "reconciliation" && <div className="panel"><div className="panel-heading"><div><div className="eyebrow">GET /analytics/reports/reconciliation</div><h2>Provider reconciliation</h2><p className="muted">Internal amount minus provider amount, by batch.</p></div><div className="recon-summary"><StatusPill tone="green">2 matched</StatusPill><StatusPill tone="amber">1 review</StatusPill><StatusPill tone="red">1 exception</StatusPill></div></div><div className="recon-kpi-row"><div><span className="eyebrow">Matched value</span><strong>$1.53M</strong><small>99.8% of sample</small></div><div><span className="eyebrow">Variance</span><strong className="value-warn">$45.00</strong><small>Across 2 batches</small></div><div><span className="eyebrow">Batch benchmark</span><strong>2.4s</strong><small>4 batches · 3.1s max</small></div><div><span className="eyebrow">Freshness</span><strong>11:44</strong><small>UTC · 42 sec ago</small></div></div><div className="data-table-wrap"><table className="data-table"><thead><tr><th>Batch</th><th>Provider</th><th>Internal amount</th><th>Provider amount</th><th>Difference</th><th>Status</th><th>Duration</th></tr></thead><tbody>{reconciliationRows.map(row => <tr key={row.batch}><td className="mono strong">{row.batch}</td><td>{row.provider}</td><td className="mono">${row.internal}</td><td className="mono">${row.providerAmount}</td><td className={cn("mono strong", row.difference !== "0.00" && "value-warn")}>{row.difference === "0.00" ? "$0.00" : `${row.difference.startsWith("-") ? "-" : ""}$${row.difference.replace("-", "")}`}</td><td><StatusPill tone={row.status === "matched" ? "green" : row.status === "review" ? "amber" : "red"}>{row.status}</StatusPill></td><td className="mono muted">{row.duration}</td></tr>)}</tbody></table></div><div className="table-footnote"><Info size={14} />Benchmark is recorded for the report batch; provider mismatches remain reviewable derived results.</div></div>}</div>;
}

function SystemView() {
  return <div className="view-stack"><ReadOnlyNote /><div className="system-grid"><section className="panel"><div className="panel-heading"><div><div className="eyebrow">Service checks</div><h2>Analytics is available.</h2></div><StatusPill tone="green">Healthy</StatusPill></div><div className="system-check-list"><div className="system-check"><CheckCircle2 size={18} /><span><strong>GET /health</strong><small>200 OK · 82ms</small></span><span className="mono">11:47:04</span></div><div className="system-check"><CheckCircle2 size={18} /><span><strong>GET /ready</strong><small>Controlled views connected</small></span><span className="mono">11:47:04</span></div><div className="system-check warning"><Clock3 size={18} /><span><strong>Evaluation retry worker</strong><small>3 transient retries · no data loss</small></span><StatusPill tone="amber">Monitor</StatusPill></div><div className="system-check"><CheckCircle2 size={18} /><span><strong>Report generation</strong><small>Last batch completed in 2.4s</small></span><StatusPill tone="green">Ready</StatusPill></div></div></section><section className="panel provenance-panel"><div className="eyebrow">Runtime provenance</div><h2>Derived results, named clearly.</h2><div className="provenance-list"><div><span>Rule version</span><strong className="mono">RV-2026.12</strong></div><div><span>Data source</span><strong className="mono">analytics.controlled_views</strong></div><div><span>Storage scope</span><strong>Risk schema only</strong></div><div><span>Ledger mutation</span><strong className="value-good">Denied by design</strong></div></div></section></div><section className="panel boundary-panel"><div className="boundary-icon"><ShieldCheck size={20} /></div><div><div className="eyebrow">Operational boundary</div><h2>Transfers keep working if analytics is unavailable.</h2><p className="muted">This service reads financial data through controlled views and stores only derived assessments and alerts in its own risk schema. It does not post to the ledger. If evaluation is unavailable, the transfer path retries the assessment separately.</p></div><div className="boundary-points"><span><Check size={14} />Read-only views</span><span><Check size={14} />Own risk schema</span><span><Check size={14} />Explainable alerts</span></div></section></div>;
}

export default function Home() {
  const [view, setView] = useState<View>("overview");
  const [mobileNav, setMobileNav] = useState(false);
  const [assessments, setAssessments] = useState<Assessment[]>(assessmentsSeed);
  const [alerts, setAlerts] = useState<Alert[]>(alertsSeed);
  const meta = viewCopy[view];
  const openAlerts = useMemo(() => alerts.filter(alert => alert.status !== "resolved").length, [alerts]);
  const navigate = (next: View) => { setView(next); setMobileNav(false); window.scrollTo({ top: 0, behavior: "smooth" }); };
  const addAssessment = (assessment: Assessment) => {
    setAssessments(prev => [assessment, ...prev]);
    if (assessment.band !== "low") setAlerts(prev => [{ id: `AL-${2205 + prev.length}`, assessmentId: assessment.id, transferId: assessment.transferId, customer: assessment.customer, severity: assessment.band, score: assessment.score, reasons: assessment.reasons, status: "open", createdAt: "just now" }, ...prev]);
  };
  const changeAlertStatus = (id: string, status: AlertStatus) => setAlerts(prev => prev.map(alert => alert.id === id ? { ...alert, status } : alert));

  return <div className="app-shell">
    <aside className={cn("sidebar", mobileNav && "sidebar-open")}>
      <div className="brand-lockup"><span className="brand-mark"><span /></span><span className="brand-name">FinCore</span><span className="brand-tag">RISK / 05</span></div>
      <div className="sidebar-label">Workspace</div>
      <nav className="side-nav">{navItems.map(item => { const Icon = item.icon; return <button key={item.id} className={cn("nav-item", view === item.id && "nav-active")} onClick={() => navigate(item.id)}><span className="nav-icon"><Icon size={17} strokeWidth={1.8} /></span><span><strong>{item.label}</strong><small>{item.description}</small></span>{item.id === "alerts" && openAlerts > 0 && <span className="nav-count">{openAlerts}</span>}</button>; })}</nav>
      <div className="sidebar-divider" />
      <div className="sidebar-label">System</div>
      <button className={cn("nav-item", view === "system" && "nav-active")} onClick={() => navigate("system")}><span className="nav-icon"><Server size={17} strokeWidth={1.8} /></span><span><strong>Service status</strong><small>Health & boundaries</small></span><span className="live-dot" /></button>
      <div className="sidebar-bottom"><div className="sidebar-version"><span className="pulse-dot" />Analytics online<div className="mono">RV-2026.12</div></div><div className="user-mini"><div className="avatar">SK</div><div><strong>Shobhit Khare</strong><span>Operations</span></div><ChevronRight size={15} /></div></div>
    </aside>
    {mobileNav && <button className="mobile-overlay" aria-label="Close navigation" onClick={() => setMobileNav(false)} />}
    <main className="main-content">
      <header className="topbar"><div className="topbar-left"><IconButton label="Open navigation" onClick={() => setMobileNav(true)}><Menu size={19} /></IconButton><div className="breadcrumbs"><span>FinCore</span><ChevronRight size={14} /><strong>{navItems.find(item => item.id === view)?.label || "System"}</strong></div></div><div className="topbar-right"><div className="global-search"><Search size={16} /><input placeholder="Search assessment, transfer, customer" /><span className="shortcut">⌘ K</span></div><IconButton label="Notifications" onClick={() => navigate("alerts")}><Bell size={17} /><i className="notification-dot" /></IconButton><div className="topbar-avatar">SK</div></div></header>
      <div className="page-container"><div className="page-heading"><div><div className="eyebrow">{meta.eyebrow}</div><h1>{meta.title}</h1><p>{meta.body}</p></div><div className="heading-context"><span className="mono">DEC 04 · 11:47 UTC</span><StatusPill tone="green">Live data</StatusPill></div></div>
        {view === "overview" && <Overview assessments={assessments} alerts={alerts} onNavigate={navigate} />}
        {view === "assessments" && <AssessmentsView assessments={assessments} onAdd={addAssessment} />}
        {view === "alerts" && <AlertsView alerts={alerts} onStatusChange={changeAlertStatus} />}
        {view === "calculators" && <CalculatorsView />}
        {view === "reports" && <ReportsView />}
        {view === "system" && <SystemView />}
      </div>
    </main>
  </div>;
}
