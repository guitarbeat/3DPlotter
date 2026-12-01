import { Download, PenTool, Scissors } from 'lucide-react';
import type { ToolMode, WorkspaceTab } from '../types/studio';
import { AppHeader, type AppHeaderNavItem } from './AppHeader';

interface TopBarProps {
  activeTab: WorkspaceTab;
  toolMode: ToolMode;
  onSelectTab: (tab: WorkspaceTab) => void;
  onChangeToolMode: (mode: ToolMode) => void;
  onOpenExport: () => void;
  hasItems: boolean;
}

export function TopBar({
  activeTab,
  toolMode,
  onSelectTab,
  onChangeToolMode,
  onOpenExport,
  hasItems,
}: TopBarProps) {
  const navItems: AppHeaderNavItem[] = [
    {
      id: 'canvas',
      label: 'Canvas',
      active: activeTab === 'canvas',
      onClick: () => onSelectTab('canvas'),
    },
    {
      id: 'gcode',
      label: 'G-Code',
      active: activeTab === 'gcode',
      onClick: () => onSelectTab('gcode'),
    },
  ];

  return (
    <AppHeader
      navItems={navItems}
      rightSlot={
        <>
          <div
            role="group"
            aria-label="Active tool mode"
            className="inline-flex items-center p-0.5 bg-slate-100 rounded-lg border border-slate-200/80"
          >
            <button
              type="button"
              aria-pressed={toolMode === 'blade'}
              onClick={() => onChangeToolMode('blade')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                toolMode === 'blade'
                  ? 'bg-white text-red-600 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
              Blade
            </button>
            <button
              type="button"
              aria-pressed={toolMode === 'pen'}
              onClick={() => onChangeToolMode('pen')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                toolMode === 'pen'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PenTool className="w-3.5 h-3.5" aria-hidden="true" />
              Pen
            </button>
          </div>

          <button
            type="button"
            onClick={onOpenExport}
            disabled={!hasItems}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2"
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export G-Code
          </button>
        </>
      }
    />
  );
}
