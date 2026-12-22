/**
 * A button in the toolbar or a panel header. Not focusable, so Space stays play/pause.
 * With an icon and no text, `label` is its accessible name and the first line of its tooltip.
 * Variants: ghost (default), primary (the one main action), toggle (on/off, `active`).
 */
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

export const ICON = { size: 16, strokeWidth: 1.75 } as const;

interface Props {
  onClick: () => void;
  /** Tooltip: what it does and its shortcut. */
  title: string;
  icon?: LucideIcon;
  /** Accessible name when the button shows only an icon. */
  label?: string;
  children?: ReactNode;
  disabled?: boolean;
  active?: boolean;
  variant?: 'ghost' | 'primary' | 'toggle';
  testId?: string;
}

export function ToolbarButton({ onClick, title, icon: Icon, label, children, disabled, active, variant = 'ghost', testId }: Props) {
  const look =
    variant === 'primary'
      ? 'bg-accent-500 text-white hover:bg-accent-400'
      : active
        ? variant === 'toggle'
          ? 'bg-accent-500/25 text-accent-300 hover:bg-accent-500/35'
          : 'bg-accent-500 text-white hover:bg-accent-400'
        : 'text-gray-300 hover:bg-white/8 hover:text-white';
  return (
    <button
      tabIndex={-1}
      data-testid={testId}
      aria-label={children ? undefined : label}
      aria-pressed={variant === 'toggle' ? !!active : undefined}
      title={label && !children ? `${label} · ${title}` : title}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md text-sm transition-colors disabled:pointer-events-none disabled:opacity-35 ${children ? 'px-2.5' : 'w-8'} ${look}`}
    >
      {Icon && <Icon {...ICON} />}
      {children}
    </button>
  );
}

/** A thin vertical rule between groups of toolbar buttons. */
export function ToolbarDivider() {
  return <div className="mx-1.5 h-5 w-px shrink-0 bg-line" />;
}
