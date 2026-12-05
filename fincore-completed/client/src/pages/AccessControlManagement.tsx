import { useState } from "react";
import { toast } from "sonner";
import { trpc } from "@/lib/trpc";

const ROLE_NAMES = ["customer", "support_agent", "operations_analyst", "finance_admin", "platform_admin"] as const;
type RoleName = (typeof ROLE_NAMES)[number];

const roleDescriptions: Record<RoleName, string> = {
  customer: "Own wallet and beneficiary consent",
  support_agent: "Read-only customer, wallet and beneficiary support",
  operations_analyst: "Operations, audit and advisory risk assessment",
  finance_admin: "Financial operations, risk review and controlled actions",
  platform_admin: "Full platform and access-control administration",
};

export default function AccessControlManagement({ currentUserId }: { currentUserId: number }) {
  const utils = trpc.useUtils();
  const roles = trpc.accessControl.roles.useQuery(undefined, { retry: false });
  const users = trpc.accessControl.users.useQuery(undefined, { retry: false, refetchInterval: 30_000 });
  const events = trpc.accessControl.events.useQuery(undefined, { retry: false, refetchInterval: 30_000 });
  const assign = trpc.accessControl.assignRole.useMutation({
    onSuccess: async () => {
      toast.success("Role assigned");
      await Promise.all([utils.accessControl.users.invalidate(), utils.accessControl.events.invalidate(), utils.auth.me.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const revoke = trpc.accessControl.revokeRole.useMutation({
    onSuccess: async () => {
      toast.success("Role revoked");
      await Promise.all([utils.accessControl.users.invalidate(), utils.accessControl.events.invalidate(), utils.auth.me.invalidate()]);
    },
    onError: error => toast.error(error.message),
  });
  const [selected, setSelected] = useState<Record<number, RoleName>>({});
  const [reasons, setReasons] = useState<Record<number, string>>({});

  const submit = (userId: number) => {
    const roleName = selected[userId] ?? "support_agent";
    const reason = reasons[userId]?.trim() ?? "";
    if (reason.length < 5 || reason.length > 500) {
      toast.error("Enter a role-change reason between 5 and 500 characters.");
      return;
    }
    assign.mutate({ userId, roleName, reason });
  };

  if (roles.isLoading || users.isLoading) {
    return <section className="section-page"><article className="panel p-5">Loading persisted roles and assignments…</article></section>;
  }
  if (roles.isError || users.isError) {
    return <section className="section-page"><article className="panel p-5 text-red-700">{roles.error?.message ?? users.error?.message}</article></section>;
  }

  return (
    <section className="section-page space-y-5">
      <div className="section-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> Identity governance</div>
          <h1>Role administration<span className="headline-dot">.</span></h1>
          <p className="hero-copy">Assign least-privilege roles to persisted users. Every change requires a reason and creates an append-only audit event.</p>
        </div>
      </div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
        {(roles.data ?? []).map(role => <article key={role.roleName} className="panel p-4">
          <h2 className="font-semibold capitalize">{role.roleName.replaceAll("_", " ")}</h2>
          <p className="mt-1 text-xs text-muted">{roleDescriptions[role.roleName as RoleName]}</p>
          <div className="mt-3 flex flex-wrap gap-1">{role.permissions.map(permission => <span key={permission} className="rounded bg-slate-100 px-2 py-1 text-[10px] text-slate-700">{permission}</span>)}</div>
        </article>)}
      </div>
      <article className="panel full-table-panel">
        <div className="panel-header"><div><div className="panel-kicker">Persisted assignments</div><h2>Users and active roles</h2></div><span className="status-badge status-completed">{users.data?.length ?? 0} accounts</span></div>
        <div className="table-wrap"><table><thead><tr><th>User</th><th>Legacy mapping</th><th>Active roles</th><th>Assign role</th><th>Reason</th><th /></tr></thead><tbody>
          {(users.data ?? []).map(user => {
            const isSelf = user.id === currentUserId;
            return <tr key={user.id}>
              <td><strong>{user.name ?? user.email ?? `User #${user.id}`}</strong><span className="subtext">{user.email ?? ""} · #{user.id}</span></td>
              <td><span className="mono-muted">{user.legacyRole}</span></td>
              <td><div className="flex flex-wrap gap-1">{user.roles.map(role => <span key={role} className="status-badge status-completed capitalize">{role.replaceAll("_", " ")}</span>)}</div>
                {user.roles.filter(role => role !== "customer").map(role => <button key={role} className="mr-1 mt-2 text-xs font-semibold text-red-700 disabled:opacity-40" disabled={isSelf || revoke.isPending} onClick={() => {
                  const reason = window.prompt(`Reason for revoking ${role} from user #${user.id}:`)?.trim() ?? "";
                  if (reason.length < 5 || reason.length > 500) { toast.error("Enter a reason between 5 and 500 characters."); return; }
                  revoke.mutate({ userId: user.id, roleName: role as RoleName, reason });
                }}>Revoke {role.replaceAll("_", " ")}</button>)}
              </td>
              <td><select className="rounded border border-slate-300 bg-white p-2 text-xs" disabled={isSelf} value={selected[user.id] ?? "support_agent"} onChange={event => setSelected(current => ({ ...current, [user.id]: event.target.value as RoleName }))}>
                {ROLE_NAMES.map(role => <option key={role} value={role}>{role.replaceAll("_", " ")}</option>)}
              </select></td>
              <td><input className="w-48 rounded border border-slate-300 p-2 text-xs" disabled={isSelf} value={reasons[user.id] ?? ""} onChange={event => setReasons(current => ({ ...current, [user.id]: event.target.value }))} placeholder="Reason (5–500 chars)" maxLength={500} /></td>
              <td><button className="button button-secondary" disabled={isSelf || assign.isPending} onClick={() => submit(user.id)}>{assign.isPending ? "Saving…" : "Assign"}</button>{isSelf && <span className="subtext">Self-change blocked</span>}</td>
            </tr>;
          })}
        </tbody></table></div>
      </article>
      <article className="panel full-table-panel">
        <div className="panel-header"><div><div className="panel-kicker">Append-only events</div><h2>Role-change audit history</h2></div><span className="status-badge status-completed">{events.data?.length ?? 0} events</span></div>
        {events.isError ? <p className="p-4 text-sm text-red-700">{events.error.message}</p> : <div className="table-wrap"><table><thead><tr><th>Event</th><th>Target user</th><th>Role</th><th>Actor</th><th>Reason</th><th>When</th></tr></thead><tbody>
          {(events.data ?? []).map(event => <tr key={event.id}><td>{event.eventType}</td><td>#{event.targetUserId}</td><td>{event.roleName.replaceAll("_", " ")}</td><td>{event.actorUserId === null ? "System / migration" : `#${event.actorUserId}`}</td><td>{event.reason}</td><td>{new Date(event.createdAt).toLocaleString()}</td></tr>)}
        </tbody></table></div>}
      </article>
      <p className="text-xs text-muted">Server-side controls prevent self-role changes, customer/staff role overlap, removal of the last active platform administrator, and role changes without a reason. The primary OAuth owner account is retained as a bootstrap platform administrator.</p>
    </section>
  );
}
