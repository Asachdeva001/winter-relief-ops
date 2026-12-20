import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastNotice } from '../../context/useOperations';

export function ToastBanner({
  toast,
  onDismiss,
}: {
  toast: ToastNotice | null;
  onDismiss: () => void;
}) {
  if (!toast) return null;

  const styles =
    toast.tone === 'error'
      ? 'border-amber-alert-200 bg-amber-alert-50 text-amber-alert-700'
      : toast.tone === 'info'
        ? 'border-linen-300 bg-white text-ink-900'
        : 'border-forest-800/20 bg-forest-900 text-white';

  const Icon =
    toast.tone === 'error'
      ? AlertCircle
      : toast.tone === 'info'
        ? Info
        : CheckCircle2;

  return (
    <div
      role={toast.tone === 'error' ? 'alert' : 'status'}
      aria-live={toast.tone === 'error' ? 'assertive' : 'polite'}
      className="fixed right-4 bottom-4 z-[60] max-w-md sm:right-6 sm:bottom-6"
    >
      <div
        className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-sm shadow-lg ${styles}`}
      >
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <p className="flex-1 text-xs font-medium leading-relaxed sm:text-sm">
          {toast.message}
        </p>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="cursor-pointer rounded p-0.5 opacity-75 hover:opacity-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
