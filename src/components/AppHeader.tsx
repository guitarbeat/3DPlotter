import type { ReactNode } from 'react';

export interface AppHeaderNavItem {
  id: string;
  label: string;
  active?: boolean;
  onClick: () => void;
  hideOnSmall?: boolean;
}

interface AppHeaderProps {
  onBrandClick?: () => void;
  navItems: AppHeaderNavItem[];
  rightSlot: ReactNode;
  sticky?: boolean;
}

/**
 * Shared 3-zone top bar used by Plotter Studio.
 */
export function AppHeader({
  onBrandClick,
  navItems,
  rightSlot,
  sticky = false,
}: AppHeaderProps) {
  return (
    <header
      className={`h-14 shrink-0 bg-white border-b border-slate-200 px-5 sm:px-6 flex items-center justify-between gap-6 ${
        sticky ? 'sticky top-0 z-30' : ''
      }`}
    >
      {/* Zone 1: Brand Wordmark */}
      {onBrandClick ? (
        <button
          type="button"
          onClick={onBrandClick}
          aria-label="Back to home"
          className="text-[17px] font-bold tracking-tight text-slate-900 hover:text-emerald-700 transition-colors whitespace-nowrap shrink-0 font-[var(--font-display)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 rounded"
        >
          X2D Craft Studio
        </button>
      ) : (
        <span className="text-[17px] font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-[var(--font-display)]">
          X2D Craft Studio
        </span>
      )}

      {/* Zone 2: Clean single-line navigation links */}
      <nav aria-label="Workspace navigation" className="hidden sm:flex items-center gap-6 h-full">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={item.onClick}
            aria-current={item.active ? 'page' : undefined}
            className={`relative h-full items-center text-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 ${
              item.hideOnSmall ? 'hidden md:inline-flex' : 'inline-flex'
            } ${
              item.active
                ? 'text-slate-900 font-semibold'
                : 'text-slate-500 hover:text-slate-800 font-medium'
            }`}
          >
            {item.label}
            {item.active && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-0.5 bg-emerald-600"
              />
            )}
          </button>
        ))}
      </nav>

      {/* Zone 3: Primary action / controls */}
      <div className="flex items-center gap-3 shrink-0">{rightSlot}</div>
    </header>
  );
}
