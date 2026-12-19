export function ProgressBar({
  value,
  max,
  tone = 'forest',
  className = '',
  heightClass = 'h-1.5',
}: {
  value: number;
  max: number;
  tone?: 'forest' | 'orange' | 'urgent' | 'muted';
  className?: string;
  heightClass?: string;
}) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  const fillClass =
    tone === 'urgent'
      ? 'bg-[#c2410c]'
      : tone === 'orange'
        ? 'bg-amber-alert-500'
        : tone === 'muted'
          ? 'bg-linen-400'
          : 'bg-forest-800';

  return (
    <div
      className={`w-full overflow-hidden rounded-full bg-linen-200 ${heightClass} ${className}`}
      role="progressbar"
      aria-valuenow={Math.round(pct)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div
        className={`h-full rounded-full transition-all duration-300 ${fillClass}`}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
