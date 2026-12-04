'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { startLogin } from '@/lib/auth';
import {
  FinCoreApiError,
  getCustomerSession,
  signOutCustomer,
  type CustomerSession,
} from '@/lib/fincore-api';
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  BriefcaseBusiness,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Download,
  FileBarChart,
  FileText,
  Fingerprint,
  HelpCircle,
  History,
  Landmark,
  LayoutDashboard,
  ListFilter,
  LockKeyhole,
  LogOut,
  Menu,
  MoreHorizontal,
  Pencil,
  Plus,
  Receipt,
  RefreshCcw,
  Search,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Tag,
  UserRound,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import {
  auditLogs,
  beneficiaries as seedBeneficiaries,
  customer,
  operationsDisputes,
  riskAlerts,
  timeline,
  transactions,
  transfers,
  wallets,
} from '@/lib/mock-data';
import { formatDate, formatINR, formatTime } from '@/lib/format';
import { beneficiarySchema, disputeSchema, transferSchema, type BeneficiaryInput, type DisputeInput, type TransferInput } from '@/lib/validation';
import { Button, cn, EmptyState, ErrorState, Field, LoadingState, MetricCard, SectionLabel, SelectField, StatusBadge, SuccessNote, TextAreaField } from '@/components/ui';

const customerNav = [
  { href: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { href: '/wallets', label: 'Wallets', icon: Wallet },
  { href: '/transfers', label: 'Transfers', icon: Send },
  { href: '/transactions', label: 'Activity', icon: Activity },
  { href: '/beneficiaries', label: 'Beneficiaries', icon: Users },
  { href: '/statements', label: 'Statements', icon: FileText },
  { href: '/disputes', label: 'Disputes', icon: ShieldAlert },
];

const operationsNav = [
  { href: '/operations', label: 'Overview', icon: LayoutDashboard },
  { href: '/operations/customers', label: 'Customers', icon: Users },
  { href: '/operations/transactions', label: 'Investigate', icon: Search },
  { href: '/operations/risk', label: 'Risk alerts', icon: ShieldAlert, count: '3' },
  { href: '/operations/disputes', label: 'Disputes', icon: Receipt, count: '12' },
  { href: '/operations/reconciliation', label: 'Reconciliation', icon: RefreshCcw },
  { href: '/operations/settlements', label: 'Settlements', icon: Landmark },
  { href: '/operations/audit', label: 'Audit log', icon: History },
  { href: '/operations/reports', label: 'Reports', icon: FileBarChart },
];

const pageTitles: Record<string, { title: string; eyebrow: string; description: string }> = {
  '/dashboard': { title: 'Your wallet, in plain sight.', eyebrow: 'Customer dashboard', description: 'A calm view of what is available, what is moving, and what needs your attention.' },
  '/wallets': { title: 'Wallets', eyebrow: 'Money spaces', description: 'Keep your everyday balance, savings goals, and held funds easy to understand.' },
  '/transfers': { title: 'Transfers', eyebrow: 'Money movement', description: 'Review simulated transfers and start a new one when you are ready.' },
  '/transfers/new': { title: 'New transfer', eyebrow: 'Money movement', description: 'Enter the details, review them, and confirm only when everything looks right.' },
  '/transactions': { title: 'Activity', eyebrow: 'Transaction history', description: 'Search every wallet movement with its status and source.' },
  '/beneficiaries': { title: 'Beneficiaries', eyebrow: 'Saved destinations', description: 'Keep trusted recipients close and remove old ones when they are no longer needed.' },
  '/statements': { title: 'Statements', eyebrow: 'Monthly records', description: 'Choose a period, review the summary, and download a clean statement.' },
  '/disputes': { title: 'Disputes', eyebrow: 'Customer support', description: 'Raise a question about a transaction and follow its progress here.' },
  '/profile': { title: 'Profile', eyebrow: 'Account settings', description: 'Keep your customer details current for a smoother support experience.' },
  '/security': { title: 'Security', eyebrow: 'Account protection', description: 'Review sessions, MFA settings, and the devices that have access.' },
  '/operations': { title: 'Operations overview', eyebrow: 'Operations console', description: 'A single queue for risk, disputes, and provider exceptions.' },
  '/operations/customers': { title: 'Customers', eyebrow: 'Operations console', description: 'Search customer context before you make a decision.' },
  '/operations/transactions': { title: 'Investigate a transaction', eyebrow: 'Operations console', description: 'See the complete event timeline and the signals behind the status.' },
  '/operations/risk': { title: 'Risk alerts', eyebrow: 'Operations console', description: 'Review reasons, assign an owner, and resolve with an audit trail.' },
  '/operations/disputes': { title: 'Dispute review', eyebrow: 'Operations console', description: 'Read evidence and record a decision without losing the case context.' },
  '/operations/reconciliation': { title: 'Reconciliation', eyebrow: 'Operations console', description: 'Start a mock provider run and inspect mismatches before settlement.' },
  '/operations/settlements': { title: 'Settlements', eyebrow: 'Operations console', description: 'Monitor provider settlement windows and their current state.' },
  '/operations/audit': { title: 'Audit log', eyebrow: 'Operations console', description: 'Read-only record of important operational actions.' },
  '/operations/reports': { title: 'Reports', eyebrow: 'Operations console', description: 'Scan volume, success rate, and reconciliation health at a glance.' },
};

function getTitle(pathname: string) {
  if (pathname.startsWith('/wallets/')) return { title: 'Main wallet', eyebrow: 'Wallet detail', description: 'Balance detail, holds, and the latest transaction history for this wallet.' };
  return pageTitles[pathname] ?? pageTitles['/dashboard'];
}

function NavItem({ href, label, icon: Icon, count, pathname }: { href: string; label: string; icon: typeof Wallet; count?: string; pathname: string }) {
  const active = pathname === href || (href !== '/dashboard' && pathname.startsWith(`${href}/`));
  return <Link href={href} className={cn('group flex items-center justify-between rounded-xl px-3 py-2.5 text-[13px] transition-colors', active ? 'bg-[#23374c] text-white' : 'text-[#aeb9c2] hover:bg-[#1a2d41] hover:text-white')}><span className="flex items-center gap-3"><Icon size={16} strokeWidth={active ? 2.3 : 1.8} /><span>{label}</span></span>{count && <span className={cn('rounded-md px-1.5 py-0.5 font-mono-ui text-[10px]', active ? 'bg-lime text-ink' : 'bg-[#31475c] text-[#dbe6d7]')}>{count}</span>}</Link>;
}

function sessionInitials(session: CustomerSession): string {
  return session.displayName
    .split(/[\\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase() || "CU";
}

function Sidebar({
  pathname,
  session,
  onSignOut,
}: {
  pathname: string;
  session: CustomerSession;
  onSignOut: () => void;
}) {
  const initials = sessionInitials(session);
  return (
    <aside className="hidden w-[246px] shrink-0 flex-col bg-ink px-4 py-5 text-white md:flex">
      <div className="flex items-center justify-between px-2">
        <Link href="/dashboard" className="flex items-center gap-2.5">
          <span className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-lime text-ink">
            <span className="font-mono-ui text-sm font-black">F</span>
            <span className="absolute bottom-1 right-1 h-1.5 w-1.5 rounded-full bg-ink" />
          </span>
          <span>
            <span className="block text-[15px] font-bold tracking-[-0.03em]">fincore</span>
            <span className="font-mono-ui block text-[8px] uppercase tracking-[0.16em] text-[#8998a6]">customer / live session</span>
          </span>
        </Link>
        <span className="rounded-lg border border-[#2c4258] px-2 py-1 font-mono-ui text-[8px] uppercase tracking-[0.12em] text-[#aeb9c2]">AUTH</span>
      </div>

      <div className="mt-7 rounded-2xl border border-[#2c4258] bg-[#152940] p-3">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-lime text-[10px] font-bold text-ink">{initials}</span>
          <div className="min-w-0">
            <p className="truncate text-xs font-semibold text-white">{session.displayName}</p>
            <p className="font-mono-ui text-[9px] uppercase tracking-[0.11em] text-[#8ea0af]">Authenticated customer</p>
          </div>
        </div>
        {session.email && <p className="mt-2 truncate text-[10px] text-[#8ea0af]">{session.email}</p>}
      </div>

      <div className="mt-8">
        <p className="font-mono-ui mb-2 px-3 text-[9px] font-semibold uppercase tracking-[0.18em] text-[#6f8496]">Customer space</p>
        <nav className="space-y-1">{customerNav.map((item) => <NavItem key={item.href} {...item} pathname={pathname} />)}</nav>
      </div>

      <div className="mt-auto border-t border-[#2b4055] pt-4">
        <Link href="/profile" className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-[#aeb9c2] hover:bg-[#1a2d41] hover:text-white">
          <Settings2 size={16} /><span>Profile & security</span>
        </Link>
        <button onClick={onSignOut} className="mt-1 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-[#aeb9c2] hover:bg-[#1a2d41] hover:text-white">
          <LogOut size={16} /><span>Sign out</span>
        </button>
        <p className="mt-4 px-3 font-mono-ui text-[9px] leading-4 text-[#687d8f]">Educational simulation.<br />No real money is handled.</p>
      </div>
    </aside>
  );
}

function MobileHeader({
  pathname,
  setMenuOpen,
  session,
}: {
  pathname: string;
  setMenuOpen: (value: boolean) => void;
  session: CustomerSession;
}) {
  return (
    <div className="flex items-center justify-between border-b border-[#dfe1da] bg-[#fbfaf6] px-4 py-3 md:hidden">
      <button onClick={() => setMenuOpen(true)} className="rounded-lg p-2 text-ink hover:bg-[#ecece6]" aria-label="Open navigation"><Menu size={19} /></button>
      <Link href="/dashboard" className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-lime font-mono-ui text-xs font-black text-ink">F</span>
        <span className="text-sm font-bold tracking-[-0.03em]">fincore</span>
      </Link>
      <Link href="/profile" className="flex h-8 w-8 items-center justify-center rounded-full bg-ink text-[10px] font-bold text-lime">{sessionInitials(session)}</Link>
    </div>
  );
}

function MobileMenu({
  open,
  pathname,
  setOpen,
  session,
  onSignOut,
}: {
  open: boolean;
  pathname: string;
  setOpen: (value: boolean) => void;
  session: CustomerSession;
  onSignOut: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex md:hidden">
      <button className="absolute inset-0 bg-ink/40" onClick={() => setOpen(false)} aria-label="Close navigation" />
      <div className="relative flex w-[280px] flex-col bg-ink p-4 text-white">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-lime font-mono-ui text-xs font-black text-ink">F</span>
            <span className="font-bold">fincore</span>
          </div>
          <button onClick={() => setOpen(false)} className="rounded-lg p-2 text-[#aeb9c2]" aria-label="Close navigation"><X size={18} /></button>
        </div>
        <div className="mt-6 rounded-2xl border border-[#2c4258] bg-[#152940] p-3">
          <p className="text-xs font-semibold">{session.displayName}</p>
          <p className="mt-1 font-mono-ui text-[9px] uppercase tracking-[0.11em] text-[#8ea0af]">Authenticated customer</p>
        </div>
        <nav className="mt-7 space-y-1">
          {customerNav.map((item) => (
            <div key={item.href} onClick={() => setOpen(false)}>
              <NavItem {...item} pathname={pathname} />
            </div>
          ))}
        </nav>
        <div className="mt-auto border-t border-[#2b4055] pt-4">
          <button onClick={onSignOut} className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13px] text-[#aeb9c2] hover:bg-[#1a2d41] hover:text-white">
            <LogOut size={16} /><span>Sign out</span>
          </button>
          <p className="mt-4 px-3 font-mono-ui text-[9px] leading-4 text-[#687d8f]">Educational simulation. No real money is handled.</p>
        </div>
      </div>
    </div>
  );
}

function DemoToolbar({ dataMode, setDataMode }: { dataMode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  return <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#dfe1da] bg-white/70 px-2.5 py-2 shadow-soft"><span className="font-mono-ui px-1 text-[9px] font-bold uppercase tracking-[0.12em] text-[#7d8a92]">Demo state</span>{(['live', 'loading', 'empty', 'error'] as const).map((mode) => <button key={mode} onClick={() => setDataMode(mode)} className={cn('rounded-lg px-2.5 py-1.5 text-[10px] font-semibold capitalize transition', dataMode === mode ? 'bg-ink text-white' : 'text-[#72808a] hover:bg-[#eef0ea]')}>{mode}</button>)}</div>;
}

function AccessDenied() {
  return <div className="mx-auto flex min-h-[58vh] max-w-xl flex-col items-center justify-center rounded-3xl border border-[#dfe1da] bg-white px-7 text-center shadow-card"><span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#fff6dc] text-[#aa7607]"><LockKeyhole size={24} /></span><p className="font-mono-ui mt-5 text-[10px] font-bold uppercase tracking-[0.16em] text-[#8a969d]">403 / role boundary</p><h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-ink">This space is reserved for operations.</h2><p className="mt-3 max-w-md text-sm leading-6 text-[#71808c]">The customer persona can’t open investigations or change risk decisions. Switch the demo persona in the left rail to preview the operations portal.</p><div className="mt-6 flex items-center gap-2 rounded-xl border border-[#eadcae] bg-[#fffaf0] px-3 py-2.5 text-left text-xs text-[#8c6b1b]"><AlertCircle size={15} className="shrink-0" /> Authorization is enforced by the API in a real deployment.</div></div>;
}

function PageHeader({ title, eyebrow, description, action }: { title: string; eyebrow: string; description: string; action?: React.ReactNode }) {
  return <div className="mb-6 flex flex-col justify-between gap-4 lg:flex-row lg:items-end"><div><p className="font-mono-ui mb-2 text-[10px] font-bold uppercase tracking-[0.18em] text-[#7d8a92]">{eyebrow}</p><h1 className="text-[30px] font-semibold leading-[1.06] tracking-[-0.055em] text-ink sm:text-[38px]">{title}</h1><p className="mt-2 max-w-xl text-sm leading-6 text-[#71808c]">{description}</p></div>{action}</div>;
}

function StateGate({ mode, children, emptyTitle, emptyDetail, onRetry }: { mode: 'live' | 'loading' | 'empty' | 'error'; children: React.ReactNode; emptyTitle?: string; emptyDetail?: string; onRetry?: () => void }) {
  if (mode === 'loading') return <LoadingState />;
  if (mode === 'empty') return <EmptyState title={emptyTitle ?? 'Nothing here yet'} detail={emptyDetail ?? 'When new activity appears, it will show up in this space.'} />;
  if (mode === 'error') return <ErrorState onRetry={onRetry} />;
  return <>{children}</>;
}

function Dashboard({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const { data } = useQuery({ queryKey: ['dashboard'], queryFn: async () => ({ available: '23440.45', ledger: '24680.45', held: '1240.00' }), initialData: { available: '23440.45', ledger: '24680.45', held: '1240.00' } });
  return <div className="animate-in"><PageHeader title="Your wallet, in plain sight." eyebrow="Customer dashboard" description="A calm view of what is available, what is moving, and what needs your attention." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="Your dashboard is quiet" emptyDetail="There is no wallet activity to show yet. Start by adding a beneficiary or making a transfer." onRetry={() => setDataMode('live')}><div className="grid gap-4 xl:grid-cols-[1.65fr_1fr]"><div className="balance-glow relative overflow-hidden rounded-3xl p-6 text-white shadow-card sm:p-8"><div className="absolute -right-16 -top-20 h-56 w-56 rounded-full border-[30px] border-[#253b50] opacity-60" /><div className="absolute bottom-5 right-8 h-20 w-20 rounded-full border border-[#b7f36b]/30" /><div className="relative"><div className="flex items-start justify-between"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.18em] text-[#97aaba]">Available balance</p><p className="mt-5 font-mono-ui text-4xl font-bold tracking-[-0.07em] text-lime sm:text-5xl">{formatINR(data.available)}</p><div className="mt-3 flex items-center gap-2 text-xs text-[#b5c4cf]"><span className="h-1.5 w-1.5 rounded-full bg-lime" />Ready to spend from Main wallet</div></div><span className="rounded-xl border border-[#547063] bg-[#1c3942] px-2.5 py-1.5 font-mono-ui text-[9px] uppercase tracking-[0.13em] text-[#c9f5a0]">INR · LIVE</span></div><div className="mt-12 grid max-w-md grid-cols-2 gap-8 border-t border-[#31485c] pt-4 sm:grid-cols-3"><div><p className="font-mono-ui text-[9px] uppercase tracking-[0.14em] text-[#8399a8]">Ledger balance</p><p className="mt-1 text-sm font-semibold">{formatINR(data.ledger)}</p></div><div><p className="font-mono-ui text-[9px] uppercase tracking-[0.14em] text-[#8399a8]">Held</p><p className="mt-1 text-sm font-semibold">{formatINR(data.held)}</p></div><div className="col-span-2 sm:col-span-1"><p className="font-mono-ui text-[9px] uppercase tracking-[0.14em] text-[#8399a8]">As of</p><p className="mt-1 text-sm font-semibold">04 Dec 2026 · 10:25</p></div></div><div className="mt-7 flex flex-wrap gap-2"><Link href="/transfers/new"><Button variant="lime" size="sm"><Send size={14} /> Make a transfer</Button></Link><Link href="/statements"><Button variant="ghost" size="sm" className="border border-[#3b5266] text-[#dce6ed] hover:bg-[#20364b] hover:text-white">View statement <ArrowRight size={14} /></Button></Link></div></div></div><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1"><MetricCard label="Money moving" value="₹1,299.00" detail="1 transfer is processing" tone="amber" icon={<Clock3 size={15} />} /><MetricCard label="Needs attention" value="2 items" detail="Review a card payment and profile detail" tone="coral" icon={<Bell size={15} />} /></div></div><div className="mt-8 grid gap-8 xl:grid-cols-[1.45fr_1fr]"><section><SectionLabel eyebrow="Latest movement" title="Recent activity" meta="The latest five wallet events, newest first." action={<Link href="/transactions" className="flex items-center gap-1 text-xs font-semibold text-ink hover:text-[#47606f]">View all <ArrowRight size={14} /></Link>} /><div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">{transactions.slice(0, 5).map((tx) => <TransactionRow key={tx.id} tx={tx} />)}</div></section><section><SectionLabel eyebrow="Shortcuts" title="Common actions" meta="The things you usually do after checking your balance." /><div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-1"><QuickAction href="/beneficiaries" icon={<Users size={17} />} title="Manage beneficiaries" detail="Add or remove a saved recipient" /><QuickAction href="/disputes" icon={<ShieldAlert size={17} />} title="Raise a dispute" detail="Tell us about a transaction" /><QuickAction href="/wallets" icon={<Wallet size={17} />} title="Explore wallets" detail="See balances, holds, and details" /></div></section></div><div className="mt-8 rounded-2xl border border-[#dfe1da] bg-[#f0f5e7] p-4 sm:p-5"><div className="flex items-start gap-3"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-lime text-ink"><Sparkles size={17} /></span><div><p className="text-sm font-semibold text-ink">A note about this simulation</p><p className="mt-1 text-xs leading-5 text-[#60716c]">FinCore is a safe learning environment. Values are mocked, balances are not authoritative, and no real money moves through this screen.</p></div></div></div></StateGate></div>;
}

function QuickAction({ href, icon, title, detail }: { href: string; icon: React.ReactNode; title: string; detail: string }) {
  return <Link href={href} className="group flex items-center gap-3 rounded-2xl border border-[#dfe1da] bg-white p-3.5 shadow-soft transition hover:-translate-y-0.5 hover:border-[#bbc2ba]"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#eff4ea] text-ink transition group-hover:bg-lime">{icon}</span><span className="min-w-0"><span className="block text-sm font-semibold text-ink">{title}</span><span className="mt-0.5 block truncate text-xs text-[#7b8790]">{detail}</span></span><ChevronRight size={15} className="ml-auto text-[#a4adb0] transition group-hover:translate-x-0.5 group-hover:text-ink" /></Link>;
}

function TransactionRow({ tx, compact = false }: { tx: typeof transactions[number]; compact?: boolean }) {
  const positive = Number(tx.amount) > 0;
  return <div className="flex items-center gap-3 border-b border-[#eef0ea] px-4 py-3.5 last:border-b-0"><span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', positive ? 'bg-[#e7f8ee] text-[#2a9c71]' : 'bg-[#eef2f5] text-[#607586]')}>{positive ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}</span><div className="min-w-0 flex-1"><div className="flex items-center gap-2"><p className="truncate text-sm font-semibold text-ink">{tx.merchant}</p>{!compact && <span className="hidden rounded bg-[#f0f1ed] px-1.5 py-0.5 font-mono-ui text-[9px] text-[#859096] sm:inline">{tx.id}</span>}</div><p className="mt-0.5 text-xs text-[#7f8b92]">{tx.type} · {formatDate(tx.date)}</p></div><div className="text-right"><p className={cn('font-mono-ui text-sm font-semibold', positive ? 'text-[#23835e]' : 'text-ink')}>{positive ? '+' : ''}{formatINR(tx.amount)}</p><StatusBadge status={tx.status} /></div></div>;
}

function WalletsPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  return <div className="animate-in"><PageHeader title="Wallets" eyebrow="Money spaces" description="Keep your everyday balance, savings goals, and held funds easy to understand." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="No wallets yet" emptyDetail="Your wallet spaces will appear here once the account setup is complete." onRetry={() => setDataMode('live')}><div className="grid gap-4 lg:grid-cols-3">{wallets.map((wallet) => <Link key={wallet.id} href={`/wallets/${wallet.id}`} className="group relative overflow-hidden rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft transition hover:-translate-y-1 hover:shadow-card"><div className={cn('absolute right-0 top-0 h-24 w-24 rounded-bl-[70px] opacity-30', wallet.accent === 'lime' && 'bg-lime', wallet.accent === 'blue' && 'bg-[#9db5ff]', wallet.accent === 'coral' && 'bg-[#ffb6a9]')} /><div className="relative"><div className="flex items-start justify-between"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#f0f2ed] text-ink"><Wallet size={18} /></span><StatusBadge status={wallet.status} /></div><p className="mt-7 text-base font-semibold text-ink">{wallet.name}</p><p className="mt-1 text-xs text-[#7b8790]">{wallet.type}</p><p className="mt-6 font-mono-ui text-2xl font-bold tracking-[-0.06em] text-ink">{formatINR(wallet.available)}</p><p className="mt-1 text-xs text-[#7b8790]">available · {formatINR(wallet.held)} held</p><div className="mt-6 flex items-center justify-between border-t border-[#eef0ea] pt-3 text-xs font-semibold text-[#687780]"><span>View details</span><ArrowRight size={15} className="transition group-hover:translate-x-1 group-hover:text-ink" /></div></div></Link>)}</div><div className="mt-8 grid gap-8 xl:grid-cols-[1.2fr_0.8fr]"><section><SectionLabel eyebrow="Balance rhythm" title="Monthly movement" meta="Mocked net movement across all wallets." /><div className="rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft"><div className="flex items-end justify-between"><div><p className="font-mono-ui text-3xl font-bold tracking-[-0.06em] text-ink">+₹18,420.00</p><p className="mt-1 text-xs text-[#7b8790]">Net movement · December 2026</p></div><StatusBadge status="COMPLETED" label="Healthy" /></div><div className="mt-8 flex h-36 items-end gap-2">{[45, 60, 38, 72, 56, 86, 68, 98, 75, 82, 64, 92].map((height, index) => <div key={index} className="group flex flex-1 flex-col items-center gap-2"><div className="w-full rounded-t-lg bg-[#dce8d5] transition group-hover:bg-lime" style={{ height: `${height}%` }} /><span className="font-mono-ui text-[8px] text-[#89949b]">{['J','F','M','A','M','J','J','A','S','O','N','D'][index]}</span></div>)}</div></div></section><section><SectionLabel eyebrow="How it works" title="Balance vocabulary" meta="The terms your API contract exposes." /><div className="space-y-3">{[['Ledger balance', 'Everything posted to this wallet.', '₹68,430.45'], ['Held', 'Temporarily reserved for a pending event.', '₹1,240.00'], ['Available', 'Ledger less holds. Ready for a new transfer.', '₹23,440.45']].map(([label, detail, value], index) => <div key={label} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-center justify-between"><p className="text-sm font-semibold text-ink">{label}</p><span className="font-mono-ui text-sm font-semibold text-ink">{value}</span></div><p className="mt-1 text-xs leading-5 text-[#7b8790]">{detail}</p><div className="mt-3 h-1.5 overflow-hidden rounded-full bg-[#eef0ea]"><div className={cn('h-full rounded-full', index === 0 ? 'w-[82%] bg-ink' : index === 1 ? 'w-[18%] bg-amber' : 'w-[67%] bg-lime')} /></div></div>)}</div></section></div></StateGate></div>;
}

function WalletDetailPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  return <div className="animate-in"><PageHeader title="Main wallet" eyebrow="Wallet detail · Personal INR" description="Balance detail, holds, and the latest transaction history for this wallet." action={<div className="flex gap-2"><Link href="/wallets"><Button variant="secondary" size="sm"><ArrowLeft size={14} /> All wallets</Button></Link><DemoToolbar dataMode={mode} setDataMode={setDataMode} /></div>} /><StateGate mode={mode} emptyTitle="This wallet has no activity" emptyDetail="Once the first wallet event posts, its timeline will appear here." onRetry={() => setDataMode('live')}><div className="grid gap-4 sm:grid-cols-3"><MetricCard label="Available" value="₹23,440.45" detail="Ready for new transfers" tone="jade" icon={<Check size={15} />} /><MetricCard label="Ledger" value="₹24,680.45" detail="Posted balance" tone="ink" icon={<Landmark size={15} />} /><MetricCard label="Held" value="₹1,240.00" detail="1 processing transfer" tone="amber" icon={<Clock3 size={15} />} /></div><div className="mt-8 grid gap-8 xl:grid-cols-[1.25fr_0.75fr]"><section><SectionLabel eyebrow="Wallet timeline" title="Transaction history" action={<Link href="/transactions" className="text-xs font-semibold text-ink">Full activity <ArrowRight size={14} className="ml-1 inline" /></Link>} /><div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">{transactions.map((tx) => <TransactionRow key={tx.id} tx={tx} />)}</div></section><section><SectionLabel eyebrow="Reserved funds" title="Active holds" meta="Held amounts are not available for new transfers." /><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-start gap-3"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff6dc] text-[#a97809]"><Clock3 size={17} /></span><div className="min-w-0"><p className="text-sm font-semibold text-ink">Cloudnine Internet</p><p className="mt-1 text-xs leading-5 text-[#7b8790]">A provider confirmation is still pending. The hold will release automatically when the API returns a final state.</p><p className="mt-4 font-mono-ui text-xl font-bold text-ink">₹1,240.00</p></div></div><div className="mt-5 border-t border-[#eef0ea] pt-3 text-xs text-[#7b8790]">Created 01 Dec 2026 · <span className="font-mono-ui">TRF-0181</span></div></div><div className="mt-3 rounded-2xl border border-[#dfe1da] bg-[#f0f5e7] p-4 text-xs leading-5 text-[#60716c]"><span className="font-semibold text-ink">Tip:</span> A held amount is not a fee. It is a temporary reservation while a payment is still processing.</div></section></div></StateGate></div>;
}

function TransfersPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const [filter, setFilter] = useState('ALL');
  const filtered = transfers.filter((transfer) => filter === 'ALL' || transfer.status === filter);
  return <div className="animate-in"><PageHeader title="Transfers" eyebrow="Money movement" description="Review simulated transfers and start a new one when you are ready." action={<div className="flex flex-wrap gap-2"><DemoToolbar dataMode={mode} setDataMode={setDataMode} /><Link href="/transfers/new"><Button variant="lime" size="sm"><Plus size={14} /> New transfer</Button></Link></div>} /><StateGate mode={mode} emptyTitle="No transfers found" emptyDetail="Try another status filter or start a new transfer from the button above." onRetry={() => setDataMode('live')}><div className="mb-4 flex flex-wrap items-center gap-2"><span className="font-mono-ui mr-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#7d8a92]">Status</span>{['ALL','COMPLETED','PROCESSING','FAILED','CANCELLED'].map((status) => <button key={status} onClick={() => setFilter(status)} className={cn('rounded-lg border px-3 py-1.5 text-[10px] font-bold uppercase tracking-[0.08em]', filter === status ? 'border-ink bg-ink text-white' : 'border-[#d7dad3] bg-white text-[#71808c] hover:border-ink')}>{status === 'ALL' ? 'All transfers' : status.toLowerCase()}</button>)}</div><div className="overflow-x-auto rounded-2xl border border-[#dfe1da] bg-white shadow-soft"><table className="w-full min-w-[720px] border-collapse text-left"><thead><tr className="border-b border-[#eef0ea] bg-[#fbfbf8] font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#859096]"><th className="px-4 py-3 font-semibold">Transfer</th><th className="px-4 py-3 font-semibold">Created</th><th className="px-4 py-3 font-semibold">Amount</th><th className="px-4 py-3 font-semibold">Status</th><th className="px-4 py-3 font-semibold"></th></tr></thead><tbody>{filtered.map((transfer) => <tr key={transfer.id} className="border-b border-[#eef0ea] last:border-b-0 hover:bg-[#fcfcf9]"><td className="px-4 py-4"><div className="flex items-center gap-3"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eef2f5] text-ink"><Send size={14} /></span><div><p className="text-sm font-semibold text-ink">{transfer.recipient}</p><p className="font-mono-ui mt-0.5 text-[10px] text-[#89949b]">{transfer.id} · {transfer.reference}</p></div></div></td><td className="px-4 py-4 text-xs text-[#71808c]">{formatDate(transfer.date)}<br /><span className="font-mono-ui text-[10px]">{formatTime(transfer.date)}</span></td><td className="px-4 py-4 font-mono-ui text-sm font-semibold text-ink">{formatINR(transfer.amount)}</td><td className="px-4 py-4"><StatusBadge status={transfer.status} /></td><td className="px-4 py-4 text-right"><button className="rounded-lg p-2 text-[#849097] hover:bg-[#eef0ea] hover:text-ink" aria-label={`More actions for ${transfer.id}`}><MoreHorizontal size={17} /></button></td></tr>)}</tbody></table></div><div className="mt-3 flex items-center justify-between text-xs text-[#7b8790]"><span>Showing {filtered.length} of 12 transfers</span><div className="flex gap-1"><button className="rounded-lg border border-[#d7dad3] bg-white px-2.5 py-1.5 font-semibold text-[#a0a9ad]">Previous</button><button className="rounded-lg border border-[#d7dad3] bg-white px-2.5 py-1.5 font-semibold text-ink">Next</button></div></div><div className="mt-8 grid gap-3 md:grid-cols-3"><StateLegend status="PENDING_CONFIRMATION" title="Waiting for confirmation" detail="The request is ready for review." /><StateLegend status="PROCESSING" title="In progress" detail="The provider has not returned a final state." /><StateLegend status="FAILED" title="Safe error" detail="Show a reason without revealing internals." /></div></StateGate></div>;
}

function StateLegend({ status, title, detail }: { status: string; title: string; detail: string }) {
  return <div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><StatusBadge status={status} /><p className="mt-3 text-sm font-semibold text-ink">{title}</p><p className="mt-1 text-xs leading-5 text-[#7b8790]">{detail}</p></div>;
}

function TransferPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  return <div className="animate-in"><PageHeader title="New transfer" eyebrow="Money movement" description="Enter the details, review them, and confirm only when everything looks right." action={<div className="flex gap-2"><Link href="/transfers"><Button variant="secondary" size="sm"><ArrowLeft size={14} /> Transfers</Button></Link><DemoToolbar dataMode={mode} setDataMode={setDataMode} /></div>} /><StateGate mode={mode} emptyTitle="Transfers are temporarily unavailable" emptyDetail="There is no transfer form to show while the mock API is empty." onRetry={() => setDataMode('live')}><TransferForm /></StateGate></div>;
}

function TransferForm() {
  const [step, setStep] = useState<'form' | 'review' | 'processing' | 'success'>('form');
  const [draft, setDraft] = useState<TransferInput | null>(null);
  const [idempotencyKey] = useState(() => `idem_demo_${Math.random().toString(36).slice(2, 9)}`);
  const { register, handleSubmit, formState: { errors } } = useForm<TransferInput>({ resolver: zodResolver(transferSchema), defaultValues: { source: 'wallet-main', destination: 'riya@upi', amount: '', note: '' } });
  const onSubmit = (values: TransferInput) => { setDraft(values); setStep('review'); };
  const confirm = () => { setStep('processing'); window.setTimeout(() => setStep('success'), 1200); };
  if (step === 'success') return <div className="mx-auto max-w-2xl rounded-3xl border border-[#bce7cd] bg-white p-7 text-center shadow-card sm:p-10"><span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[#e7f8ee] text-[#2a9c71]"><Check size={30} /></span><p className="font-mono-ui mt-6 text-[10px] font-bold uppercase tracking-[0.16em] text-[#7d8a92]">Transfer accepted</p><h2 className="mt-2 text-3xl font-semibold tracking-[-0.05em] text-ink">Your transfer is processing.</h2><p className="mx-auto mt-3 max-w-md text-sm leading-6 text-[#71808c]">We will only mark this completed when the provider confirms it. You can leave this page and follow the status in Transfers.</p><div className="mx-auto mt-6 max-w-sm rounded-2xl bg-[#f7f8f4] p-4 text-left"><div className="flex items-center justify-between border-b border-[#e2e5de] pb-3"><span className="text-xs text-[#71808c]">Amount</span><span className="font-mono-ui text-sm font-bold text-ink">{formatINR(draft?.amount ?? '0')}</span></div><div className="flex items-center justify-between pt-3"><span className="text-xs text-[#71808c]">Status</span><StatusBadge status="PROCESSING" /></div></div><div className="mt-6 flex justify-center gap-2"><Link href="/transfers"><Button variant="primary">View transfer</Button></Link><Link href="/dashboard"><Button variant="secondary">Back to dashboard</Button></Link></div></div>;
  if (step === 'review' && draft) return <div className="mx-auto max-w-3xl"><div className="grid gap-5 lg:grid-cols-[1fr_280px]"><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-center justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.16em] text-[#7d8a92]">Step 02 / 02</p><h2 className="mt-1 text-xl font-semibold tracking-[-0.03em] text-ink">Review before anything moves.</h2></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef4e7] text-ink"><ShieldCheck size={17} /></span></div><div className="mt-6 space-y-4">{[['From', draft.source === 'wallet-main' ? 'Main wallet · Available ₹23,440.45' : draft.source], ['To', draft.destination], ['Amount', formatINR(draft.amount)], ['Note', draft.note || 'No note added']].map(([label, value]) => <div key={label} className="flex items-start justify-between gap-5 border-b border-[#eef0ea] pb-3 last:border-b-0"><span className="text-xs text-[#7b8790]">{label}</span><span className="max-w-[65%] text-right text-sm font-semibold text-ink">{value}</span></div>)}</div><div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end"><Button variant="secondary" onClick={() => setStep('form')}>Edit details</Button><Button variant="lime" onClick={confirm}>Confirm transfer <ArrowRight size={15} /></Button></div></div><div className="rounded-3xl border border-[#dfe1da] bg-[#f0f5e7] p-5"><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#6b7c71]">Safe to confirm</p><p className="mt-3 text-sm font-semibold leading-5 text-ink">Double clicks are guarded.</p><p className="mt-2 text-xs leading-5 text-[#60716c]">One idempotency key is created for this request and reused if the network asks you to retry.</p><p className="mt-5 border-t border-[#d8e3cf] pt-3 font-mono-ui text-[10px] text-[#718279]">{idempotencyKey}</p></div></div></div>;
  return <div className="mx-auto max-w-3xl"><div className="grid gap-5 lg:grid-cols-[1fr_280px]"><form onSubmit={handleSubmit(onSubmit)} className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-center justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.16em] text-[#7d8a92]">Step 01 / 02</p><h2 className="mt-1 text-xl font-semibold tracking-[-0.03em] text-ink">Where should the money go?</h2></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#eef4e7] text-ink"><Send size={17} /></span></div><div className="mt-6 space-y-5"><SelectField label="From wallet" options={[{ value: 'wallet-main', label: 'Main wallet · Available ₹23,440.45' }, { value: 'wallet-travel', label: 'Travel wallet · Available ₹8,750.00' }]} /><label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">Destination</span><select {...register('destination')} className="w-full rounded-xl border border-[#d7dad3] bg-white px-3.5 py-3 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]"><option value="riya@upi">Riya Sharma · riya@upi</option><option value="northstar@upi">Northstar Studio · northstar@upi</option><option value="cloudnine.in">Cloudnine Internet · cloudnine.in</option></select>{errors.destination && <span className="mt-1 block text-xs text-coral">{errors.destination.message}</span>}</label><Field label="Amount" placeholder="0.00" inputMode="decimal" prefix="₹" {...register('amount')} error={errors.amount?.message} hint="INR · positive amount · up to 2 decimal places" /><Field label="Note (optional)" placeholder="What is this transfer for?" {...register('note')} error={errors.note?.message} /></div><div className="mt-6 flex justify-end"><Button type="submit" variant="lime">Review transfer <ArrowRight size={15} /></Button></div></form><div className="rounded-3xl border border-[#dfe1da] bg-[#f7f8f4] p-5"><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Before you submit</p><ul className="mt-4 space-y-4">{['Check the destination carefully.', 'Keep enough available balance for the amount.', 'Your transfer stays pending until the API confirms it.'].map((item, index) => <li key={item} className="flex gap-2.5 text-xs leading-5 text-[#687780]"><span className="font-mono-ui flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-white text-[10px] font-bold text-ink">0{index + 1}</span>{item}</li>)}</ul></div></div></div>;
}

function BeneficiariesPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const [items, setItems] = useState(seedBeneficiaries);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const { register, handleSubmit, reset, setValue, formState: { errors } } = useForm<BeneficiaryInput>({ resolver: zodResolver(beneficiarySchema) });
  const onSubmit = (values: BeneficiaryInput) => { if (editingId) setItems((current) => current.map((item) => item.id === editingId ? { ...item, name: values.name, reference: values.accountReference } : item)); else setItems((current) => [...current, { id: `ben-${Date.now()}`, name: values.name, reference: values.accountReference, kind: 'UPI', lastUsed: 'Just now', verified: false }]); setSaved(true); setEditingId(null); reset(); };
  const editItem = (item: typeof seedBeneficiaries[number]) => { setEditingId(item.id); setValue('name', item.name); setValue('accountReference', item.reference); setSaved(false); };
  return <div className="animate-in"><PageHeader title="Beneficiaries" eyebrow="Saved destinations" description="Keep trusted recipients close and remove old ones when they are no longer needed." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="No beneficiaries yet" emptyDetail="Add a trusted recipient to make your next transfer quicker." onRetry={() => setDataMode('live')}><div className="grid gap-8 xl:grid-cols-[1.3fr_0.7fr]"><section><SectionLabel eyebrow={`${items.length} saved destinations`} title="Your beneficiaries" meta="A beneficiary is a destination, not a payment authorization." /><div className="space-y-3">{items.map((item) => <div key={item.id} className="flex items-center gap-3 rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#eef2f5] text-sm font-bold text-ink">{item.name.split(' ').map((part) => part[0]).join('').slice(0, 2)}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-ink">{item.name}</p>{item.verified && <span className="flex items-center gap-1 text-[10px] font-semibold text-[#2a9c71]"><ShieldCheck size={12} /> Verified</span>}</div><p className="mt-1 font-mono-ui text-[10px] text-[#7b8790]">{item.reference} · {item.kind} · Last used {item.lastUsed}</p></div><div className="flex gap-1"><button onClick={() => editItem(item)} className="rounded-lg p-2 text-[#829099] hover:bg-[#eef0ea] hover:text-ink" aria-label={`Edit ${item.name}`}><Pencil size={15} /></button><button onClick={() => setItems((current) => current.filter((entry) => entry.id !== item.id))} className="rounded-lg p-2 text-[#829099] hover:bg-[#fff0ee] hover:text-coral" aria-label={`Remove ${item.name}`}><X size={15} /></button></div></div>)}</div></section><section><div className="rounded-3xl border border-[#dfe1da] bg-white p-5 shadow-card"><div className="flex items-start justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">{editingId ? 'Edit destination' : 'New destination'}</p><h2 className="mt-1 text-lg font-semibold tracking-[-0.03em] text-ink">{editingId ? 'Update beneficiary' : 'Add a beneficiary'}</h2></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime text-ink"><Plus size={17} /></span></div>{saved && <div className="mt-4"><SuccessNote>Beneficiary saved. The API would verify the account reference before a real transfer.</SuccessNote></div>}<form onSubmit={handleSubmit(onSubmit)} className="mt-5 space-y-4"><Field label="Name" placeholder="e.g. Riya Sharma" {...register('name')} error={errors.name?.message} /><Field label="Account reference" placeholder="e.g. riya@upi" {...register('accountReference')} error={errors.accountReference?.message} hint="UPI ID, bank reference, or other destination identifier" /><div className="flex justify-end gap-2 pt-2">{editingId && <Button variant="ghost" onClick={() => { setEditingId(null); reset(); }}>Cancel</Button>}<Button type="submit" variant="lime">{editingId ? 'Save changes' : 'Add beneficiary'} <ArrowRight size={15} /></Button></div></form></div><div className="mt-3 rounded-2xl border border-[#dfe1da] bg-[#f0f5e7] p-4 text-xs leading-5 text-[#60716c]"><span className="font-semibold text-ink">Good to know:</span> Removing a beneficiary does not cancel a transfer that is already processing.</div></section></div></StateGate></div>;
}

function TransactionsPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const [query, setQuery] = useState('');
  const filtered = transactions.filter((tx) => `${tx.merchant} ${tx.id} ${tx.category}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="animate-in"><PageHeader title="Activity" eyebrow="Transaction history" description="Search every wallet movement with its status and source." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="No matching activity" emptyDetail="Try a different merchant, transaction ID, or category." onRetry={() => setDataMode('live')}><div className="mb-4 flex flex-col gap-2 sm:flex-row"><div className="relative flex-1"><Search size={16} className="absolute left-3 top-3.5 text-[#8a969d]" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search merchant, ID, or category" className="w-full rounded-xl border border-[#d7dad3] bg-white py-3 pl-9 pr-3 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]" /></div><Button variant="secondary"><SlidersHorizontal size={15} /> Filters <span className="rounded bg-[#eef0ea] px-1.5 py-0.5 font-mono-ui text-[9px]">2</span></Button></div><div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">{filtered.map((tx) => <TransactionRow key={tx.id} tx={tx} />)}</div><div className="mt-3 flex items-center justify-between text-xs text-[#7b8790]"><span>{filtered.length} transactions in this view</span><span className="font-mono-ui">Page 1 / 4</span></div></StateGate></div>;
}

function StatementsPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const [period, setPeriod] = useState('dec');
  return <div className="animate-in"><PageHeader title="Statements" eyebrow="Monthly records" description="Choose a period, review the summary, and download a clean statement." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="Statements are not ready" emptyDetail="A statement will be available once your first monthly period closes." onRetry={() => setDataMode('live')}><div className="mb-5 flex flex-wrap items-end gap-3 rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><SelectField label="Statement period" value={period} onChange={setPeriod} options={[{ value: 'dec', label: '01 Dec — 31 Dec 2026' }, { value: 'nov', label: '01 Nov — 30 Nov 2026' }, { value: 'oct', label: '01 Oct — 31 Oct 2026' }]} /><Button variant="lime" className="sm:mb-0"><Download size={15} /> Download PDF</Button></div><div className="grid gap-5 lg:grid-cols-[1fr_300px]"><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-start justify-between border-b border-[#eef0ea] pb-5"><div><div className="flex items-center gap-2"><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-ink text-lime"><FileText size={17} /></span><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.13em] text-[#7d8a92]">FinCore statement</p><p className="text-sm font-semibold text-ink">December 2026</p></div></div></div><span className="font-mono-ui text-[10px] text-[#859096]">CUS-10382</span></div><div className="grid gap-5 py-6 sm:grid-cols-3"><div><p className="text-xs text-[#7b8790]">Opening balance</p><p className="mt-1 font-mono-ui text-lg font-bold text-ink">₹18,620.45</p></div><div><p className="text-xs text-[#7b8790]">Money in</p><p className="mt-1 font-mono-ui text-lg font-bold text-[#23835e]">+₹68,000.00</p></div><div><p className="text-xs text-[#7b8790]">Money out</p><p className="mt-1 font-mono-ui text-lg font-bold text-ink">-₹61,940.00</p></div></div><div className="rounded-2xl bg-[#f7f8f4] p-4"><div className="flex items-center justify-between"><span className="text-xs font-semibold text-ink">Closing balance</span><span className="font-mono-ui text-xl font-bold text-ink">₹24,680.45</span></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-[#dfe6da]"><div className="h-full w-[68%] rounded-full bg-lime" /></div><div className="mt-2 flex justify-between text-[10px] text-[#7b8790]"><span>42 transactions</span><span>Issued 04 Dec 2026</span></div></div></div><div className="space-y-3"><div className="rounded-2xl border border-[#dfe1da] bg-[#102033] p-5 text-white"><p className="font-mono-ui text-[10px] uppercase tracking-[0.14em] text-[#92a5b4]">Statement note</p><p className="mt-3 text-sm font-semibold leading-6">Statements are records of simulated activity, not bank documents.</p><p className="mt-2 text-xs leading-5 text-[#abbac5]">The PDF action is a UI placeholder until a statement API is connected.</p></div><div className="rounded-2xl border border-[#dfe1da] bg-white p-4"><div className="flex items-center gap-2"><BookOpen size={15} className="text-ink" /><p className="text-sm font-semibold text-ink">Need a specific transaction?</p></div><p className="mt-2 text-xs leading-5 text-[#7b8790]">Use Activity for transaction-level detail and status.</p><Link href="/transactions" className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-ink">Open activity <ArrowRight size={14} /></Link></div></div></div></StateGate></div>;
}

function DisputesPage({ mode, setDataMode }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void }) {
  const [submitted, setSubmitted] = useState(false);
  const { register, handleSubmit, reset, formState: { errors } } = useForm<DisputeInput>({ resolver: zodResolver(disputeSchema), defaultValues: { transactionId: 'TXN-90218', reason: 'not_recognized' } });
  const submit = () => { setSubmitted(true); reset({ transactionId: 'TXN-90218', reason: 'not_recognized', description: '' }); };
  return <div className="animate-in"><PageHeader title="Disputes" eyebrow="Customer support" description="Raise a question about a transaction and follow its progress here." action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="No disputes yet" emptyDetail="When you raise a question, its progress and requests for evidence will appear here." onRetry={() => setDataMode('live')}><div className="grid gap-8 xl:grid-cols-[1.05fr_0.95fr]"><section><SectionLabel eyebrow="Open cases" title="Your disputes" meta="Keep your reference ID handy when you contact support." /><div className="space-y-3"><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#fff6dc] text-[#a97809]"><ShieldAlert size={18} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold text-ink">Card payment not recognized</p><p className="mt-1 font-mono-ui text-[10px] text-[#89949b]">DSP-0841 · TXN-90218 · 03 Dec 2026</p></div><StatusBadge status="UNDER_REVIEW" label="Under review" /></div><p className="mt-4 text-xs leading-5 text-[#7b8790]">We are checking the merchant response and will ask for evidence if it is needed.</p><div className="mt-4 flex items-center gap-2"><div className="h-1.5 flex-1 rounded-full bg-[#e9eee4]"><div className="h-full w-[52%] rounded-full bg-amber" /></div><span className="font-mono-ui text-[10px] text-[#859096]">2 / 4 steps</span></div></div></div></div><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#eef2f5] text-ink"><FileText size={18} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-semibold text-ink">Transfer not received</p><p className="mt-1 font-mono-ui text-[10px] text-[#89949b]">DSP-0832 · TRF-0171 · 20 Nov 2026</p></div><StatusBadge status="RESOLVED" label="Resolved" /></div><p className="mt-3 text-xs leading-5 text-[#7b8790]">The provider confirmed the recipient received the funds.</p></div></div></div></div></section><section><div className="rounded-3xl border border-[#dfe1da] bg-white p-5 shadow-card"><div className="flex items-start justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">New case</p><h2 className="mt-1 text-lg font-semibold tracking-[-0.03em] text-ink">Raise a dispute</h2></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#fff0ee] text-coral"><ShieldAlert size={17} /></span></div>{submitted && <div className="mt-4"><SuccessNote>Dispute created as DSP-0842. Keep the reference for follow-up.</SuccessNote></div>}<form onSubmit={handleSubmit(submit)} className="mt-5 space-y-4"><label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">Linked transaction</span><select {...register('transactionId')} className="w-full rounded-xl border border-[#d7dad3] bg-white px-3.5 py-3 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]"><option value="TXN-90218">TXN-90218 · Maya Foods & Co. · ₹842.50</option><option value="TXN-90214">TXN-90214 · Nila Coffee House · ₹340.00</option></select></label><label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">Reason</span><select {...register('reason')} className="w-full rounded-xl border border-[#d7dad3] bg-white px-3.5 py-3 text-sm text-ink outline-none focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]"><option value="not_recognized">Card payment not recognized</option><option value="duplicate">Duplicate charge</option><option value="wrong_amount">Wrong amount</option><option value="transfer_not_received">Transfer not received</option></select>{errors.reason && <span className="mt-1 block text-xs text-coral">{errors.reason.message}</span>}</label><TextAreaField label="What happened?" placeholder="Include the context that will help the team investigate…" {...register('description')} error={errors.description?.message} /><div className="rounded-xl border border-dashed border-[#cfd2ca] bg-[#fbfbf8] p-3 text-xs text-[#7b8790]"><div className="flex items-center gap-2 font-semibold text-ink"><Download size={14} /> Evidence (optional)</div><p className="mt-1">PDF, JPG, PNG · up to 10 MB. Upload UI is ready for the API contract.</p></div><Button type="submit" variant="lime" className="w-full">Submit dispute <ArrowRight size={15} /></Button></form></div></section></div></StateGate></div>;
}

function ProfilePage({ mode, setDataMode, security = false }: { mode: 'live' | 'loading' | 'empty' | 'error'; setDataMode: (mode: 'live' | 'loading' | 'empty' | 'error') => void; security?: boolean }) {
  const [saved, setSaved] = useState(false);
  return <div className="animate-in"><PageHeader title={security ? 'Security' : 'Profile'} eyebrow={security ? 'Account protection' : 'Account settings'} description={security ? 'Review sessions, MFA settings, and the devices that have access.' : 'Keep your customer details current for a smoother support experience.'} action={<DemoToolbar dataMode={mode} setDataMode={setDataMode} />} /><StateGate mode={mode} emptyTitle="Settings are unavailable" emptyDetail="Try again when the profile service is available." onRetry={() => setDataMode('live')}>{security ? <SecurityContent /> : <div className="grid gap-8 xl:grid-cols-[1fr_0.75fr]"><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-center gap-4 border-b border-[#eef0ea] pb-5"><span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink text-lg font-bold text-lime">AM</span><div><h2 className="text-lg font-semibold text-ink">Aarav Mehta</h2><p className="mt-1 text-xs text-[#7b8790]">Customer since August 2026 · <span className="font-mono-ui">CUS-10382</span></p></div><StatusBadge status="ACTIVE" label="Verified" /></div><div className="mt-5 grid gap-4 sm:grid-cols-2"><Field label="Full name" defaultValue="Aarav Mehta" /><Field label="Email" defaultValue="aarav.mehta@example.com" type="email" /><Field label="Phone" defaultValue="+91 98765 43210" /><Field label="City" defaultValue="New Delhi" /></div><div className="mt-6 flex items-center justify-between"><span className="text-xs text-[#7b8790]">Changes are saved to your customer profile.</span><Button variant="lime" onClick={() => setSaved(true)}>Save changes</Button></div>{saved && <div className="mt-4"><SuccessNote>Profile saved successfully.</SuccessNote></div>}</div><div className="space-y-3"><div className="rounded-3xl border border-[#dfe1da] bg-ink p-5 text-white"><div className="flex items-center gap-2 text-lime"><Fingerprint size={18} /><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em]">Identity status</p></div><p className="mt-4 text-lg font-semibold">Your profile is ready for transfers.</p><p className="mt-2 text-xs leading-5 text-[#b4c1ca]">Verified identity details help support resolve disputes faster.</p></div><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-center justify-between"><div className="flex items-center gap-2"><Bell size={15} className="text-ink" /><p className="text-sm font-semibold text-ink">Notification preference</p></div><StatusBadge status="ACTIVE" label="On" /></div><p className="mt-2 text-xs leading-5 text-[#7b8790]">Security and transfer updates are sent to your verified email.</p></div></div></div>}</StateGate></div>;
}

function SecurityContent() {
  return <div className="grid gap-8 xl:grid-cols-[1fr_0.75fr]"><div className="space-y-4"><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-center justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Sign-in security</p><h2 className="mt-1 text-lg font-semibold text-ink">Multi-factor authentication</h2></div><StatusBadge status="ACTIVE" label="Enabled" /></div><div className="mt-5 flex items-start gap-3"><span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#e7f8ee] text-[#2a9c71]"><ShieldCheck size={18} /></span><div><p className="text-sm font-semibold text-ink">Authenticator app</p><p className="mt-1 text-xs leading-5 text-[#7b8790]">Your account asks for a one-time code on new devices.</p></div></div><div className="mt-5 flex gap-2"><Button variant="secondary" size="sm">Manage MFA</Button><Button variant="ghost" size="sm">View recovery codes</Button></div></div><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-center justify-between border-b border-[#eef0ea] pb-4"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">Active sessions</p><h2 className="mt-1 text-lg font-semibold text-ink">Where you are signed in</h2></div><button className="text-xs font-semibold text-coral">Sign out all</button></div><div className="divide-y divide-[#eef0ea]">{[['This browser', 'New Delhi, India · Active now', true], ['Chrome on MacBook', 'New Delhi, India · 2 days ago', false], ['Safari on iPhone', 'Gurugram, India · 14 days ago', false]].map(([name, detail, active]) => <div key={String(name)} className="flex items-center gap-3 py-4"><span className={cn('flex h-9 w-9 items-center justify-center rounded-xl', active ? 'bg-[#e7f8ee] text-[#2a9c71]' : 'bg-[#eef2f5] text-[#71808c]')}><CreditCard size={16} /></span><div className="min-w-0 flex-1"><p className="text-sm font-semibold text-ink">{String(name)}</p><p className="mt-0.5 text-xs text-[#7b8790]">{String(detail)}</p></div>{active ? <StatusBadge status="ACTIVE" label="Current" /> : <button className="text-xs font-semibold text-[#7b8790] hover:text-coral">Revoke</button>}</div>)}</div></div></div><div className="space-y-3"><div className="rounded-3xl border border-[#dfe1da] bg-[#102033] p-5 text-white"><LockKeyhole size={18} className="text-lime" /><p className="mt-4 text-lg font-semibold">Keep your access yours.</p><p className="mt-2 text-xs leading-5 text-[#b4c1ca]">FinCore never stores tokens in your browser. A real deployment would use secure HTTP-only cookies and CSRF protection.</p></div><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><p className="text-sm font-semibold text-ink">Last password change</p><p className="mt-1 text-xs text-[#7b8790]">18 Nov 2026</p><button className="mt-4 text-xs font-semibold text-ink">Change password <ArrowRight size={13} className="ml-1 inline" /></button></div></div></div>;
}

function OperationsOverview() {
  return <div className="animate-in"><PageHeader title="Operations overview" eyebrow="Operations console" description="A single queue for risk, disputes, and provider exceptions." action={<div className="flex gap-2"><Button variant="secondary" size="sm"><Download size={14} /> Export snapshot</Button><Button variant="lime" size="sm"><RefreshCcw size={14} /> Refresh queues</Button></div>} /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Open risk alerts" value="03" detail="1 high · 2 medium/low" tone="coral" icon={<ShieldAlert size={15} />} /><MetricCard label="Disputes in queue" value="12" detail="4 need evidence" tone="amber" icon={<Receipt size={15} />} /><MetricCard label="Provider exceptions" value="07" detail="Since last reconciliation" tone="ink" icon={<AlertCircle size={15} />} /><MetricCard label="Settlement health" value="99.2%" detail="Within expected window" tone="jade" icon={<ShieldCheck size={15} />} /></div><div className="mt-8 grid gap-8 xl:grid-cols-[1.05fr_0.95fr]"><section><SectionLabel eyebrow="Priority queue" title="Needs an operator" meta="Sort by risk and ageing, not by color alone." action={<Link href="/operations/risk" className="text-xs font-semibold text-ink">Open queue <ArrowRight size={14} className="ml-1 inline" /></Link>} /><div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft">{riskAlerts.map((alert) => <div key={alert.id} className="flex items-start gap-3 border-b border-[#eef0ea] p-4 last:border-b-0"><span className={cn('mt-1 h-2 w-2 shrink-0 rounded-full', alert.severity === 'HIGH' ? 'bg-coral' : alert.severity === 'MEDIUM' ? 'bg-amber' : 'bg-[#7b9cff]')} /><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-ink">{alert.title}</p><StatusBadge status={alert.severity} /></div><p className="mt-1 text-xs leading-5 text-[#7b8790]">{alert.reason}</p><p className="mt-2 font-mono-ui text-[10px] text-[#89949b]">{alert.id} · {alert.subject} · {alert.age}</p></div><button className="rounded-lg p-2 text-[#89949b] hover:bg-[#eef0ea] hover:text-ink"><ChevronRight size={16} /></button></div>)}</div></section><section><SectionLabel eyebrow="Provider pulse" title="Reconciliation health" meta="Last run completed 34 minutes ago." /><div className="rounded-3xl border border-[#dfe1da] bg-ink p-5 text-white shadow-card"><div className="flex items-start justify-between"><div><p className="font-mono-ui text-[10px] uppercase tracking-[0.14em] text-[#8fa1af]">Provider · Razorpay sandbox</p><p className="mt-3 font-mono-ui text-4xl font-bold tracking-[-0.07em] text-lime">99.2%</p><p className="mt-1 text-xs text-[#aebdc7]">matched events this cycle</p></div><span className="rounded-xl bg-[#294251] px-2.5 py-1.5 font-mono-ui text-[9px] uppercase tracking-[0.13em] text-[#c9f5a0]">Healthy</span></div><div className="mt-7 h-2 overflow-hidden rounded-full bg-[#294253]"><div className="h-full w-[99.2%] rounded-full bg-lime" /></div><div className="mt-4 flex justify-between text-[10px] text-[#91a4b0]"><span>7 mismatches</span><span>842 events inspected</span></div><Link href="/operations/reconciliation" className="mt-6 inline-flex items-center gap-1 text-xs font-semibold text-lime">Inspect run <ArrowRight size={14} /></Link></div><div className="mt-3 grid gap-3 sm:grid-cols-2"><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><p className="font-mono-ui text-[10px] uppercase tracking-[0.12em] text-[#89949b]">Avg. resolution</p><p className="mt-2 text-xl font-semibold text-ink">2h 18m</p><p className="mt-1 text-xs text-[#7b8790]">-12% vs last week</p></div><div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><p className="font-mono-ui text-[10px] uppercase tracking-[0.12em] text-[#89949b]">SLA at risk</p><p className="mt-2 text-xl font-semibold text-ink">04 cases</p><p className="mt-1 text-xs text-[#7b8790]">Oldest is 21h 04m</p></div></div></section></div></div>;
}

function OperationsCustomers() {
  const [query, setQuery] = useState('');
  return <div className="animate-in"><PageHeader title="Customers" eyebrow="Operations console" description="Search customer context before you make a decision." action={<Button variant="secondary" size="sm"><Download size={14} /> Export</Button>} /><div className="mb-4 flex gap-2"><div className="relative flex-1"><Search size={16} className="absolute left-3 top-3.5 text-[#8a969d]" /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search name, customer ID, or email" className="w-full rounded-xl border border-[#d7dad3] bg-white py-3 pl-9 pr-3 text-sm outline-none focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]" /></div><Button variant="secondary"><ListFilter size={15} /> Filter</Button></div><div className="overflow-x-auto rounded-2xl border border-[#dfe1da] bg-white shadow-soft"><table className="w-full min-w-[760px] border-collapse text-left"><thead><tr className="border-b border-[#eef0ea] bg-[#fbfbf8] font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#859096]"><th className="px-4 py-3 font-semibold">Customer</th><th className="px-4 py-3 font-semibold">Wallets</th><th className="px-4 py-3 font-semibold">Open cases</th><th className="px-4 py-3 font-semibold">Last seen</th><th className="px-4 py-3 font-semibold">Status</th></tr></thead><tbody>{[['Aarav Mehta','CUS-10382','3','1 risk · 1 dispute','04 Dec · 10:22','ACTIVE'],['Kavya Nair','CUS-10371','2','1 dispute','04 Dec · 09:48','ACTIVE'],['Ishaan Rao','CUS-10319','4','0','03 Dec · 22:04','ACTIVE'],['Diya Shah','CUS-10287','1','2 risk','03 Dec · 18:31','REVIEW']].filter((row) => row.join(' ').toLowerCase().includes(query.toLowerCase())).map((row) => <tr key={row[1]} className="border-b border-[#eef0ea] last:border-b-0 hover:bg-[#fcfcf9]"><td className="px-4 py-4"><div className="flex items-center gap-3"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eef2f5] text-[10px] font-bold text-ink">{row[0].split(' ').map((part) => part[0]).join('')}</span><div><p className="text-sm font-semibold text-ink">{row[0]}</p><p className="font-mono-ui mt-0.5 text-[10px] text-[#89949b]">{row[1]} · {row[2]} wallets</p></div></div></td><td className="px-4 py-4 font-mono-ui text-sm font-semibold text-ink">₹{row[2] === '3' ? '68,430.45' : row[2] === '2' ? '12,390.00' : '40,220.11'}</td><td className="px-4 py-4 text-xs text-[#71808c]">{row[3]}</td><td className="px-4 py-4 text-xs text-[#71808c]">{row[4]}</td><td className="px-4 py-4"><StatusBadge status={row[5] === 'REVIEW' ? 'MEDIUM' : 'ACTIVE'} label={row[5] === 'REVIEW' ? 'Review' : 'Active'} /></td></tr>)}</tbody></table></div></div>;
}

function OperationsTransactions() {
  const [selected, setSelected] = useState('TXN-90218');
  const tx = transactions.find((item) => item.id === selected) ?? transactions[0];
  return <div className="animate-in"><PageHeader title="Investigate a transaction" eyebrow="Operations console" description="See the complete event timeline and the signals behind the status." action={<div className="flex gap-2"><Button variant="secondary" size="sm"><Download size={14} /> Export case</Button><Button variant="danger" size="sm">Place hold</Button></div>} /><div className="mb-5 flex flex-wrap gap-2">{transactions.slice(0, 4).map((item) => <button key={item.id} onClick={() => setSelected(item.id)} className={cn('rounded-xl border px-3 py-2 text-left', selected === item.id ? 'border-ink bg-ink text-white' : 'border-[#d7dad3] bg-white text-ink')}><span className="block font-mono-ui text-[10px] font-bold">{item.id}</span><span className="mt-0.5 block text-[11px]">{item.merchant}</span></button>)}</div><div className="grid gap-8 xl:grid-cols-[0.9fr_1.1fr]"><section className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-start justify-between border-b border-[#eef0ea] pb-5"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">{tx.id} · Payment event</p><h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-ink">{formatINR(tx.amount)}</h2><p className="mt-1 text-sm text-[#7b8790]">{tx.merchant} · {tx.category}</p></div><StatusBadge status={tx.status} /></div><div className="mt-5 grid gap-4 sm:grid-cols-2">{[['Customer','Aarav Mehta · CUS-10382'],['Funding source','Card ···· 0891'],['Provider','Razorpay sandbox'],['Created','03 Dec 2026 · 14:18:44']].map(([label, value]) => <div key={label}><p className="font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#89949b]">{label}</p><p className="mt-1 text-sm font-semibold text-ink">{value}</p></div>)}</div><div className="mt-7 rounded-2xl border border-[#eadcae] bg-[#fffaf0] p-4"><div className="flex items-center gap-2 text-[#936e14]"><AlertCircle size={15} /><p className="text-xs font-semibold">Why this is in review</p></div><p className="mt-2 text-xs leading-5 text-[#7b6b41]">The transaction completed provider authorization but tripped the velocity rule. No final customer action has been taken.</p></div></section><section><SectionLabel eyebrow="Event timeline" title="What happened, in order" meta="Read-only provider and risk events." /><div className="rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft"><div className="space-y-0">{timeline.map((event, index) => <div key={event.time} className="relative flex gap-4 pb-6 last:pb-0"><div className="relative flex w-4 shrink-0 justify-center"><span className={cn('z-10 mt-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white', event.tone === 'amber' ? 'bg-amber' : event.tone === 'jade' ? 'bg-jade' : 'bg-[#7b9cff]')} />{index < timeline.length - 1 && <span className="absolute top-4 h-full w-px bg-[#dfe5df]" />}</div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><p className="text-sm font-semibold text-ink">{event.label}</p><span className="font-mono-ui text-[10px] text-[#89949b]">{event.time}</span></div><p className="mt-1 text-xs text-[#7b8790]">{event.detail}</p></div></div>)}</div></div></section></div></div>;
}

function OperationsRisk() {
  const [resolved, setResolved] = useState<string[]>([]);
  return <div className="animate-in"><PageHeader title="Risk alerts" eyebrow="Operations console" description="Review reasons, assign an owner, and resolve with an audit trail." action={<div className="flex gap-2"><Button variant="secondary" size="sm"><SlidersHorizontal size={14} /> Filters</Button><Button variant="lime" size="sm"><Download size={14} /> Export</Button></div>} /><div className="space-y-3">{riskAlerts.map((alert) => <div key={alert.id} className={cn('rounded-2xl border bg-white p-5 shadow-soft', resolved.includes(alert.id) ? 'border-[#bce7cd] opacity-70' : 'border-[#dfe1da]')}><div className="flex flex-col gap-4 lg:flex-row lg:items-start"><span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', alert.severity === 'HIGH' ? 'bg-[#fff0ee] text-coral' : alert.severity === 'MEDIUM' ? 'bg-[#fff6dc] text-[#a97809]' : 'bg-[#eef2ff] text-[#5169a6]')}><ShieldAlert size={18} /></span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><p className="text-base font-semibold text-ink">{alert.title}</p><StatusBadge status={resolved.includes(alert.id) ? 'COMPLETED' : alert.severity} label={resolved.includes(alert.id) ? 'Resolved' : alert.severity} /></div><p className="mt-2 text-sm leading-6 text-[#63727c]">{alert.reason}</p><div className="mt-3 flex flex-wrap gap-2 font-mono-ui text-[10px] text-[#89949b]"><span className="rounded-lg bg-[#f3f4f0] px-2 py-1">{alert.id}</span><span className="rounded-lg bg-[#f3f4f0] px-2 py-1">Subject · {alert.subject}</span><span className="rounded-lg bg-[#f3f4f0] px-2 py-1">Owner · {alert.owner}</span><span className="rounded-lg bg-[#f3f4f0] px-2 py-1">{alert.age}</span></div></div><div className="flex shrink-0 gap-2 lg:flex-col"><Button variant="secondary" size="sm"><UserRound size={14} /> Assign</Button><Button variant={resolved.includes(alert.id) ? 'secondary' : 'lime'} size="sm" onClick={() => setResolved((current) => current.includes(alert.id) ? current : [...current, alert.id])}>{resolved.includes(alert.id) ? <Check size={14} /> : <ShieldCheck size={14} />} {resolved.includes(alert.id) ? 'Resolved' : 'Resolve'}</Button></div></div></div>)}</div></div>;
}

function OperationsDisputes() {
  const [selected, setSelected] = useState(operationsDisputes[0]);
  const [decision, setDecision] = useState<string | null>(null);
  return <div className="animate-in"><PageHeader title="Dispute review" eyebrow="Operations console" description="Read evidence and record a decision without losing the case context." action={<Button variant="secondary" size="sm"><Download size={14} /> Export queue</Button>} /><div className="grid gap-6 xl:grid-cols-[0.8fr_1.2fr]"><div className="space-y-2">{operationsDisputes.map((item) => <button key={item.id} onClick={() => { setSelected(item); setDecision(null); }} className={cn('w-full rounded-2xl border p-4 text-left transition', selected.id === item.id ? 'border-ink bg-ink text-white shadow-card' : 'border-[#dfe1da] bg-white text-ink hover:border-[#bbc2ba]')}><div className="flex items-start justify-between gap-2"><div><p className="font-mono-ui text-[10px] font-bold">{item.id}</p><p className="mt-1 text-sm font-semibold">{item.reason}</p></div><span className={cn('font-mono-ui text-xs font-bold', selected.id === item.id ? 'text-lime' : 'text-ink')}>{formatINR(item.amount)}</span></div><p className={cn('mt-2 text-xs', selected.id === item.id ? 'text-[#b5c4cf]' : 'text-[#7b8790]')}>{item.customer} · {item.submitted}</p></button>)}</div><div className="rounded-3xl border border-[#dfe1da] bg-white p-6 shadow-card"><div className="flex items-start justify-between border-b border-[#eef0ea] pb-5"><div><p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.14em] text-[#7d8a92]">{selected.id} · Evidence review</p><h2 className="mt-2 text-2xl font-semibold tracking-[-0.04em] text-ink">{selected.reason}</h2><p className="mt-1 text-sm text-[#7b8790]">{selected.customer} · {selected.transaction} · {formatINR(selected.amount)}</p></div><StatusBadge status={decision ? 'RESOLVED' : selected.status} label={decision ? 'Decision recorded' : selected.status.replaceAll('_', ' ')} /></div><div className="mt-5 grid gap-3 sm:grid-cols-2"><div className="rounded-2xl bg-[#f7f8f4] p-4"><p className="font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#89949b]">Customer statement</p><p className="mt-2 text-sm leading-6 text-ink">“I don’t recognize this payment. I was not at the merchant location on 03 Dec.”</p></div><div className="rounded-2xl bg-[#f7f8f4] p-4"><p className="font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#89949b]">Evidence received</p><div className="mt-2 flex items-center gap-2 text-sm font-semibold text-ink"><FileText size={15} /> customer-statement.pdf</div><p className="mt-1 text-xs text-[#7b8790]">Uploaded 03 Dec 2026 · 1.2 MB</p></div></div><div className="mt-6 border-t border-[#eef0ea] pt-5"><p className="text-sm font-semibold text-ink">Record a decision</p><p className="mt-1 text-xs text-[#7b8790]">This writes a decision event to the audit log in the real API.</p><div className="mt-4 flex flex-wrap gap-2">{['Approve refund', 'Decline claim', 'Request more evidence'].map((item) => <Button key={item} variant={decision === item ? 'lime' : 'secondary'} size="sm" onClick={() => setDecision(item)}>{decision === item && <Check size={14} />}{item}</Button>)}</div>{decision && <div className="mt-4"><SuccessNote>{decision} recorded for {selected.id}. Case status is now visible in the queue.</SuccessNote></div>}</div></div></div></div>;
}

function ReconciliationPage() {
  const [running, setRunning] = useState(false);
  const [ran, setRan] = useState(false);
  const start = () => { setRunning(true); window.setTimeout(() => { setRunning(false); setRan(true); }, 1200); };
  return <div className="animate-in"><PageHeader title="Reconciliation" eyebrow="Operations console" description="Start a mock provider run and inspect mismatches before settlement." action={<Button variant="lime" onClick={start} disabled={running}>{running ? <RefreshCcw size={14} className="animate-spin" /> : <RefreshCcw size={14} />} {running ? 'Running…' : 'Start run'}</Button>} />{ran && <div className="mb-5"><SuccessNote>Run RUN-992 finished. 842 events inspected and 6 mismatches found.</SuccessNote></div>}<div className="grid gap-4 sm:grid-cols-3"><MetricCard label="Latest run" value="RUN-991" detail="04 Dec 2026 · 09:30" tone="ink" icon={<History size={15} />} /><MetricCard label="Matched" value="836" detail="99.2% of provider events" tone="jade" icon={<Check size={15} />} /><MetricCard label="Mismatches" value="07" detail="6 open · 1 resolved" tone="amber" icon={<AlertCircle size={15} />} /></div><div className="mt-8 grid gap-8 xl:grid-cols-[1.1fr_0.9fr]"><section><SectionLabel eyebrow="Exceptions" title="Mismatches to inspect" meta="A mismatch is a provider event that needs an operator decision." /><div className="overflow-hidden rounded-2xl border border-[#dfe1da] bg-white shadow-soft"><table className="w-full border-collapse text-left"><thead><tr className="border-b border-[#eef0ea] bg-[#fbfbf8] font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#859096]"><th className="px-4 py-3">Event</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Difference</th><th className="px-4 py-3">State</th></tr></thead><tbody>{[['PROV-88211','Capture','₹1,299.00','Open'],['PROV-88209','Refund','₹842.50','Open'],['PROV-88201','Transfer','₹5,000.00','Resolved'],['PROV-88198','Fee','₹24.00','Open']].map((row) => <tr key={row[0]} className="border-b border-[#eef0ea] last:border-b-0"><td className="px-4 py-4"><p className="font-mono-ui text-xs font-semibold text-ink">{row[0]}</p><p className="mt-1 text-[10px] text-[#89949b]">04 Dec 2026 · Provider event</p></td><td className="px-4 py-4 text-xs text-[#71808c]">{row[1]}</td><td className="px-4 py-4 font-mono-ui text-xs font-semibold text-ink">{row[2]}</td><td className="px-4 py-4"><StatusBadge status={row[3] === 'Open' ? 'MEDIUM' : 'COMPLETED'} label={row[3]} /></td></tr>)}</tbody></table></div></section><section><SectionLabel eyebrow="Run history" title="Provider sync" meta="The provider contract stays separate from ledger posting." /><div className="space-y-3">{[['RUN-991','04 Dec 2026 · 09:30','842 events · 7 mismatches','COMPLETED'],['RUN-990','03 Dec 2026 · 18:00','1,202 events · 3 mismatches','COMPLETED'],['RUN-989','03 Dec 2026 · 09:30','790 events · 0 mismatches','COMPLETED']].map((row) => <div key={row[0]} className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-start justify-between"><div><p className="font-mono-ui text-xs font-bold text-ink">{row[0]}</p><p className="mt-1 text-xs text-[#7b8790]">{row[1]}</p></div><StatusBadge status="COMPLETED" label="Completed" /></div><p className="mt-4 text-xs text-[#687780]">{row[2]}</p></div>)}</div></section></div></div>;
}

function OperationsSimplePage({ kind }: { kind: 'settlements' | 'audit' | 'reports' }) {
  if (kind === 'settlements') return <div className="animate-in"><PageHeader title="Settlements" eyebrow="Operations console" description="Monitor provider settlement windows and their current state." action={<Button variant="secondary" size="sm"><Download size={14} /> Export settlement</Button>} /><div className="grid gap-4 sm:grid-cols-3"><MetricCard label="Next settlement" value="11:30 IST" detail="Today · Razorpay sandbox" tone="jade" icon={<Clock3 size={15} />} /><MetricCard label="Settled this week" value="₹18.4L" detail="Across 4 provider windows" tone="ink" icon={<CircleDollarSign size={15} />} /><MetricCard label="Pending payout" value="₹2.1L" detail="Expected by 18:00 IST" tone="amber" icon={<Landmark size={15} />} /></div><div className="mt-8 overflow-x-auto rounded-2xl border border-[#dfe1da] bg-white shadow-soft"><table className="w-full min-w-[720px] border-collapse text-left"><thead><tr className="border-b border-[#eef0ea] bg-[#fbfbf8] font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#859096]"><th className="px-4 py-3">Window</th><th className="px-4 py-3">Provider</th><th className="px-4 py-3">Gross amount</th><th className="px-4 py-3">Events</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{[['SET-443','Razorpay sandbox','₹6,82,400.00','842','SETTLED'],['SET-442','Razorpay sandbox','₹5,94,220.00','790','SETTLED'],['SET-441','Razorpay sandbox','₹5,83,119.00','756','PROCESSING']].map((row) => <tr key={row[0]} className="border-b border-[#eef0ea] last:border-b-0"><td className="px-4 py-4 font-mono-ui text-xs font-bold text-ink">{row[0]}</td><td className="px-4 py-4 text-xs text-[#71808c]">{row[1]}</td><td className="px-4 py-4 font-mono-ui text-sm font-semibold text-ink">{row[2]}</td><td className="px-4 py-4 text-xs text-[#71808c]">{row[3]}</td><td className="px-4 py-4"><StatusBadge status={row[4] === 'PROCESSING' ? 'PROCESSING' : 'COMPLETED'} label={row[4].toLowerCase()} /></td></tr>)}</tbody></table></div></div>;
  if (kind === 'audit') return <div className="animate-in"><PageHeader title="Audit log" eyebrow="Operations console" description="Read-only record of important operational actions." action={<Button variant="secondary" size="sm"><Download size={14} /> Export log</Button>} /><div className="mb-4 flex flex-wrap gap-2"><Button variant="secondary" size="sm"><ListFilter size={14} /> All actors</Button><Button variant="secondary" size="sm"><Tag size={14} /> All actions</Button><div className="ml-auto flex items-center gap-2 rounded-xl border border-[#d7dad3] bg-white px-3 text-xs text-[#7b8790]"><Search size={14} /><span>Search audit IDs</span></div></div><div className="overflow-x-auto rounded-2xl border border-[#dfe1da] bg-white shadow-soft"><table className="w-full min-w-[760px] border-collapse text-left"><thead><tr className="border-b border-[#eef0ea] bg-[#fbfbf8] font-mono-ui text-[9px] uppercase tracking-[0.12em] text-[#859096]"><th className="px-4 py-3">Event</th><th className="px-4 py-3">Actor</th><th className="px-4 py-3">Target</th><th className="px-4 py-3">When</th><th className="px-4 py-3">Result</th></tr></thead><tbody>{auditLogs.map((row) => <tr key={row.id} className="border-b border-[#eef0ea] last:border-b-0"><td className="px-4 py-4"><p className="text-sm font-semibold text-ink">{row.action}</p><p className="mt-1 font-mono-ui text-[10px] text-[#89949b]">{row.id}</p></td><td className="px-4 py-4 text-xs text-[#71808c]">{row.actor}</td><td className="px-4 py-4 font-mono-ui text-xs text-ink">{row.target}</td><td className="px-4 py-4 text-xs text-[#71808c]">{row.at}</td><td className="px-4 py-4"><StatusBadge status="COMPLETED" label={row.result} /></td></tr>)}</tbody></table></div></div>;
  return <div className="animate-in"><PageHeader title="Reports" eyebrow="Operations console" description="Scan volume, success rate, and reconciliation health at a glance." action={<Button variant="lime" size="sm"><Download size={14} /> Export report</Button>} /><div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"><MetricCard label="Transfers processed" value="18,421" detail="+8.4% vs November" tone="ink" icon={<Send size={15} />} /><MetricCard label="Success rate" value="98.7%" detail="+0.6 pts month over month" tone="jade" icon={<ShieldCheck size={15} />} /><MetricCard label="Dispute rate" value="0.42%" detail="Within expected range" tone="amber" icon={<Receipt size={15} />} /><MetricCard label="Risk escalations" value="84" detail="12 high severity" tone="coral" icon={<ShieldAlert size={15} />} /></div><div className="mt-8 grid gap-8 xl:grid-cols-[1.25fr_0.75fr]"><section><SectionLabel eyebrow="Volume report" title="Daily transactions" meta="Customer and provider events combined." /><div className="rounded-2xl border border-[#dfe1da] bg-white p-5 shadow-soft"><div className="flex h-52 items-end gap-2">{[48,65,52,78,62,88,75,92,70,84,58,76,88,96,72,82,90,68,76,91,84,97,78,88,93,84,72,96,87,98].map((height, index) => <div key={index} className="group flex flex-1 flex-col items-center gap-2"><div className="w-full rounded-t-md bg-[#dbe8d4] transition group-hover:bg-lime" style={{ height: `${height}%` }} /></div>)}</div><div className="mt-3 flex justify-between font-mono-ui text-[9px] text-[#89949b]"><span>01 Dec</span><span>15 Dec</span><span>30 Dec</span></div></div></section><section><SectionLabel eyebrow="Reconciliation" title="Provider quality" meta="Reported after the latest run." /><div className="rounded-3xl border border-[#dfe1da] bg-ink p-5 text-white"><p className="font-mono-ui text-[10px] uppercase tracking-[0.14em] text-[#8fa1af]">Matched provider events</p><p className="mt-4 text-4xl font-semibold tracking-[-0.07em] text-lime">99.2%</p><div className="mt-6 space-y-3 text-xs"><div className="flex justify-between"><span className="text-[#aebdc7]">Matched</span><span>836</span></div><div className="flex justify-between"><span className="text-[#aebdc7]">Mismatched</span><span>7</span></div><div className="flex justify-between"><span className="text-[#aebdc7]">Pending</span><span>0</span></div></div><Link href="/operations/reconciliation" className="mt-6 inline-flex items-center gap-1 text-xs font-semibold text-lime">Open reconciliation <ArrowRight size={14} /></Link></div></section></div></div>;
}

function AuthScreen({ path }: { path: string }) {
  const [loginError, setLoginError] = useState<string | null>(null);
  const isMfaPath = path.endsWith("/mfa");

  const beginLogin = () => {
    setLoginError(null);
    try {
      startLogin();
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "FinCore sign-in is unavailable");
    }
  };

  return (
    <div className="paper-grid flex min-h-screen items-center justify-center p-4 sm:p-8">
      <div className="grid w-full max-w-5xl overflow-hidden rounded-[28px] border border-[#dfe1da] bg-white shadow-card md:grid-cols-[0.9fr_1.1fr]">
        <div className="relative hidden overflow-hidden bg-ink p-9 text-white md:block">
          <span className="absolute -right-20 -top-20 h-64 w-64 rounded-full border-[34px] border-[#21384e]" />
          <span className="absolute bottom-14 right-10 h-20 w-20 rounded-full border border-[#b7f36b]/30" />
          <div className="relative flex h-full flex-col">
            <Link href="/dashboard" className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-lime font-mono-ui text-sm font-black text-ink">F</span>
              <span className="font-bold">fincore</span>
            </Link>
            <div className="mt-auto">
              <p className="font-mono-ui text-[10px] uppercase tracking-[0.18em] text-[#92a5b4]">Simulation / customer portal</p>
              <h1 className="mt-4 max-w-sm text-4xl font-semibold leading-[1.03] tracking-[-0.06em]">Money movement, without the mystery.</h1>
              <p className="mt-5 max-w-sm text-sm leading-6 text-[#b1c0ca]">A calm place to understand balances, transfers, and the decisions behind every status.</p>
              <div className="mt-9 border-t border-[#31485c] pt-4 font-mono-ui text-[10px] text-[#8fa1af]">Secure by design · Built for learning</div>
            </div>
          </div>
        </div>
        <div className="p-6 sm:p-10">
          <div className="flex items-center justify-between">
            <Link href="/dashboard" className="flex items-center gap-2 text-sm font-bold text-ink md:hidden">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-lime font-mono-ui text-xs font-black text-ink">F</span> fincore
            </Link>
            <span className="font-mono-ui text-[10px] uppercase tracking-[0.14em] text-[#8a969d]">{isMfaPath ? "Identity verification" : "Customer sign in"}</span>
          </div>
          <div className="mx-auto mt-10 max-w-sm">
            <p className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.15em] text-[#7d8a92]">Welcome to FinCore</p>
            <h2 className="mt-2 text-3xl font-semibold tracking-[-0.05em] text-ink">{isMfaPath ? "Continue identity verification." : "Sign in securely."}</h2>
            <p className="mt-2 text-sm leading-6 text-[#71808c]">
              FinCore uses the canonical identity service configured for the API. Your sign-in and any required multi-factor challenge take place with that provider.
            </p>
            <Button type="button" onClick={beginLogin} variant="lime" className="mt-7 w-full">
              Continue with FinCore identity <ArrowRight size={15} />
            </Button>
            {loginError && <p role="alert" className="mt-4 rounded-xl border border-[#f0c9c4] bg-[#fff3f1] p-3 text-xs leading-5 text-[#a33f36]">{loginError}</p>}
            <div className="mt-8 rounded-2xl border border-[#dfe1da] bg-[#f7f8f4] p-3 text-xs leading-5 text-[#687780]">
              <span className="font-semibold text-ink">Session protection:</span> the portal keeps the signed session in an HTTP-only cookie. It does not store bearer tokens in localStorage or sessionStorage.
            </div>
            <p className="mt-7 text-center text-[10px] leading-5 text-[#7b8790]">Educational sandbox only. No real money, card credentials, or bank credentials are handled.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PortalApp({ initialPath }: { initialPath: string }) {
  const pathnameFromRouter = usePathname();
  const pathname = pathnameFromRouter || initialPath;
  const [menuOpen, setMenuOpen] = useState(false);
  const [dataMode, setDataMode] = useState<"live" | "loading" | "empty" | "error">("live");
  const sessionQuery = useQuery({
    queryKey: ["fincore", "customer-session"],
    queryFn: getCustomerSession,
    retry: false,
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });

  const isAuth = pathname.startsWith("/auth");
  const isOperations = pathname.startsWith("/operations");
  const header = useMemo(() => getTitle(pathname), [pathname]);

  const onSignOut = async () => {
    try {
      await signOutCustomer();
    } catch {
      // An expired cookie may already be unusable; still leave the protected UI.
    }
    window.location.assign("/auth/login");
  };

  if (isAuth) return <AuthScreen path={pathname} />;

  if (sessionQuery.isPending) {
    return <div className="flex min-h-screen items-center justify-center bg-canvas p-6"><LoadingState /></div>;
  }

  if (sessionQuery.isError) {
    const error = sessionQuery.error;
    if (error instanceof FinCoreApiError && error.status === 401) {
      return <AuthScreen path="/auth/login" />;
    }
    if (error instanceof FinCoreApiError && error.status === 403) {
      return <div className="flex min-h-screen items-center justify-center bg-canvas p-6"><div className="w-full max-w-xl"><AccessDenied /></div></div>;
    }
    return <div className="flex min-h-screen items-center justify-center bg-canvas p-6"><div className="w-full max-w-xl"><ErrorState onRetry={() => { void sessionQuery.refetch(); }} /></div></div>;
  }

  const session = sessionQuery.data;
  if (!session) return <AuthScreen path="/auth/login" />;

  const accessDenied = isOperations;
  const content = accessDenied
    ? <AccessDenied />
    : pathname === "/dashboard" ? <Dashboard mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/wallets" ? <WalletsPage mode={dataMode} setDataMode={setDataMode} />
    : pathname.startsWith("/wallets/") ? <WalletDetailPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/transfers" ? <TransfersPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/transfers/new" ? <TransferPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/beneficiaries" ? <BeneficiariesPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/transactions" ? <TransactionsPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/statements" ? <StatementsPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/disputes" ? <DisputesPage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/profile" ? <ProfilePage mode={dataMode} setDataMode={setDataMode} />
    : pathname === "/security" ? <ProfilePage mode={dataMode} setDataMode={setDataMode} security />
    : <Dashboard mode={dataMode} setDataMode={setDataMode} />;

  return (
    <div className="flex min-h-screen bg-canvas">
      <Sidebar pathname={pathname} session={session} onSignOut={() => { void onSignOut(); }} />
      <MobileMenu
        open={menuOpen}
        pathname={pathname}
        setOpen={setMenuOpen}
        session={session}
        onSignOut={() => { void onSignOut(); }}
      />
      <div className="min-w-0 flex-1">
        <MobileHeader pathname={pathname} setMenuOpen={setMenuOpen} session={session} />
        <header className="hidden items-center justify-between border-b border-[#dfe1da] bg-[#fbfaf6] px-6 py-4 lg:flex">
          <div className="flex items-center gap-3">
            <span className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.16em] text-[#8a969d]">{header.eyebrow}</span>
            <ChevronRight size={13} className="text-[#b0b8bb]" />
            <span className="text-xs font-semibold text-ink">{header.title}</span>
          </div>
          <div className="flex items-center gap-4">
            <span className="font-mono-ui text-[10px] text-[#8a969d]">AUTHENTICATED SESSION</span>
            <button className="relative rounded-xl p-2 text-[#6d7b85] hover:bg-[#ecece6]" aria-label="Notifications"><Bell size={17} /></button>
            <div className="h-5 w-px bg-[#dfe1da]" />
            <div className="flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-[10px] font-bold text-lime">{sessionInitials(session)}</span>
              <span className="text-xs font-semibold text-ink">{session.displayName}</span>
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-[1430px] p-4 sm:p-6 lg:p-9">
          {content}
          <div className="mt-8 rounded-xl border border-[#eadcb9] bg-[#fff9e8] p-3 text-xs leading-5 text-[#77613b]">
            <strong className="text-[#4f4027]">Integration status:</strong> authentication, identity and customer API session are live. Screens still marked as demo/prototype must not be treated as current account data; connect each remaining workflow to the API before relying on it.
          </div>
        </main>
        <footer className="border-t border-[#dfe1da] px-4 py-5 sm:px-6 lg:px-9">
          <div className="flex flex-col justify-between gap-2 text-[10px] text-[#89949b] sm:flex-row">
            <span>FinCore simulation · No real money handled</span>
            <span className="font-mono-ui">Authenticated customer API · Internal wallet sandbox</span>
          </div>
        </footer>
      </div>
    </div>
  );
}

{ initialPath }: { initialPath: string }) {
  const pathnameFromRouter = usePathname();
  const pathname = pathnameFromRouter || initialPath;
  const [persona, setPersona] = useState<'customer' | 'analyst'>('customer');
  const [menuOpen, setMenuOpen] = useState(false);
  const [dataMode, setDataMode] = useState<'live' | 'loading' | 'empty' | 'error'>('live');
  const isAuth = pathname.startsWith('/auth');
  const isOperations = pathname.startsWith('/operations');
  const header = useMemo(() => getTitle(pathname), [pathname]);
  if (isAuth) return <AuthScreen path={pathname} />;
  const accessDenied = isOperations && persona !== 'analyst';
  const content = accessDenied ? <AccessDenied /> : pathname === '/dashboard' ? <Dashboard mode={dataMode} setDataMode={setDataMode} /> : pathname === '/wallets' ? <WalletsPage mode={dataMode} setDataMode={setDataMode} /> : pathname.startsWith('/wallets/') ? <WalletDetailPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/transfers' ? <TransfersPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/transfers/new' ? <TransferPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/beneficiaries' ? <BeneficiariesPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/transactions' ? <TransactionsPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/statements' ? <StatementsPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/disputes' ? <DisputesPage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/profile' ? <ProfilePage mode={dataMode} setDataMode={setDataMode} /> : pathname === '/security' ? <ProfilePage mode={dataMode} setDataMode={setDataMode} security /> : pathname === '/operations' ? <OperationsOverview /> : pathname === '/operations/customers' ? <OperationsCustomers /> : pathname === '/operations/transactions' ? <OperationsTransactions /> : pathname === '/operations/risk' ? <OperationsRisk /> : pathname === '/operations/disputes' ? <OperationsDisputes /> : pathname === '/operations/reconciliation' ? <ReconciliationPage /> : pathname === '/operations/settlements' ? <OperationsSimplePage kind="settlements" /> : pathname === '/operations/audit' ? <OperationsSimplePage kind="audit" /> : pathname === '/operations/reports' ? <OperationsSimplePage kind="reports" /> : <Dashboard mode={dataMode} setDataMode={setDataMode} />;
  return <div className="flex min-h-screen bg-canvas"><Sidebar pathname={pathname} persona={persona} setPersona={setPersona} /><MobileMenu open={menuOpen} pathname={pathname} setOpen={setMenuOpen} setPersona={setPersona} persona={persona} /><div className="min-w-0 flex-1"><MobileHeader pathname={pathname} setMenuOpen={setMenuOpen} /><header className="hidden items-center justify-between border-b border-[#dfe1da] bg-[#fbfaf6] px-6 py-4 lg:flex"><div className="flex items-center gap-3"><span className="font-mono-ui text-[10px] font-bold uppercase tracking-[0.16em] text-[#8a969d]">{header.eyebrow}</span><ChevronRight size={13} className="text-[#b0b8bb]" /><span className="text-xs font-semibold text-ink">{header.title}</span></div><div className="flex items-center gap-4"><span className="font-mono-ui text-[10px] text-[#8a969d]">04 DEC 2026 · 10:25 IST</span><button className="relative rounded-xl p-2 text-[#6d7b85] hover:bg-[#ecece6]" aria-label="Notifications"><Bell size={17} /><span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-coral" /></button><div className="h-5 w-px bg-[#dfe1da]" /><div className="flex items-center gap-2"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-[10px] font-bold text-lime">{persona === 'customer' ? customer.initials : 'OP'}</span><span className="text-xs font-semibold text-ink">{persona === 'customer' ? customer.name : 'N. Kapoor'}</span></div></div></header><main className="mx-auto max-w-[1430px] p-4 sm:p-6 lg:p-9">{content}</main><footer className="border-t border-[#dfe1da] px-4 py-5 sm:px-6 lg:px-9"><div className="flex flex-col justify-between gap-2 text-[10px] text-[#89949b] sm:flex-row"><span>FinCore simulation · No real money handled</span><span className="font-mono-ui">API contract v0.1 · Request IDs are safe to share with support</span></div></footer></div></div>;
}
