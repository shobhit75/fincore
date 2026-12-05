import { useState, type FormEvent } from "react";
import { Check, History, RefreshCw, ShieldCheck, X } from "lucide-react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

export default function WalletOwnershipRecovery() {
  const utils = trpc.useUtils();
  const meQuery = trpc.auth.me.useQuery(undefined, { staleTime: 30_000 });
  const isAdmin = meQuery.data?.roles?.includes("platform_admin") === true;
  const requestsQuery = trpc.administration.walletOwnership.recoveryRequests.useQuery(undefined, {
    enabled: isAdmin,
    retry: false,
    refetchInterval: 15_000,
  });
  const eventsQuery = trpc.administration.walletOwnership.events.useQuery({ limit: 100 }, {
    enabled: isAdmin,
    retry: false,
    refetchInterval: 30_000,
  });
  const requestRecoveryMutation = trpc.administration.walletOwnership.requestRecovery.useMutation();
  const approveMutation = trpc.administration.walletOwnership.approveRecovery.useMutation();
  const rejectMutation = trpc.administration.walletOwnership.rejectRecovery.useMutation();

  const [walletId, setWalletId] = useState("");
  const [targetUserId, setTargetUserId] = useState("");
  const [reason, setReason] = useState("");
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const refresh = async () => Promise.all([
    utils.administration.walletOwnership.recoveryRequests.invalidate(),
    utils.administration.walletOwnership.events.invalidate(),
    utils.ledger.integrity.invalidate(),
  ]);

  const submitRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const normalizedWallet = walletId.trim();
    const normalizedReason = reason.trim();
    const targetId = Number(targetUserId);
    if (!normalizedWallet || normalizedWallet.length > 64 || !Number.isSafeInteger(targetId) ||
        targetId < 1 || normalizedReason.length < 3 || normalizedReason.length > 255) {
      setFormError("Enter a wallet ID, a valid customer user ID, and a reason between 3 and 255 characters.");
      return;
    }
    setFormError(null);
    try {
      const result = await requestRecoveryMutation.mutateAsync({
        walletId: normalizedWallet,
        targetUserId: targetId,
        reason: normalizedReason,
      });
      setWalletId("");
      setTargetUserId("");
      setReason("");
      await refresh();
      toast.success("Recovery request created", { description: `Request #${result.requestId} awaits approval by a different administrator.` });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "Wallet recovery request could not be created";
      setFormError(message);
      toast.error(message);
    }
  };

  const approve = async (requestId: string) => {
    try {
      const result = await approveMutation.mutateAsync({ requestId: Number(requestId) });
      await refresh();
      toast.success("Recovery approved", { description: `Request #${result.requestId} now awaits target-customer confirmation.` });
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Recovery request could not be approved");
    }
  };

  const reject = async (requestId: string) => {
    const rejectionReason = rejectionReasons[requestId]?.trim() ?? "";
    if (rejectionReason.length < 3 || rejectionReason.length > 255) {
      toast.error("Enter a rejection reason between 3 and 255 characters.");
      return;
    }
    try {
      await rejectMutation.mutateAsync({ requestId: Number(requestId), reason: rejectionReason });
      await refresh();
      setRejectionReasons((current) => ({ ...current, [requestId]: "" }));
      toast.success("Recovery request rejected");
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : "Recovery request could not be rejected");
    }
  };

  const pending = requestRecoveryMutation.isPending || approveMutation.isPending || rejectMutation.isPending;

  if (meQuery.isPending) {
    return <section className="section-page"><div className="control-card">Verifying administrator session…</div></section>;
  }
  if (!isAdmin) {
    return <section className="section-page"><div className="control-card">Administrator access is required to review wallet ownership recovery.</div></section>;
  }

  return (
    <section className="section-page">
      <div className="section-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> Dual-control wallet governance</div>
          <h1>Wallet ownership recovery<span className="headline-dot">.</span></h1>
          <p className="hero-copy">Request, review and audit ownership changes. A different administrator must approve each case, then the proposed new owner must confirm from their authenticated account.</p>
        </div>
        <button className="button button-secondary" type="button" onClick={() => { void Promise.all([requestsQuery.refetch(), eventsQuery.refetch()]); }}>
          <RefreshCw size={15} /> Refresh recovery
        </button>
      </div>

      <div className="control-grid">
        <article className="control-card control-blue">
          <div className="control-card-top"><span className="control-icon"><ShieldCheck size={18} /></span><span className="control-title">Maker-checker</span></div>
          <div className="control-value">2 admins</div>
          <div className="control-label">Different requester and approver</div>
          <p>A second administrator must approve each request before the target customer can confirm.</p>
        </article>
        <article className="control-card control-green">
          <div className="control-card-top"><span className="control-icon"><Check size={18} /></span><span className="control-title">Customer confirmation</span></div>
          <div className="control-value">Required</div>
          <div className="control-label">Verified target session</div>
          <p>Ownership changes only after the proposed new owner confirms the pending request.</p>
        </article>
        <article className="control-card control-purple">
          <div className="control-card-top"><span className="control-icon"><History size={18} /></span><span className="control-title">Audit evidence</span></div>
          <div className="control-value">Append-only</div>
          <div className="control-label">MySQL-enforced immutability</div>
          <p>Ownership events are protected by database triggers against updates and deletes.</p>
        </article>
        <article className="control-card control-amber">
          <div className="control-card-top"><span className="control-icon"><RefreshCw size={18} /></span><span className="control-title">Consent reset</span></div>
          <div className="control-value">Automatic</div>
          <div className="control-label">Beneficiaries must be reapproved</div>
          <p>Every previous pending or active beneficiary approval is invalidated on reassignment.</p>
        </article>
      </div>

      <div className="control-grid" style={{ gridTemplateColumns: "minmax(0, 0.9fr) minmax(0, 1.1fr)" }}>
        <article className="panel">
          <div className="panel-header"><div><div className="panel-kicker">Recovery initiation</div><h2>Request ownership recovery</h2></div></div>
          <form className="p-4" onSubmit={submitRequest}>
            <label className="field-label">Internal wallet ID
              <input value={walletId} onChange={(event) => setWalletId(event.target.value)} maxLength={64} required placeholder="wlt_…" />
            </label>
            <label className="field-label">Target customer user ID
              <input value={targetUserId} onChange={(event) => setTargetUserId(event.target.value.replace(/[^0-9]/g, ""))} inputMode="numeric" required placeholder="Database user ID" />
            </label>
            <label className="field-label">Recovery reason
              <textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={255} rows={3} required placeholder="Describe the verified recovery basis (3–255 characters)." />
            </label>
            {formError && <p role="alert" className="form-error">{formError}</p>}
            <div className="drawer-foot"><ShieldCheck size={13} /> The authenticated administrator is recorded as requester. A different admin must approve.</div>
            <button className="button button-primary button-wide" type="submit" disabled={pending}>Create recovery request</button>
          </form>
        </article>
        <article className="panel">
          <div className="panel-header"><div><div className="panel-kicker">Pending and historical cases</div><h2>Recovery request queue</h2></div><span className="status-badge status-pending">{requestsQuery.data?.filter((item) => item.status === "PENDING_APPROVAL").length ?? "—"} awaiting review</span></div>
          {requestsQuery.isPending ? <div className="p-5 text-sm text-muted">Loading recovery requests…</div> :
            requestsQuery.isError ? <div className="p-5 text-sm text-coral">{requestsQuery.error.message}</div> :
            requestsQuery.data?.length ? <div className="divide-y divide-[var(--line)]">
              {requestsQuery.data.map((item) => {
                const isOwnRequest = item.requestedByAdminId === meQuery.data?.id;
                const isPending = item.status === "PENDING_APPROVAL";
                return (
                  <div key={item.requestId} className="space-y-3 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="font-mono-ui text-sm font-semibold text-ink">{item.walletId}</p>
                        <p className="mt-1 text-xs text-muted">{item.previousOwnerName} → {item.targetUserName}</p>
                        <p className="mt-1 text-[10px] text-muted">Requested by {item.requestedByAdminName} · {new Date(item.createdAt).toLocaleString()}</p>
                        {item.approvedByAdminName && <p className="mt-1 text-[10px] text-muted">Approved by {item.approvedByAdminName}</p>}
                        <p className="mt-2 text-xs leading-5 text-muted">{item.reason}</p>
                        {item.rejectionReason && <p className="mt-1 text-xs text-coral">Rejection: {item.rejectionReason}</p>}
                      </div>
                      <span className="status-badge status-pending">{item.status.replaceAll("_", " ")}</span>
                    </div>
                    {isPending && (
                      <div className="space-y-2">
                        {isOwnRequest ? <p className="text-xs text-muted">You requested this case. Another administrator must review it.</p> : (
                          <>
                            <label className="field-label">Rejection reason
                              <input value={rejectionReasons[item.requestId] ?? ""} onChange={(event) => setRejectionReasons((current) => ({ ...current, [item.requestId]: event.target.value }))} maxLength={255} placeholder="Reason for rejecting this request" />
                            </label>
                            <div className="flex flex-wrap justify-end gap-2">
                              <button className="button button-secondary" type="button" disabled={pending || (rejectionReasons[item.requestId]?.trim().length ?? 0) < 3} onClick={() => { void reject(item.requestId); }}>
                                {rejectMutation.isPending ? "Saving…" : <><X size={14} /> Reject request</>}
                              </button>
                              <button className="button button-primary" type="button" disabled={pending} onClick={() => { void approve(item.requestId); }}>
                                {approveMutation.isPending ? "Approving…" : <><Check size={14} /> Approve request</>}
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div> : <div className="p-5 text-sm text-muted">No wallet ownership recovery requests have been recorded.</div>}
        </article>
      </div>

      <article className="panel full-table-panel">
        <div className="panel-header"><div><div className="panel-kicker">Immutable ownership history</div><h2>Ownership audit events</h2></div><span className="status-badge status-completed">{eventsQuery.data?.length ?? "—"} events</span></div>
        {eventsQuery.isPending ? <div className="p-5 text-sm text-muted">Loading ownership events…</div> :
          eventsQuery.isError ? <div className="p-5 text-sm text-coral">{eventsQuery.error.message}</div> :
          eventsQuery.data?.length ? <div className="table-wrap"><table><thead><tr><th>Event</th><th>Wallet</th><th>Previous owner</th><th>New owner</th><th>Actor</th><th>Reason</th><th>Created</th></tr></thead><tbody>
            {eventsQuery.data.map((event) => <tr key={event.eventId}>
              <td><span className="status-badge status-completed">{event.eventType.replaceAll("_", " ")}</span></td>
              <td className="mono-muted">{event.walletId}</td>
              <td>{event.previousOwnerName ?? "—"}</td>
              <td>{event.newOwnerName ?? "—"}</td>
              <td>{event.actorName}</td>
              <td><span className="subtext">{event.reason}</span></td>
              <td>{new Date(event.createdAt).toLocaleString()}</td>
            </tr>)}
          </tbody></table></div> : <div className="p-5 text-sm text-muted">No ownership events yet.</div>}
      </article>
    </section>
  );
}
