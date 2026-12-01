import { useState } from 'react';
import { AlertTriangle, Download, FileCode2, ShieldCheck, X } from 'lucide-react';
import type { GCodeBundle, MachineSettings } from '../types/studio';
import { formatDuration, getActiveTool } from '../engine/gcode';

interface ExportModalProps {
  open: boolean;
  projectName: string;
  bundle: GCodeBundle;
  settings: MachineSettings;
  onChangeProjectName: (name: string) => void;
  onToggleTwoFileSplit: (val: boolean) => void;
  onClose: () => void;
  onDownloadAll: () => void;
  onViewGCode: () => void;
}

export function ExportModal({
  open,
  projectName,
  bundle,
  settings,
  onChangeProjectName,
  onToggleTwoFileSplit,
  onClose,
  onDownloadAll,
  onViewGCode,
}: ExportModalProps) {
  const [confirmed, setConfirmed] = useState(false);

  if (!open) return null;

  const isBlade = settings.toolMode === 'blade';
  const tool = getActiveTool(settings);
  const invalidZ = tool.zUp <= tool.zDown;
  const canExport =
    bundle.parts.length > 0 && !bundle.hasNozzleReachError && !invalidZ && confirmed;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
    >
      <div className="bg-white border border-slate-200 rounded-lg max-w-lg w-full shadow-xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-emerald-600" aria-hidden="true" />
            <h2 id="export-modal-title" className="text-base font-bold text-slate-900">
              Export {isBlade ? 'Blade' : 'Pen'} G-Code
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {/* Project Name & Homing Split */}
          <div className="space-y-3">
            <div>
              <label htmlFor="export-project-name" className="block font-medium text-slate-700 mb-1">
                File Name
              </label>
              <input
                id="export-project-name"
                type="text"
                value={projectName}
                onChange={(e) => onChangeProjectName(e.target.value)}
                className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-emerald-600 focus:outline-none"
              />
            </div>
            <label className="flex items-center gap-2 text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.twoFileSplit}
                onChange={(e) => onToggleTwoFileSplit(e.target.checked)}
                className="accent-emerald-600"
              />
              <span>Two-file homing split (home first without {isBlade ? 'blade' : 'pen'} mounted)</span>
            </label>
          </div>

          {/* Blocking Errors */}
          {(bundle.hasNozzleReachError || invalidZ) && (
            <div
              role="alert"
              className="p-3 rounded-md bg-red-50 border border-red-200 text-red-900 flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div className="space-y-1">
                {bundle.hasNozzleReachError && <p>{bundle.reachErrorDetail}</p>}
                {invalidZ && (
                  <p>
                    Z Up ({tool.zUp} mm) must be strictly higher than Z Down ({tool.zDown} mm).
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Active Tool Z-Height Summary */}
          <div className="p-3.5 rounded-md bg-amber-50/70 border border-amber-200 flex items-center justify-between gap-4">
            <div>
              <div className="font-semibold text-amber-950">
                {isBlade ? 'Drag-Knife Blade' : 'Pen Plotter'} · {formatDuration(bundle.totalEstimatedSec)}
              </div>
              <div className="text-[11px] text-amber-900/80 mt-0.5">
                Cold toolhead only (no heaters or extrusion)
              </div>
            </div>
            <div className="font-mono tabular-nums text-amber-950 text-right whitespace-nowrap">
              <div>Z Up <strong>{tool.zUp.toFixed(2)} mm</strong></div>
              <div>Z Down <strong>{tool.zDown.toFixed(2)} mm</strong></div>
            </div>
          </div>

          {settings.useArcMoves && (
            <div className="p-3 rounded-md bg-amber-50 border border-amber-200 text-amber-900 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                <strong>G2/G3 arc moves</strong> are enabled. Bambu Lab firmware does not support G2/G3 arcs — disable in Setup for Bambu printers.
              </span>
            </div>
          )}

          {/* Output Files */}
          <ol className="divide-y divide-slate-100 border border-slate-200 rounded-md">
            {bundle.parts.map((part) => (
              <li key={part.id} className="px-3.5 py-2.5 flex items-start justify-between gap-3">
                <div>
                  <div className="font-semibold text-slate-900">{part.title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{part.instruction}</div>
                </div>
                <span className="font-mono text-[11px] text-slate-500 shrink-0">
                  {part.filename}
                </span>
              </li>
            ))}
          </ol>

          {/* Single Safety Confirmation */}
          <label className="flex items-start gap-2.5 text-slate-800 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="accent-emerald-600 mt-0.5"
            />
            <span>
              {isBlade
                ? 'I verified the Z Up / Z Down heights above and placed a cutting mat on the X2D bed to protect the plate.'
                : 'I verified the Z Up / Z Down heights above for my X2D pen holder (nozzle touches bed at Z=0).'}
            </span>
          </label>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onViewGCode();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Inspect G-Code
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-md border border-slate-300 bg-white hover:bg-slate-100 text-xs font-medium text-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={() => {
                onDownloadAll();
                onClose();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download ({bundle.parts.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
