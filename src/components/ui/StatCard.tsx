import type { LucideIcon } from 'lucide-react';

export function StatCard({
  label,
  value,
  sublabel,
  icon: Icon,
  accent = 'forest',
  onClick,
}: {
  label: string;
  value: string | number;
  sublabel: string;
  icon: LucideIcon;
  accent?: 'forest' | 'orange' | 'neutral';
  onClick?: () => void;
}) {
  const iconBox =
    accent === 'orange'
      ? 'bg-amber-alert-100 text-amber-alert-600 border-amber-alert-200'
      : accent === 'neutral'
        ? 'bg-linen-200/70 text-ink-700 border-linen-300'
        : 'bg-forest-100 text-forest-800 border-forest-800/10';

  const topRule =
    accent === 'orange'
      ? 'border-t-2 border-t-amber-alert-500'
      : 'border-t-2 border-t-forest-800';

  const interactive = onClick
    ? 'cursor-pointer hover:border-linen-400 hover:shadow-[0_3px_10px_rgba(28,31,29,0.06)] transition-all text-left'
    : '';

  const Wrapper = onClick ? 'button' : 'div';

  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`flex w-full flex-col justify-between rounded-xl border border-linen-300/90 bg-white p-5 shadow-[0_1px_2px_rgba(28,31,29,0.03)] ${topRule} ${interactive}`}
    >
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium tracking-wide text-ink-500 uppercase">
          {label}
        </span>
        <span
          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${iconBox}`}
        >
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-3">
        <div className="tabular-nums text-3xl font-semibold tracking-tight text-ink-900">
          {value}
        </div>
        <p className="mt-1.5 text-xs text-ink-500">{sublabel}</p>
      </div>
    </Wrapper>
  );
}
