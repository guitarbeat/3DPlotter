import { useState } from 'react';
import { AlertTriangle, Check, Copy, Download } from 'lucide-react';
import type { GCodeBundle, GCodeFilePart } from '../types/studio';
import { formatDuration } from '../engine/gcode';

interface GCodeViewProps {
  bundle: GCodeBundle;
  onDownloadPart: (part: GCodeFilePart) => void;
  onDownloadAll: () => void;
  onNotify: (msg: string) => void;
}

const MAX_PREVIEW_LINES = 1500;

export function GCodeView({ bundle, onDownloadPart, onDownloadAll, onNotify }: GCodeViewProps) {
  const [selectedPartId, setSelectedPartId] = useState<string>(bundle.parts[0]?.id ?? '');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activePart =
    bundle.parts.find((p) => p.id === selectedPartId) ?? bundle.parts[0] ?? null;

  const handleCopy = async (part: GCodeFilePart) => {
    try {
      await navigator.clipboard.writeText(part.gcode);
      setCopiedId(part.id);
      onNotify(`Copied ${part.filename} to clipboard.`);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      onNotify('Clipboard copy failed — use Download instead.');
    }
  };

  if (bundle.parts.length === 0) {
    return (
      <main className="flex-1 flex items-center justify-center p-8 bg-[#F5F6F8]">
        <div className="max-w-md text-center bg-white border border-slate-200 rounded-lg p-8 space-y-2">
          <h2 className="text-base font-semibold text-slate-900">No Toolpaths Generated Yet</h2>
          <p className="text-sm text-slate-500">
            Import an SVG, add text, or sketch on the Canvas to generate X2D G-code.
          </p>
        </div>
      </main>
    );
  }

  const previewText = (() => {
    if (!activePart) return '';
    const lines = activePart.gcode.split('\n');
    if (lines.length <= MAX_PREVIEW_LINES) return activePart.gcode;
    return (
      lines.slice(0, MAX_PREVIEW_LINES).join('\n') +
      `\n\n; ... ${(lines.length - MAX_PREVIEW_LINES).toLocaleString()} additional lines omitted from viewer (full file included on download) ...`
    );
  })();

  return (
    <main className="flex-1 min-h-0 flex flex-col bg-[#F5F6F8] p-6 overflow-hidden">
      <div className="max-w-6xl w-full mx-auto flex-1 min-h-0 flex flex-col gap-4">
        {/* Summary & Warnings */}
        <div className="bg-white border border-slate-200 rounded-lg px-5 py-4 flex items-center justify-between gap-4 flex-wrap">
          <div className="space-y-1">
            <h1 className="text-base font-bold text-slate-900">Generated X2D G-Code</h1>
            <div className="flex items-center gap-2.5 text-xs font-mono tabular-nums text-slate-600 flex-wrap">
              <span>{bundle.parts.length} file{bundle.parts.length === 1 ? '' : 's'}</span>
              <span aria-hidden="true">·</span>
              <span>Work {(bundle.totalWorkLenMm / 1000).toFixed(2)} m</span>
              <span aria-hidden="true">·</span>
              <span>Travel {(bundle.totalTravelLenMm / 1000).toFixed(2)} m</span>
              <span aria-hidden="true">·</span>
              <span>{bundle.totalLifts} lifts</span>
              <span aria-hidden="true">·</span>
              <span>Est. {formatDuration(bundle.totalEstimatedSec)}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={onDownloadAll}
            disabled={bundle.hasNozzleReachError}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download All ({bundle.parts.length})
          </button>
        </div>

        {bundle.warnings.length > 0 && (
          <div
            role="alert"
            className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 flex items-start gap-3 text-xs text-amber-900"
          >
            <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              {bundle.warnings.map((w, i) => (
                <p key={i}>{w}</p>
              ))}
            </div>
          </div>
        )}

        {/* File Part Tabs + Code Viewer */}
        <div className="flex-1 min-h-0 bg-white border border-slate-200 rounded-lg flex flex-col overflow-hidden">
          <div className="border-b border-slate-200 px-4 pt-3 flex items-center justify-between gap-4 flex-wrap bg-slate-50/70">
            <div role="tablist" aria-label="G-code file parts" className="flex items-center gap-1">
              {bundle.parts.map((part) => {
                const active = activePart?.id === part.id;
                return (
                  <button
                    key={part.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => setSelectedPartId(part.id)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-t-md border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                      active
                        ? 'border-emerald-600 text-slate-900 bg-white'
                        : 'border-transparent text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    {part.title}
                  </button>
                );
              })}
            </div>

            {activePart && (
              <div className="flex items-center gap-2 pb-2">
                <button
                  type="button"
                  onClick={() => handleCopy(activePart)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-300 bg-white hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  {copiedId === activePart.id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  Copy
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadPart(activePart)}
                  disabled={bundle.hasNozzleReachError}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download {activePart.filename}
                </button>
              </div>
            )}
          </div>

          {activePart && (
            <>
              <div className="px-4 py-2.5 border-b border-slate-200 bg-white text-xs text-slate-600 flex items-center justify-between gap-4 flex-wrap">
                <span>{activePart.instruction}</span>
                <span className="font-mono tabular-nums text-slate-500">
                  {activePart.lineCount.toLocaleString()} lines
                </span>
              </div>
              <pre
                data-testid="gcode-output"
                className="flex-1 min-h-0 overflow-auto p-4 bg-[#0F172A] text-slate-200 font-mono text-[11.5px] leading-relaxed"
              >
                {previewText}
              </pre>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
