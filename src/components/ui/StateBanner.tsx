import { AlertCircle, RefreshCw, ShieldAlert } from 'lucide-react';
import { Button } from './Button';

export function LoadingPanel({ label = 'Loading live data...' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-linen-300/90 bg-white px-6 py-16 text-center">
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-linen-300 border-t-forest-800" />
      <p className="mt-3 text-xs font-medium text-ink-500">{label}</p>
    </div>
  );
}

export function ErrorPanel({
  title = 'Unable to load data',
  message,
  onRetry,
  forbidden = false,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
  forbidden?: boolean;
}) {
  const Icon = forbidden ? ShieldAlert : AlertCircle;
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-amber-alert-200 bg-amber-alert-50 px-6 py-12 text-center">
      <Icon className="h-6 w-6 text-amber-alert-600" />
      <h3 className="mt-2.5 text-sm font-semibold text-ink-900">{title}</h3>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-amber-alert-700">
        {message}
      </p>
      {onRetry && !forbidden && (
        <Button variant="secondary" size="sm" onClick={onRetry} className="mt-4">
          <RefreshCw className="h-3.5 w-3.5" />
          Retry
        </Button>
      )}
    </div>
  );
}
