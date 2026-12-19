import type { ButtonHTMLAttributes, ReactNode } from 'react';

type ButtonVariant = 'primary' | 'secondary' | 'urgent' | 'ghost' | 'danger';
type ButtonSize = 'sm' | 'md';

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-forest-800 text-white border border-forest-800 hover:bg-forest-700 active:bg-forest-900 shadow-[0_1px_2px_rgba(14,29,23,0.16)]',
  secondary:
    'bg-white text-ink-900 border border-linen-300 hover:bg-linen-50 hover:border-linen-400 active:bg-linen-200/70',
  urgent:
    'bg-amber-alert-600 text-white border border-amber-alert-600 hover:bg-amber-alert-700 shadow-[0_1px_2px_rgba(154,61,12,0.18)]',
  ghost:
    'bg-transparent text-ink-700 border border-transparent hover:bg-linen-200/70 hover:text-ink-900',
  danger:
    'bg-white text-[#9a3412] border border-amber-alert-200 hover:bg-amber-alert-50',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1.5 text-xs gap-1.5 rounded-md',
  md: 'px-3.5 py-2 text-sm gap-2 rounded-lg',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  children: ReactNode;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex cursor-pointer items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-forest-800 disabled:cursor-not-allowed disabled:opacity-50 ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}
