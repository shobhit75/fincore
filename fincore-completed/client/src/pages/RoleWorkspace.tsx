import { useMemo, useState } from "react";
import { trpc } from "@/lib/trpc";

type Props = {
  roles: string[];
  permissions: string[];
  displayName: string;
};

export default function RoleWorkspace({ roles, permissions, displayName }: Props) {
  const [search, setSearch] = useState("");
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const canSupport = permissions.includes("customer:read");
  const canOperate = permissions.includes("operations:read");
  const canAudit = permissions.includes("audit:read");
  const canAssessRisk = permissions.includes("risk:assess");

  const customers = trpc.support.customers.useQuery({ search }, {
    enabled: canSupport,
    retry: false,
    refetchInterval: 30_000,
  });
  const wallets = trpc.support.customerWallets.useQuery(
    { userId: selectedCustomerId ?? 0 },
    { enabled: canSupport && selectedCustomerId !== null, retry: false },
  );
  const beneficiaries = trpc.support.customerBeneficiaries.useQuery(
    { userId: selectedCustomerId ?? 0 },
    { enabled: canSupport && selectedCustomerId !== null, retry: false },
  );
  const snapshot = trpc.operations.snapshot.useQuery(undefined, {
    enabled: canOperate,
    retry: false,
    refetchInterval: 20_000,
  });
  const readiness = trpc.operations.readiness.useQuery(undefined, {
    enabled: canOperate,
    retry: false,
    refetchInterval: 20_000,
  });
  const audit = trpc.operations.auditEvents.useQuery(undefined, {
    enabled: canAudit,
    retry: false,
    refetchInterval: 30_000,
  });
  const assessments = trpc.risk.assessments.useQuery(undefined, {
    enabled: permissions.includes("risk:read"),
    retry: false,
    refetchInterval: 30_000,
  });
  const candidates = trpc.operations.riskCandidates.useQuery(undefined, {
    enabled: canAssessRisk,
    retry: false,
    refetchInterval: 30_000,
  });
  const utils = trpc.useUtils();
  const assess = trpc.risk.assessTransfer.useMutation({
    onSuccess: async () => {
      await utils.risk.assessments.invalidate();
      await utils.operations.riskCandidates.invalidate();
    },
  });

  const roleLabels = useMemo(() => roles.map(role => role.replaceAll("_", " ")), [roles]);
  const riskPending = (assessments.data ?? []).filter(item => item.reviewStatus === "PENDING_REVIEW").length;

  return (
    <main className="min-h-screen bg-slate-50 p-5 md:p-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-slate-500">FinCore staff workspace</p>
              <h1 className="mt-2 text-2xl font-semibold text-slate-900">{displayName}</h1>
              <p className="mt-1 text-sm text-slate-600">Access is derived from your active, database-backed roles.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {roleLabels.map(role => <span key={role} className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold capitalize text-blue-800">{role}</span>)}
            </div>
          </div>
        </header>

        {canOperate && (
          <section className="grid gap-4 md:grid-cols-3">
            <article className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-sm text-slate-500">Database readiness</p>
              <strong className="mt-2 block text-xl text-slate-900">{readiness.data?.components.database ?? (readiness.isError ? "Unavailable" : "Checking")}</strong>
              <p className="mt-1 text-xs text-slate-500">Migration: {readiness.data?.components.migrations ?? "—"}</p>
            </article>
            <article className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-sm text-slate-500">Outbox worker</p>
              <strong className="mt-2 block text-xl text-slate-900">{readiness.data?.components.outboxWorker ?? "—"}</strong>
              <p className="mt-1 text-xs text-slate-500">Pending events: {readiness.data?.metrics.outboxPending ?? "—"}</p>
            </article>
            <article className="rounded-xl border border-slate-200 bg-white p-5">
              <p className="text-sm text-slate-500">Risk reviews awaiting decision</p>
              <strong className="mt-2 block text-xl text-slate-900">{riskPending}</strong>
              <p className="mt-1 text-xs text-slate-500">Read-only count; decision rights are separate.</p>
            </article>
          </section>
        )}

        {canSupport && (
          <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Customer support</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">Customer directory</h2>
              <p className="mt-1 text-sm text-slate-600">Read-only customer, wallet and beneficiary information. No ledger mutations are exposed here.</p>
            </div>
            <input className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm md:max-w-sm" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search customer name or email" />
            {customers.isError ? <p className="text-sm text-red-700">{customers.error.message}</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b border-slate-200 text-xs uppercase text-slate-500"><th className="py-2 pr-4">Customer</th><th className="py-2 pr-4">Email</th><th className="py-2 pr-4">Last signed in</th><th className="py-2">Details</th></tr></thead>
                  <tbody>{(customers.data ?? []).map(customer => (
                    <tr key={customer.id} className="border-b border-slate-100">
                      <td className="py-3 pr-4 font-medium text-slate-900">{customer.name ?? "Unnamed customer"}</td>
                      <td className="py-3 pr-4 text-slate-600">{customer.email ?? "—"}</td>
                      <td className="py-3 pr-4 text-slate-600">{new Date(customer.lastSignedIn).toLocaleString()}</td>
                      <td className="py-3"><button className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50" onClick={() => setSelectedCustomerId(customer.id)}>View read-only</button></td>
                    </tr>
                  ))}</tbody>
                </table>
                {!customers.isLoading && (customers.data ?? []).length === 0 && <p className="py-5 text-sm text-slate-500">No matching customer accounts.</p>}
              </div>
            )}
            {selectedCustomerId !== null && (
              <div className="grid gap-4 border-t border-slate-200 pt-4 md:grid-cols-2">
                <div>
                  <h3 className="font-semibold text-slate-900">Customer wallets</h3>
                  {wallets.isError ? <p className="mt-2 text-sm text-red-700">{wallets.error.message}</p> : <ul className="mt-2 space-y-2 text-sm">{(wallets.data ?? []).map(wallet => <li key={wallet.walletId} className="rounded-lg bg-slate-50 p-3"><strong>{wallet.walletId}</strong><span className="ml-2 text-slate-600">{wallet.currency} · {wallet.status}</span></li>)}</ul>}
                </div>
                <div>
                  <h3 className="font-semibold text-slate-900">Beneficiaries</h3>
                  {beneficiaries.isError ? <p className="mt-2 text-sm text-red-700">{beneficiaries.error.message}</p> : <ul className="mt-2 space-y-2 text-sm">{(beneficiaries.data ?? []).map(item => <li key={item.id} className="rounded-lg bg-slate-50 p-3"><strong>{item.alias}</strong><span className="ml-2 text-slate-600">{item.status} · {item.walletId}</span></li>)}</ul>}
                </div>
                <button className="text-left text-xs font-semibold text-blue-700" onClick={() => setSelectedCustomerId(null)}>Close customer details</button>
              </div>
            )}
          </section>
        )}

        {canOperate && (
          <section className="grid gap-4 lg:grid-cols-2">
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Risk operations</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">Assessment queue</h2>
              {assessments.isError ? <p className="mt-3 text-sm text-red-700">{assessments.error.message}</p> : <div className="mt-3 space-y-2">{(assessments.data ?? []).slice(0, 8).map(item => <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-slate-50 p-3 text-sm"><div><strong>{item.transferReference}</strong><p className="text-xs text-slate-500">{item.decision} · {item.reviewStatus}</p></div><span className="text-xs text-slate-500">Score {item.score ?? "—"}</span></div>)}</div>}
              {canAssessRisk && <div className="mt-4 border-t border-slate-200 pt-4">
                <h3 className="text-sm font-semibold text-slate-900">Unassessed transfers</h3>
                {candidates.isError ? <p className="mt-2 text-sm text-red-700">{candidates.error.message}</p> : (candidates.data ?? []).slice(0, 8).map(item => <div key={item.id} className="flex items-center justify-between gap-3 border-b border-slate-100 py-2 text-sm"><div><strong>{item.reference}</strong><p className="text-xs text-slate-500">{item.status} · {new Date(item.createdAt).toLocaleString()}</p></div><button className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50" disabled={assess.isPending} onClick={() => assess.mutate({ transferId: item.id, idempotencyKey: `risk_${item.id}_${crypto.randomUUID()}` })}>Assess</button></div>)}
              </div>}
            </article>
            {canAudit && <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-slate-500">Audit visibility</p>
              <h2 className="mt-1 text-lg font-semibold text-slate-900">Recent operational events</h2>
              {audit.isError ? <p className="mt-3 text-sm text-red-700">{audit.error.message}</p> : <div className="mt-3 space-y-2">{(audit.data ?? []).slice(0, 12).map(event => <div key={event.id} className="rounded-lg bg-slate-50 p-3 text-sm"><div className="flex justify-between gap-3"><strong>{event.action}</strong><span className="text-xs text-slate-500">{event.createdAt ? new Date(event.createdAt).toLocaleString() : "—"}</span></div><p className="mt-1 text-xs text-slate-600">{event.targetType} · {event.targetReference}</p></div>)}</div>}
            </article>}
          </section>
        )}

        <footer className="text-xs text-slate-500">Your workspace is restricted by persisted RBAC permissions on the server. A hidden control is not an authorization boundary; the API independently enforces every permission.</footer>
      </div>
    </main>
  );
}
