import { clsx } from 'clsx';
import { AlertCircle, Check, ChevronDown, Inbox, Loader2, RefreshCcw } from 'lucide-react';

export function cn(...classes: Array<string | false | null | undefined>) {
  return clsx(classes);
}

export function Button({ children, variant = 'primary', size = 'md', className, type = 'button', disabled, onClick }: {
  children: React.ReactNode;
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'lime';
  size?: 'sm' | 'md' | 'lg';
  className?: string;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  onClick?: () => void;
}) {
  return (
    <button type={type} disabled={disabled} onClick={onClick} className={cn(
      'inline-flex items-center justify-center gap-2 rounded-xl border font-semibold transition-all duration-200 focus:outline-none focus:ring-2 focus:ring-lime focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50',
      variant === 'primary' && 'border-ink bg-ink text-white hover:-translate-y-0.5 hover:bg-[#1b3048]',
      variant === 'secondary' && 'border-[#cfd2ca] bg-white text-ink hover:-translate-y-0.5 hover:border-ink',
      variant === 'ghost' && 'border-transparent bg-transparent text-[#586776] hover:bg-[#ecece6] hover:text-ink',
      variant === 'danger' && 'border-[#f3c7c2] bg-[#fff4f2] text-[#c65349] hover:bg-[#fee9e5]',
      variant === 'lime' && 'border-lime bg-lime text-ink hover:-translate-y-0.5 hover:bg-[#c5fb80]',
      size === 'sm' && 'px-3 py-1.5 text-xs',
      size === 'md' && 'px-4 py-2.5 text-sm',
      size === 'lg' && 'px-5 py-3 text-sm',
      className,
    )}>
      {children}
    </button>
  );
}

const statusStyles: Record<string, string> = {
  COMPLETED: 'bg-[#e7f8ee] text-[#217553] border-[#bce7cd]',
  PROCESSING: 'bg-[#fff6dc] text-[#9a6900] border-[#f3dc99]',
  FAILED: 'bg-[#fff0ee] text-[#bd5147] border-[#f3c4bf]',
  CANCELLED: 'bg-[#f0f1f0] text-[#64706b] border-[#d9ddd9]',
  PENDING_CONFIRMATION: 'bg-[#eef2ff] text-[#5169a6] border-[#ced7ff]',
  REVERSAL_PENDING: 'bg-[#fff6dc] text-[#9a6900] border-[#f3dc99]',
  REVERSED: 'bg-[#f0f1f0] text-[#64706b] border-[#d9ddd9]',
  ACTIVE: 'bg-[#e7f8ee] text-[#217553] border-[#bce7cd]',
  PENDING: 'bg-[#fff6dc] text-[#9a6900] border-[#f3dc99]',
  REJECTED: 'bg-[#fff0ee] text-[#bd5147] border-[#f3c4bf]',
  HIGH: 'bg-[#fff0ee] text-[#bd5147] border-[#f3c4bf]',
  MEDIUM: 'bg-[#fff6dc] text-[#9a6900] border-[#f3dc99]',
  LOW: 'bg-[#eef2ff] text-[#5169a6] border-[#ced7ff]',
  UNDER_REVIEW: 'bg-[#fff6dc] text-[#9a6900] border-[#f3dc99]',
  EVIDENCE_REQUESTED: 'bg-[#eef2ff] text-[#5169a6] border-[#ced7ff]',
  RESOLVED: 'bg-[#e7f8ee] text-[#217553] border-[#bce7cd]',
};

export function StatusBadge({ status, label }: { status: string; label?: string }) {
  const readable = label ?? status.toLowerCase().replaceAll('_', ' ');
  return <span className={cn('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-bold uppercase tracking-[0.08em]', statusStyles[status] ?? 'border-[#d9ddd9] bg-[#f0f1f0] text-[#64706b]')}><span className="h-1.5 w-1.5 rounded-full bg-current" />{readable}</span>;
}

export function SectionLabel({ eyebrow, title, meta, action }: { eyebrow?: string; title: string; meta?: string; action?: React.ReactNode }) {
  return <div className="mb-4 flex items-end justify-between gap-4 border-b border-[#dfe1da] pb-3"><div><div className="font-mono-ui mb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-[#7d8a92]">{eyebrow ?? 'Overview'}</div><h2 className="text-lg font-semibold tracking-[-0.02em] text-ink">{title}</h2>{meta && <p className="mt-1 text-xs text-[#71808c]">{meta}</p>}</div>{action}</div>;
}

export function MetricCard({ label, value, detail, tone = 'ink', icon }: { label: string; value: string; detail: string; tone?: 'ink' | 'jade' | 'amber' | 'coral'; icon?: React.ReactNode }) {
  return <div className="rounded-2xl border border-[#dfe1da] bg-white p-4 shadow-soft"><div className="flex items-start justify-between"><span className="font-mono-ui text-[10px] font-semibold uppercase tracking-[0.12em] text-[#7d8a92]">{label}</span><span className={cn('flex h-7 w-7 items-center justify-center rounded-lg', tone === 'ink' && 'bg-[#eef2f5] text-ink', tone === 'jade' && 'bg-[#e7f8ee] text-[#2a9c71]', tone === 'amber' && 'bg-[#fff6dc] text-[#b17a08]', tone === 'coral' && 'bg-[#fff0ee] text-[#bd5147]')}>{icon}</span></div><div className="mt-4 text-[25px] font-semibold tracking-[-0.04em] text-ink">{value}</div><div className="mt-1 text-xs text-[#71808c]">{detail}</div></div>;
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: React.ReactNode }) {
  return <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#cfd2ca] bg-[#fbfbf8] px-6 text-center"><span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#eef1eb] text-[#748078]"><Inbox size={20} /></span><h3 className="text-sm font-semibold text-ink">{title}</h3><p className="mt-1 max-w-sm text-xs leading-5 text-[#7b8790]">{detail}</p>{action && <div className="mt-4">{action}</div>}</div>;
}

export function ErrorState({ title = 'We couldn’t load this view', detail = 'The mock API returned a network error. Try again without losing your current filters.', onRetry }: { title?: string; detail?: string; onRetry?: () => void }) {
  return <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-[#f1c4bf] bg-[#fff8f6] px-6 text-center"><span className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-[#ffe9e5] text-coral"><AlertCircle size={20} /></span><h3 className="text-sm font-semibold text-ink">{title}</h3><p className="mt-1 max-w-sm text-xs leading-5 text-[#8d6d69]">{detail}</p>{onRetry && <Button variant="secondary" size="sm" className="mt-4" onClick={onRetry}><RefreshCcw size={14} /> Retry request</Button>}</div>;
}

export function LoadingState() {
  return <div className="flex min-h-[240px] flex-col items-center justify-center rounded-2xl border border-[#dfe1da] bg-white"><Loader2 size={22} className="animate-spin text-ink" /><p className="mt-3 text-xs text-[#7b8790]">Loading a fresh view…</p></div>;
}

export function SelectField({ label, value, onChange, options, error }: { label: string; value?: string; onChange?: (value: string) => void; options: Array<{ value: string; label: string }>; error?: string }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">{label}</span><span className="relative block"><select value={value} onChange={(e) => onChange?.(e.target.value)} className="w-full appearance-none rounded-xl border border-[#d7dad3] bg-white px-3.5 py-3 pr-9 text-sm text-ink outline-none transition focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]">{options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><ChevronDown size={15} className="pointer-events-none absolute right-3 top-3.5 text-[#7b8790]" /></span>{error && <span className="mt-1 block text-xs text-coral">{error}</span>}</label>;
}

export function Field({ label, error, hint, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; hint?: string }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">{label}</span><input {...props} className={cn('w-full rounded-xl border bg-white px-3.5 py-3 text-sm text-ink outline-none transition placeholder:text-[#9ba4a9] focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]', error ? 'border-[#e6a7a0]' : 'border-[#d7dad3]')} />{hint && !error && <span className="mt-1 block text-[11px] text-[#87929a]">{hint}</span>}{error && <span className="mt-1 block text-xs text-coral">{error}</span>}</label>;
}

export function TextAreaField({ label, error, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; error?: string }) {
  return <label className="block"><span className="mb-1.5 block text-xs font-semibold text-ink">{label}</span><textarea {...props} className={cn('min-h-[110px] w-full resize-y rounded-xl border bg-white px-3.5 py-3 text-sm text-ink outline-none transition placeholder:text-[#9ba4a9] focus:border-ink focus:ring-2 focus:ring-[#dfe9d2]', error ? 'border-[#e6a7a0]' : 'border-[#d7dad3]')} />{error && <span className="mt-1 block text-xs text-coral">{error}</span>}</label>;
}

export function SuccessNote({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-2 rounded-xl border border-[#bce7cd] bg-[#f1fbf5] px-3 py-2.5 text-xs text-[#247453]"><Check size={15} className="mt-0.5 shrink-0" /> <span>{children}</span></div>;
}
