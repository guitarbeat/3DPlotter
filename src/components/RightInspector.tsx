import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignLeft,
  AlignRight,
  Bold,
  ChevronDown,
  ChevronRight,
  Combine,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  Italic,
  LayoutGrid,
  Link2,
  Link2Off,
  Lock,
  Maximize2,
  RotateCcw,
  RotateCw,
  Scissors,
  SquareMinus,
  Underline,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type {
  CanvasItem,
  DrawFillStyle,
  MachineSettings,
  TextAlign,
  TextFontStyle,
  TextMeta,
  ToolCalibration,
} from '../types/studio';
import {
  CUT_MATERIAL_PRESETS,
  DRAW_MATERIAL_PRESETS,
  MAT_PRESETS,
  PRINTER_PRESETS,
  createDefaultMachineSettings,
} from '../engine/presets';
import { TEXT_FONT_STYLES, rebuildTextItem } from '../engine/fonts';
import { triggerTextDownload } from '../engine/shared/downloads';
import type { ArrangementMode, RotationStep } from '../engine/sticker/types';

interface RightInspectorProps {
  selectedItem: CanvasItem | null;
  items: CanvasItem[];
  settings: MachineSettings;
  onDeselect: () => void;
  onCloseSetup: () => void;
  onUpdateItem: (id: string, patch: Partial<CanvasItem>, recordHistory?: boolean) => void;
  onAddCutBorder: (
    sourceId: string,
    offsetMm: number,
    style?: 'contour' | 'hull',
    opts?: { mergeNearby: boolean; fillHoles: boolean }
  ) => void;
  onTileItemOnMat: (
    sourceId: string,
    opts: {
      copies: number | null;
      gapMm: number;
      rotationStep: RotationStep;
      arrangement: ArrangementMode;
    }
  ) => void;
  onBooleanCombine: (primaryId: string, secondaryId: string, op: 'union' | 'difference') => void;
  onCenterItem: (id: string) => void;
  onFitItem: (id: string) => void;
  onUpdateSettings: (updater: (prev: MachineSettings) => MachineSettings) => void;
  onLoadCalibrationTest: () => void;
  onNotify: (msg: string) => void;
}

export function RightInspector({
  selectedItem,
  items,
  settings,
  onDeselect,
  onCloseSetup,
  onUpdateItem,
  onAddCutBorder,
  onTileItemOnMat,
  onBooleanCombine,
  onCenterItem,
  onFitItem,
  onUpdateSettings,
  onLoadCalibrationTest,
  onNotify,
}: RightInspectorProps) {
  const [lockAspect, setLockAspect] = useState(true);
  const [offsetMm, setOffsetMm] = useState(4.0);
  const [borderStyle, setBorderStyle] = useState<'contour' | 'hull'>('contour');
  const [borderMergeNearby, setBorderMergeNearby] = useState(true);
  const [borderFillHoles, setBorderFillHoles] = useState(true);
  const [tileFillMat, setTileFillMat] = useState(true);
  const [tileArrangement, setTileArrangement] = useState<ArrangementMode>('nest');
  const [tileCopies, setTileCopies] = useState(6);
  const [tileGapMm, setTileGapMm] = useState(2);
  const [tileRotation, setTileRotation] = useState<RotationStep>(90);
  const [booleanTargetId, setBooleanTargetId] = useState<string>('');
  const [showTileNest, setShowTileNest] = useState(false);
  const [showCombine, setShowCombine] = useState(false);
  const [showMoreLayer, setShowMoreLayer] = useState(false);

  // Progressive disclosure for machine & calibration settings
  const [showBladeComp, setShowBladeComp] = useState(false);
  const [showToolOffset, setShowToolOffset] = useState(false);
  const [showBedHoming, setShowBedHoming] = useState(false);
  const [showBambuHelp, setShowBambuHelp] = useState(false);

  const profileInputRef = useRef<HTMLInputElement>(null);

  const isBlade = settings.toolMode === 'blade';
  const activeToolKey: 'cutTool' | 'drawTool' = isBlade ? 'cutTool' : 'drawTool';
  const activeTool = settings[activeToolKey];

  const updateActiveTool = (field: keyof ToolCalibration, value: number) => {
    onUpdateSettings((prev) => ({
      ...prev,
      [activeToolKey]: { ...prev[activeToolKey], [field]: value },
    }));
  };

  const handleWidthChange = (val: number) => {
    if (!selectedItem || !Number.isFinite(val) || val < 1) return;
    if (lockAspect && selectedItem.width > 0) {
      const ratio = selectedItem.height / selectedItem.width;
      onUpdateItem(selectedItem.id, { width: val, height: Math.max(1, val * ratio) });
    } else {
      onUpdateItem(selectedItem.id, { width: val });
    }
  };

  const handleHeightChange = (val: number) => {
    if (!selectedItem || !Number.isFinite(val) || val < 1) return;
    if (lockAspect && selectedItem.height > 0) {
      const ratio = selectedItem.width / selectedItem.height;
      onUpdateItem(selectedItem.id, { height: val, width: Math.max(1, val * ratio) });
    } else {
      onUpdateItem(selectedItem.id, { height: val });
    }
  };

  const applyPrinter = (printerId: string) => {
    const p = PRINTER_PRESETS.find((pr) => pr.id === printerId);
    if (!p) return;
    onUpdateSettings((prev) => ({
      ...prev,
      mat: {
        ...prev.mat,
        printerId: p.id,
        bedX: p.id === 'custom' ? prev.mat.bedX : p.bedX,
        bedY: p.id === 'custom' ? prev.mat.bedY : p.bedY,
      },
    }));
  };

  const applyMatPreset = (matId: string) => {
    const m = MAT_PRESETS.find((mp) => mp.id === matId);
    if (!m) return;
    onUpdateSettings((prev) => {
      const w = m.id === 'custom' ? prev.mat.sheetW : m.width;
      const h = m.id === 'custom' ? prev.mat.sheetH : m.height;
      return {
        ...prev,
        mat: {
          ...prev.mat,
          matPresetId: m.id,
          sheetW: w,
          sheetH: h,
          sheetX: Math.max(0, Math.round((prev.mat.bedX - w) / 2)),
          sheetY: Math.max(0, Math.round((prev.mat.bedY - h) / 2)),
        },
      };
    });
  };

  const applyActivePreset = (presetId: string) => {
    if (isBlade) {
      const p = CUT_MATERIAL_PRESETS.find((m) => m.id === presetId);
      if (!p) return;
      onUpdateSettings((prev) => ({
        ...prev,
        cutPresetId: p.id,
        cutTool: {
          ...prev.cutTool,
          feedWork: p.feedWork,
          accel: p.accel,
          feedLand: p.feedLand,
        },
        knife: {
          ...prev.knife,
          bladeOffset: p.knifeOffset ?? prev.knife.bladeOffset,
          cornerAngle: p.cornerAngle ?? prev.knife.cornerAngle,
          overcut: p.overcut ?? prev.knife.overcut,
        },
      }));
    } else {
      const p = DRAW_MATERIAL_PRESETS.find((m) => m.id === presetId);
      if (!p) return;
      onUpdateSettings((prev) => ({
        ...prev,
        drawPresetId: p.id,
        drawTool: {
          ...prev.drawTool,
          feedWork: p.feedWork,
          accel: p.accel,
          feedLand: p.feedLand,
        },
      }));
    }
  };

  const handleExportProfile = () => {
    const payload = {
      app: 'X2D Craft Studio',
      version: 2,
      savedAt: new Date().toISOString(),
      settings,
    };
    triggerTextDownload(
      JSON.stringify(payload, null, 2),
      'x2d-plotter-profile.json',
      'application/json'
    );
    onNotify('Saved X2D machine profile.');
  };

  const handleImportProfile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!parsed?.settings?.mat || !parsed?.settings?.cutTool) {
          onNotify('Invalid profile JSON.');
          return;
        }
        onUpdateSettings((prev) => ({ ...prev, ...(parsed.settings as Partial<MachineSettings>) }));
        onNotify('Loaded X2D machine profile.');
      } catch {
        onNotify('Could not parse profile JSON.');
      }
    };
    reader.readAsText(file);
  };

  const hasClosedShapes =
    selectedItem?.shapes.some((s) => s.contours.some((c) => c.closed) || s.fill === 1) ?? false;

  const otherClosedItems = useMemo(() => {
    if (!selectedItem || !hasClosedShapes) return [];
    return items.filter(
      (it) =>
        it.id !== selectedItem.id &&
        it.visible &&
        it.shapes.some((s) => s.contours.some((c) => c.closed) || s.fill === 1)
    );
  }, [items, selectedItem, hasClosedShapes]);

  useEffect(() => {
    if (otherClosedItems.length === 0) {
      setBooleanTargetId('');
    } else if (!otherClosedItems.some((it) => it.id === booleanTargetId)) {
      setBooleanTargetId(otherClosedItems[0].id);
    }
  }, [otherClosedItems, booleanTargetId]);

  const activePresets = isBlade ? CUT_MATERIAL_PRESETS : DRAW_MATERIAL_PRESETS;
  const activePresetId = isBlade ? settings.cutPresetId : settings.drawPresetId;

  return (
    <aside
      aria-label="Tool and layer settings"
      className="w-[272px] shrink-0 bg-white border-l border-slate-200 flex flex-col min-h-0"
    >
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {selectedItem ? (
          /* ==================== SELECTED LAYER INSPECTOR ==================== */
          <>
            <div className="flex items-center justify-between gap-1.5">
              <input
                type="text"
                aria-label="Layer name"
                disabled={selectedItem.locked}
                value={selectedItem.name}
                onChange={(e) => onUpdateItem(selectedItem.id, { name: e.target.value })}
                className="flex-1 min-w-0 text-sm font-semibold text-slate-900 bg-transparent border-b border-transparent hover:border-slate-300 focus:border-emerald-600 focus:outline-none py-0.5 disabled:opacity-70 disabled:hover:border-transparent"
              />
              <div className="flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  data-testid="inspector-lock-toggle"
                  aria-pressed={selectedItem.locked}
                  aria-label={selectedItem.locked ? 'Unlock selected item' : 'Lock selected item'}
                  title={
                    selectedItem.locked
                      ? 'Unlock item to allow dragging and editing'
                      : 'Lock item to prevent accidental dragging or modification'
                  }
                  onClick={() => {
                    const nextLocked = !selectedItem.locked;
                    onUpdateItem(selectedItem.id, { locked: nextLocked });
                    onNotify(
                      nextLocked
                        ? `Locked "${selectedItem.name}" (still visible).`
                        : `Unlocked "${selectedItem.name}".`
                    );
                  }}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    selectedItem.locked
                      ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100 border border-transparent'
                  }`}
                >
                  {selectedItem.locked ? (
                    <>
                      <Lock className="w-3.5 h-3.5" aria-hidden="true" />
                      Locked
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3.5 h-3.5" aria-hidden="true" />
                      Lock
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onDeselect}
                  aria-label="Deselect layer"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {selectedItem.locked && (
              <p
                data-testid="inspector-locked-notice"
                className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-md px-2.5 py-1.5"
              >
                Item locked — visible on mat, dragging and edits disabled.
              </p>
            )}

            {/* Live Rich Text Editor (shown whenever a Text layer is selected) */}
            {selectedItem.kind === 'text' && (() => {
              const tm = selectedItem.meta ?? {};
              const fontStyle: TextFontStyle = tm.fontStyle ?? 'sans';
              const align: TextAlign = tm.align ?? 'left';
              const fontSizeMm = tm.fontSizeMm ?? Number(Math.max(3, Math.min(36, selectedItem.height)).toFixed(1));
              const lineHeight =
                tm.lineHeight && tm.lineHeight > 4
                  ? Number((tm.lineHeight / 7).toFixed(2))
                  : (tm.lineHeight ?? 1.55);
              const spacing = tm.spacing ?? 1.2;
              const bold = Boolean(tm.bold);
              const italic = Boolean(tm.italic);
              const underline = Boolean(tm.underline);
              const wordWrap = Boolean(tm.wordWrap);
              const wrapWidthMm = tm.wrapWidthMm ?? Math.max(40, settings.mat.sheetW - 24);

              const updateText = (patch: Partial<TextMeta>, recordHistory = true) => {
                const rebuilt = rebuildTextItem(selectedItem, patch);
                if (rebuilt) onUpdateItem(selectedItem.id, rebuilt, recordHistory);
              };

              return (
                <section className="space-y-3" data-testid="rich-text-editor">
                  <fieldset
                    disabled={selectedItem.locked}
                    className="min-w-0 w-full border-0 p-0 m-0 space-y-3 disabled:opacity-60"
                  >
                  <div className="space-y-1.5">
                    <label htmlFor="inspector-text-content" className="block text-xs font-semibold text-slate-900">
                      Text Content
                    </label>
                    <textarea
                      id="inspector-text-content"
                      rows={4}
                      value={tm.text ?? ''}
                      onChange={(e) => updateText({ text: e.target.value }, false)}
                      placeholder="Type or paste multi-line text..."
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600 resize-y leading-relaxed font-mono"
                    />
                  </div>

                  {/* Formatting Toolbar: B / I / U | Left / Center / Right */}
                  <div className="flex items-center justify-between gap-1.5">
                    <div
                      role="group"
                      aria-label="Text emphasis"
                      className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5"
                    >
                      <button
                        type="button"
                        aria-label="Bold"
                        aria-pressed={bold}
                        onClick={() => updateText({ bold: !bold })}
                        className={`p-1.5 rounded transition-colors cursor-pointer ${
                          bold ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Bold className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Italic"
                        aria-pressed={italic}
                        onClick={() => updateText({ italic: !italic })}
                        className={`p-1.5 rounded transition-colors cursor-pointer ${
                          italic ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Italic className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        aria-label="Underline"
                        aria-pressed={underline}
                        onClick={() => updateText({ underline: !underline })}
                        className={`p-1.5 rounded transition-colors cursor-pointer ${
                          underline ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Underline className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div
                      role="group"
                      aria-label="Text alignment"
                      className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5"
                    >
                      {(
                        [
                          { id: 'left', label: 'Align left', Icon: AlignLeft },
                          { id: 'center', label: 'Align center', Icon: AlignCenter },
                          { id: 'right', label: 'Align right', Icon: AlignRight },
                        ] as const
                      ).map(({ id, label, Icon }) => (
                        <button
                          key={id}
                          type="button"
                          aria-label={label}
                          aria-pressed={align === id}
                          onClick={() => updateText({ align: id })}
                          className={`p-1.5 rounded transition-colors cursor-pointer ${
                            align === id
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-500 hover:text-slate-900'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Font Style */}
                  <div>
                    <label htmlFor="inspector-font-style" className="block text-[11px] text-slate-500 mb-1">
                      Plotter Font Style
                    </label>
                    <select
                      id="inspector-font-style"
                      value={fontStyle}
                      onChange={(e) => updateText({ fontStyle: e.target.value as TextFontStyle })}
                      className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                    >
                      {TEXT_FONT_STYLES.map((f) => (
                        <option key={f.id} value={f.id}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Size (mm) & Line Height */}
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="inspector-font-size" className="block text-[11px] text-slate-500 mb-1">
                        Letter Height (mm)
                      </label>
                      <input
                        id="inspector-font-size"
                        type="number"
                        min={2}
                        max={60}
                        step={0.5}
                        value={Number(fontSizeMm.toFixed(1))}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 2) updateText({ fontSizeMm: v });
                        }}
                        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="inspector-line-height" className="block text-[11px] text-slate-500 mb-1">
                        Line Spacing
                      </label>
                      <input
                        id="inspector-line-height"
                        type="number"
                        min={1.1}
                        max={3.0}
                        step={0.1}
                        value={Number(lineHeight.toFixed(2))}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 1.05) updateText({ lineHeight: v });
                        }}
                        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>

                  {/* Letter Spacing (Tracking) */}
                  <div>
                    <div className="flex justify-between text-[11px] text-slate-500 mb-0.5">
                      <label htmlFor="inspector-letter-spacing">Letter Spacing</label>
                      <span className="font-mono tabular-nums">{spacing.toFixed(1)}</span>
                    </div>
                    <input
                      id="inspector-letter-spacing"
                      type="range"
                      min={0.4}
                      max={3.5}
                      step={0.1}
                      value={spacing}
                      onChange={(e) => updateText({ spacing: parseFloat(e.target.value) }, false)}
                      className="w-full accent-emerald-600"
                    />
                  </div>

                  {/* Word Wrap & Max Width */}
                  <div className="space-y-2 pt-1">
                    <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={wordWrap}
                        onChange={(e) => updateText({ wordWrap: e.target.checked, wrapWidthMm })}
                        className="accent-emerald-600"
                      />
                      Auto word-wrap long lines
                    </label>
                    {wordWrap && (
                      <div>
                        <div className="flex justify-between text-[11px] text-slate-500 mb-0.5">
                          <label htmlFor="inspector-wrap-width">Max Line Width</label>
                          <span className="font-mono tabular-nums">{Math.round(wrapWidthMm)} mm</span>
                        </div>
                        <input
                          id="inspector-wrap-width"
                          type="range"
                          min={30}
                          max={Math.max(60, Math.round(settings.mat.sheetW - 10))}
                          step={5}
                          value={Math.round(wrapWidthMm)}
                          onChange={(e) =>
                            updateText({ wrapWidthMm: parseInt(e.target.value, 10) }, false)
                          }
                          className="w-full accent-emerald-600"
                        />
                      </div>
                    )}
                  </div>
                  </fieldset>
                </section>
              );
            })()}



            {/* Mode-Specific Primary Tool Action */}
            {isBlade ? (
              <section className="space-y-2.5" data-testid="cut-border-section">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">Cut Border</span>
                  <span className="text-xs font-mono tabular-nums text-slate-500">
                    +{offsetMm.toFixed(1)} mm
                  </span>
                </div>

                <div
                  role="group"
                  aria-label="Cut border style"
                  className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
                >
                  {(
                    [
                      { id: 'contour', label: 'Contour' },
                      { id: 'hull', label: 'Convex Hull' },
                    ] as const
                  ).map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      aria-pressed={borderStyle === st.id}
                      onClick={() => setBorderStyle(st.id)}
                      className={`py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                        borderStyle === st.id
                          ? 'bg-white text-slate-900 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>

                <input
                  type="range"
                  aria-label="Cut border offset in millimeters"
                  min={1.0}
                  max={14.0}
                  step={0.5}
                  value={offsetMm}
                  onChange={(e) => setOffsetMm(parseFloat(e.target.value))}
                  className="w-full accent-emerald-600"
                />

                {borderStyle === 'contour' && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={borderMergeNearby}
                        onChange={(e) => setBorderMergeNearby(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      Merge gaps
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={borderFillHoles}
                        onChange={(e) => setBorderFillHoles(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      Fill holes
                    </label>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() =>
                    onAddCutBorder(selectedItem.id, offsetMm, borderStyle, {
                      mergeNearby: borderMergeNearby,
                      fillHoles: borderFillHoles,
                    })
                  }
                  className="w-full inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
                >
                  <Scissors className="w-3.5 h-3.5" aria-hidden="true" />
                  Add Cut Border
                </button>
              </section>
            ) : (
              hasClosedShapes && (
                <section className="space-y-2.5">
                  <fieldset
                    disabled={selectedItem.locked}
                    className="min-w-0 w-full border-0 p-0 m-0 space-y-2.5 disabled:opacity-60"
                  >
                  <span className="block text-xs font-semibold text-slate-900">Pen Fill</span>
                  <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                    {(
                      [
                        { id: 'outline', label: 'Outline' },
                        { id: 'hatch', label: 'Hatch' },
                        { id: 'contour', label: 'Contour' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() =>
                          onUpdateItem(selectedItem.id, { fillStyle: st.id as DrawFillStyle })
                        }
                        className={`py-1.5 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                          selectedItem.fillStyle === st.id
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                  {selectedItem.fillStyle !== 'outline' && (
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="fill-spacing" className="block text-[11px] text-slate-500 mb-1">
                          Gap (mm)
                        </label>
                        <input
                          id="fill-spacing"
                          type="number"
                          min={0.2}
                          max={8}
                          step={0.1}
                          value={selectedItem.hatchSpacing}
                          onChange={(e) =>
                            onUpdateItem(selectedItem.id, {
                              hatchSpacing: Math.max(0.2, parseFloat(e.target.value) || 0.8),
                            })
                          }
                          className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                        />
                      </div>
                      {selectedItem.fillStyle === 'hatch' && (
                        <div>
                          <label htmlFor="fill-angle" className="block text-[11px] text-slate-500 mb-1">
                            Angle (°)
                          </label>
                          <input
                            id="fill-angle"
                            type="number"
                            min={-180}
                            max={180}
                            step={5}
                            value={selectedItem.hatchAngle}
                            onChange={(e) =>
                              onUpdateItem(selectedItem.id, {
                                hatchAngle: parseFloat(e.target.value) || 0,
                              })
                            }
                            className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                          />
                        </div>
                      )}
                    </div>
                  )}
                  </fieldset>
                </section>
              )
            )}

            <fieldset
              disabled={selectedItem.locked}
              className="min-w-0 w-full border-0 p-0 m-0 space-y-5 disabled:opacity-60"
            >
            {/* Size & Quick Align */}
            <section className="space-y-3 pt-4 border-t border-slate-100">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900">Size (mm)</span>
                <button
                  type="button"
                  onClick={() => setLockAspect((v) => !v)}
                  aria-label={lockAspect ? 'Unlock aspect ratio' : 'Lock aspect ratio'}
                  className={`inline-flex items-center gap-1 text-[11px] font-medium cursor-pointer ${
                    lockAspect ? 'text-emerald-700' : 'text-slate-400 hover:text-slate-600'
                  }`}
                >
                  {lockAspect ? <Link2 className="w-3.5 h-3.5" /> : <Link2Off className="w-3.5 h-3.5" />}
                  {lockAspect ? 'Locked' : 'Free'}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="item-w" className="block text-[11px] text-slate-500 mb-1">
                    Width
                  </label>
                  <input
                    id="item-w"
                    type="number"
                    min={1}
                    max={400}
                    step={0.5}
                    value={Number(selectedItem.width.toFixed(1))}
                    onChange={(e) => handleWidthChange(parseFloat(e.target.value))}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="item-h" className="block text-[11px] text-slate-500 mb-1">
                    Height
                  </label>
                  <input
                    id="item-h"
                    type="number"
                    min={1}
                    max={400}
                    step={0.5}
                    value={Number(selectedItem.height.toFixed(1))}
                    onChange={(e) => handleHeightChange(parseFloat(e.target.value))}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onCenterItem(selectedItem.id)}
                  className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <AlignCenterHorizontal className="w-3.5 h-3.5" />
                  Center
                </button>
                <button
                  type="button"
                  onClick={() => onFitItem(selectedItem.id)}
                  className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border border-slate-200 hover:bg-slate-50 text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  Fit Sheet
                </button>
              </div>
            </section>

            {/* Tile & Nest Copies on Mat (collapsed by default) */}
            <section className="space-y-2.5 pt-4 border-t border-slate-100" data-testid="tile-nest-section">
              <button
                type="button"
                onClick={() => setShowTileNest((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <span>Tile &amp; Nest on Mat</span>
                {showTileNest ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>

              {showTileNest && (
                <div className="space-y-2.5 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-slate-500">Layout</span>
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={tileFillMat}
                        onChange={(e) => setTileFillMat(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      Fill mat
                    </label>
                  </div>

                  <div
                    role="group"
                    aria-label="Tiling arrangement"
                    className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
                  >
                    {(
                      [
                        { id: 'nest', label: 'Nest Shapes' },
                        { id: 'grid', label: 'Plain Grid' },
                      ] as const
                    ).map((mode) => (
                      <button
                        key={mode.id}
                        type="button"
                        aria-pressed={tileArrangement === mode.id}
                        onClick={() => setTileArrangement(mode.id)}
                        className={`py-1 rounded-md text-xs font-medium cursor-pointer whitespace-nowrap ${
                          tileArrangement === mode.id
                            ? 'bg-white text-slate-900 shadow-xs font-semibold'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {mode.label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label htmlFor="tile-copies" className="block text-[10.5px] text-slate-500 mb-1">
                        Copies
                      </label>
                      <input
                        id="tile-copies"
                        type="number"
                        min={1}
                        max={120}
                        step={1}
                        disabled={tileFillMat}
                        value={tileFillMat ? '' : tileCopies}
                        placeholder="Auto"
                        onChange={(e) =>
                          setTileCopies(Math.max(1, Math.min(120, parseInt(e.target.value, 10) || 1)))
                        }
                        className="w-full rounded-md border border-slate-300 px-1.5 py-1 text-xs font-mono disabled:bg-slate-50 disabled:text-slate-400"
                      />
                    </div>
                    <div>
                      <label htmlFor="tile-gap" className="block text-[10.5px] text-slate-500 mb-1">
                        Gap (mm)
                      </label>
                      <input
                        id="tile-gap"
                        type="number"
                        min={0}
                        max={25}
                        step={0.5}
                        value={tileGapMm}
                        onChange={(e) =>
                          setTileGapMm(Math.max(0, Math.min(25, parseFloat(e.target.value) || 0)))
                        }
                        className="w-full rounded-md border border-slate-300 px-1.5 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="tile-rot" className="block text-[10.5px] text-slate-500 mb-1">
                        Rotate
                      </label>
                      <select
                        id="tile-rot"
                        disabled={tileArrangement === 'grid'}
                        value={tileRotation}
                        onChange={(e) => setTileRotation(parseInt(e.target.value, 10) as RotationStep)}
                        className="w-full rounded-md border border-slate-300 bg-white px-1 py-1 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-400"
                      >
                        <option value={0}>None</option>
                        <option value={180}>180°</option>
                        <option value={90}>90°</option>
                        <option value={45}>45°</option>
                        <option value={15}>15°</option>
                      </select>
                    </div>
                  </div>

                  <button
                    type="button"
                    data-testid="btn-nest-item-mat"
                    onClick={() =>
                      onTileItemOnMat(selectedItem.id, {
                        copies: tileFillMat ? null : tileCopies,
                        gapMm: tileGapMm,
                        rotationStep: tileRotation,
                        arrangement: tileArrangement,
                      })
                    }
                    className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md border border-slate-300 hover:border-emerald-600 hover:text-emerald-700 bg-white text-xs font-semibold text-slate-800 cursor-pointer whitespace-nowrap"
                  >
                    <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
                    {tileFillMat
                      ? tileArrangement === 'grid'
                        ? 'Fill Grid on Mat'
                        : 'Fill & Nest on Mat'
                      : tileArrangement === 'grid'
                        ? `Grid ${tileCopies} Copies`
                        : `Nest ${tileCopies} Copies`}
                  </button>
                </div>
              )}
            </section>

            {/* Boolean Combine (collapsed by default) */}
            {hasClosedShapes && otherClosedItems.length > 0 && (
              <section className="space-y-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCombine((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <span>Combine Shapes</span>
                  {showCombine ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {showCombine && (
                  <div className="space-y-2 pt-1">
                    <select
                      id="bool-target-select"
                      aria-label="Target layer to combine with"
                      value={booleanTargetId}
                      onChange={(e) => setBooleanTargetId(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    >
                      {otherClosedItems.map((it) => (
                        <option key={it.id} value={it.id}>
                          {it.name}
                        </option>
                      ))}
                    </select>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={!booleanTargetId}
                        onClick={() =>
                          booleanTargetId && onBooleanCombine(selectedItem.id, booleanTargetId, 'union')
                        }
                        className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border border-slate-200 hover:border-emerald-600 hover:text-emerald-700 bg-white text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        <Combine className="w-3.5 h-3.5" aria-hidden="true" />
                        Weld
                      </button>
                      <button
                        type="button"
                        disabled={!booleanTargetId}
                        onClick={() =>
                          booleanTargetId &&
                          onBooleanCombine(selectedItem.id, booleanTargetId, 'difference')
                        }
                        className="inline-flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-md border border-slate-200 hover:border-red-600 hover:text-red-700 bg-white text-xs font-medium text-slate-700 cursor-pointer whitespace-nowrap"
                      >
                        <SquareMinus className="w-3.5 h-3.5" aria-hidden="true" />
                        Subtract
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            </fieldset>

            {/* Position, Rotate & Flip */}
            <section className="pt-4 border-t border-slate-100 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowMoreLayer((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <span>Position, Rotate &amp; Flip</span>
                {showMoreLayer ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {showMoreLayer && (
                <fieldset
                  disabled={selectedItem.locked}
                  className="min-w-0 w-full border-0 p-0 m-0 space-y-2.5 pt-1 disabled:opacity-60"
                >
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="item-x" className="block text-[11px] text-slate-500 mb-1">
                        X (mm)
                      </label>
                      <input
                        id="item-x"
                        type="number"
                        step={0.5}
                        value={Number(selectedItem.x.toFixed(1))}
                        onChange={(e) =>
                          onUpdateItem(selectedItem.id, { x: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="item-y" className="block text-[11px] text-slate-500 mb-1">
                        Y (mm)
                      </label>
                      <input
                        id="item-y"
                        type="number"
                        step={0.5}
                        value={Number(selectedItem.y.toFixed(1))}
                        onChange={(e) =>
                          onUpdateItem(selectedItem.id, { y: parseFloat(e.target.value) || 0 })
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="item-rot"
                      aria-label="Rotation degrees"
                      type="number"
                      step={5}
                      value={Math.round(selectedItem.rotation)}
                      onChange={(e) =>
                        onUpdateItem(selectedItem.id, { rotation: parseFloat(e.target.value) || 0 })
                      }
                      className="w-16 rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                    />
                    <button
                      type="button"
                      aria-label="Rotate 90° left"
                      onClick={() =>
                        onUpdateItem(selectedItem.id, { rotation: selectedItem.rotation - 90 })
                      }
                      className="p-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Rotate 90° right"
                      onClick={() =>
                        onUpdateItem(selectedItem.id, { rotation: selectedItem.rotation + 90 })
                      }
                      className="p-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-slate-700 cursor-pointer"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Flip horizontally"
                      onClick={() =>
                        onUpdateItem(selectedItem.id, { mirrorX: !selectedItem.mirrorX })
                      }
                      className={`p-1.5 rounded-md border cursor-pointer ${
                        selectedItem.mirrorX
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <FlipHorizontal2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Flip vertically"
                      onClick={() =>
                        onUpdateItem(selectedItem.id, { mirrorY: !selectedItem.mirrorY })
                      }
                      className={`p-1.5 rounded-md border cursor-pointer ${
                        selectedItem.mirrorY
                          ? 'border-emerald-600 bg-emerald-50 text-emerald-700'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <FlipVertical2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </fieldset>
              )}
            </section>
          </>
        ) : (
          /* ==================== SINGLE ACTIVE TOOL & MACHINE SETUP ==================== */
          <>
            {/* Active Tool Preset + Close */}
            <section className="space-y-3" data-testid="machine-setup-panel">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-xs font-semibold text-slate-900">
                    {isBlade ? 'Blade Setup' : 'Pen Setup'}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isBlade
                      ? 'Drag-knife cutting for all visible vectors.'
                      : 'Single-pass ink plotting for all visible vectors.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onCloseSetup}
                  aria-label="Close machine setup"
                  className="p-1 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div>
                <label htmlFor="active-preset-select" className="block text-[11px] text-slate-500 mb-1">
                  {isBlade ? 'Material Preset' : 'Pen Preset'}
                </label>
                <select
                  id="active-preset-select"
                  value={activePresetId}
                  onChange={(e) => applyActivePreset(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {activePresets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            </section>

            {/* Z Heights, Feeds & Settle Time (learned from BambuPlot) */}
            <section className="space-y-2.5 pt-4 border-t border-slate-100">
              <h2 className="text-xs font-semibold text-slate-900">Z Heights &amp; Feeds</h2>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="active-z-down" className="block text-[11px] text-slate-500 mb-1">
                    {isBlade ? 'Z Cut (mm)' : 'Z Draw (mm)'}
                  </label>
                  <input
                    id="active-z-down"
                    type="number"
                    step={isBlade ? 0.05 : 0.1}
                    value={activeTool.zDown}
                    onChange={(e) => updateActiveTool('zDown', parseFloat(e.target.value) || 0)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="active-z-up" className="block text-[11px] text-slate-500 mb-1">
                    Z Lift (mm)
                  </label>
                  <input
                    id="active-z-up"
                    type="number"
                    step={0.5}
                    value={activeTool.zUp}
                    onChange={(e) => updateActiveTool('zUp', parseFloat(e.target.value) || 0)}
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tool-feed-work" className="block text-[11px] text-slate-500 mb-1">
                    {isBlade ? 'Cut Feed (mm/m)' : 'Draw Feed (mm/m)'}
                  </label>
                  <input
                    id="tool-feed-work"
                    type="number"
                    step={100}
                    value={activeTool.feedWork}
                    onChange={(e) =>
                      updateActiveTool('feedWork', Math.max(60, parseFloat(e.target.value) || 600))
                    }
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tool-feed-travel" className="block text-[11px] text-slate-500 mb-1">
                    Travel Feed (mm/m)
                  </label>
                  <input
                    id="tool-feed-travel"
                    type="number"
                    step={500}
                    value={activeTool.feedTravel}
                    onChange={(e) =>
                      updateActiveTool('feedTravel', Math.max(300, parseFloat(e.target.value) || 3000))
                    }
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tool-feed-z" className="block text-[11px] text-slate-500 mb-1">
                    Z Move (mm/m)
                  </label>
                  <input
                    id="tool-feed-z"
                    type="number"
                    step={100}
                    value={activeTool.feedZ}
                    onChange={(e) =>
                      updateActiveTool('feedZ', Math.max(60, parseFloat(e.target.value) || 600))
                    }
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="tool-settle-ms" className="block text-[11px] text-slate-500 mb-1">
                    Z Settle (ms)
                  </label>
                  <input
                    id="tool-settle-ms"
                    type="number"
                    min={0}
                    max={1000}
                    step={20}
                    value={activeTool.settleMs}
                    onChange={(e) =>
                      updateActiveTool('settleMs', Math.max(0, parseInt(e.target.value, 10) || 0))
                    }
                    className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs font-mono"
                  />
                </div>
              </div>
              <p className="text-[11px] text-slate-500 leading-snug">
                Adds a brief G4 pause after every Z lift/lower so firmware finishes moving before sideways travel. Raise to 150–250 ms if stray marks appear.
              </p>
            </section>

            {/* Sheet Size */}
            <section className="space-y-2.5 pt-4 border-t border-slate-100">
              <label htmlFor="mat-preset-select" className="block text-xs font-semibold text-slate-900">
                Sheet / Mat Size
              </label>
              <select
                id="mat-preset-select"
                value={settings.mat.matPresetId}
                onChange={(e) => applyMatPreset(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {MAT_PRESETS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </section>

            {/* Progressive Disclosure 1: Blade Compensation (Blade Mode only) */}
            {isBlade && (
              <section className="pt-4 border-t border-slate-100 space-y-2.5">
                <button
                  type="button"
                  onClick={() => setShowBladeComp((v) => !v)}
                  className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  <span>Blade Compensation</span>
                  {showBladeComp ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {showBladeComp && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-3 gap-1.5">
                      <div>
                        <label htmlFor="cal-blade-offset" className="block text-[10.5px] text-slate-500 mb-1">
                          Offset (mm)
                        </label>
                        <input
                          id="cal-blade-offset"
                          type="number"
                          min={0}
                          max={2}
                          step={0.05}
                          value={settings.knife.bladeOffset}
                          onChange={(e) =>
                            onUpdateSettings((prev) => ({
                              ...prev,
                              cutPresetId: 'cut_custom',
                              knife: {
                                ...prev.knife,
                                bladeOffset: Math.max(0, parseFloat(e.target.value) || 0),
                              },
                            }))
                          }
                          className="w-full rounded-md border border-slate-300 px-1.5 py-1 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="cal-corner-ang" className="block text-[10.5px] text-slate-500 mb-1">
                          Angle (°)
                        </label>
                        <input
                          id="cal-corner-ang"
                          type="number"
                          min={5}
                          max={90}
                          step={5}
                          value={settings.knife.cornerAngle}
                          onChange={(e) =>
                            onUpdateSettings((prev) => ({
                              ...prev,
                              knife: {
                                ...prev.knife,
                                cornerAngle: Math.max(5, parseFloat(e.target.value) || 25),
                              },
                            }))
                          }
                          className="w-full rounded-md border border-slate-300 px-1.5 py-1 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="cal-overcut" className="block text-[10.5px] text-slate-500 mb-1">
                          Overcut
                        </label>
                        <input
                          id="cal-overcut"
                          type="number"
                          min={0}
                          max={6}
                          step={0.1}
                          value={settings.knife.overcut}
                          onChange={(e) =>
                            onUpdateSettings((prev) => ({
                              ...prev,
                              knife: {
                                ...prev.knife,
                                overcut: Math.max(0, parseFloat(e.target.value) || 0),
                              },
                            }))
                          }
                          className="w-full rounded-md border border-slate-300 px-1.5 py-1 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.knife.insideOut}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            knife: { ...prev.knife, insideOut: e.target.checked },
                          }))
                        }
                        className="accent-emerald-600"
                      />
                      Cut interior holes first
                    </label>
                  </div>
                )}
              </section>
            )}

            {/* Progressive Disclosure 2: Tool Offset (Tip vs Nozzle) & Tuning */}
            <section className="pt-4 border-t border-slate-100 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowToolOffset((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <span>Tool Offset &amp; Acceleration</span>
                {showToolOffset ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {showToolOffset && (
                <div className="space-y-2.5 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="tool-ox" className="block text-[11px] text-slate-500 mb-1">
                        Tool Offset X (mm)
                      </label>
                      <input
                        id="tool-ox"
                        type="number"
                        step={0.5}
                        value={activeTool.toolOffsetX}
                        onChange={(e) =>
                          updateActiveTool('toolOffsetX', parseFloat(e.target.value) || 0)
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="tool-oy" className="block text-[11px] text-slate-500 mb-1">
                        Tool Offset Y (mm)
                      </label>
                      <input
                        id="tool-oy"
                        type="number"
                        step={0.5}
                        value={activeTool.toolOffsetY}
                        onChange={(e) =>
                          updateActiveTool('toolOffsetY', parseFloat(e.target.value) || 0)
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 leading-snug">
                    tipPosition = nozzle + offset. Example: X = -45 for a mount 45 mm left of nozzle. Shaded bed strips show unreachable area.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="tool-feed-land" className="block text-[11px] text-slate-500 mb-1">
                        Land Z (mm/m)
                      </label>
                      <input
                        id="tool-feed-land"
                        type="number"
                        step={50}
                        value={activeTool.feedLand}
                        onChange={(e) =>
                          updateActiveTool('feedLand', Math.max(30, parseFloat(e.target.value) || 240))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="tool-accel" className="block text-[11px] text-slate-500 mb-1">
                        Accel (mm/s²)
                      </label>
                      <input
                        id="tool-accel"
                        type="number"
                        step={50}
                        value={activeTool.accel}
                        onChange={(e) =>
                          updateActiveTool('accel', Math.max(0, parseFloat(e.target.value) || 0))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}
            </section>

            {/* Progressive Disclosure 3: Printer Bed, Homing, Mirror & Profile */}
            <section className="pt-4 border-t border-slate-100 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowBedHoming((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <span>Printer, Homing &amp; Profile</span>
                {showBedHoming ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
              {showBedHoming && (
                <div className="space-y-3 pt-1">
                  <div>
                    <label htmlFor="printer-select" className="block text-[11px] text-slate-500 mb-1">
                      Printer
                    </label>
                    <select
                      id="printer-select"
                      value={settings.mat.printerId}
                      onChange={(e) => applyPrinter(e.target.value)}
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                    >
                      {PRINTER_PRESETS.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.bedX}×{p.bedY})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label htmlFor="sheet-w" className="block text-[11px] text-slate-500 mb-1">
                        Sheet W (mm)
                      </label>
                      <input
                        id="sheet-w"
                        type="number"
                        min={20}
                        max={400}
                        value={settings.mat.sheetW}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            mat: {
                              ...prev.mat,
                              matPresetId: 'custom',
                              sheetW: Math.max(20, parseFloat(e.target.value) || 20),
                            },
                          }))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="sheet-h" className="block text-[11px] text-slate-500 mb-1">
                        Sheet H (mm)
                      </label>
                      <input
                        id="sheet-h"
                        type="number"
                        min={20}
                        max={400}
                        value={settings.mat.sheetH}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            mat: {
                              ...prev.mat,
                              matPresetId: 'custom',
                              sheetH: Math.max(20, parseFloat(e.target.value) || 20),
                            },
                          }))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="sheet-margin" className="block text-[11px] text-slate-500 mb-1">
                        Margin (mm)
                      </label>
                      <input
                        id="sheet-margin"
                        type="number"
                        min={0}
                        max={40}
                        value={settings.mat.margin}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            mat: { ...prev.mat, margin: Math.max(0, parseFloat(e.target.value) || 0) },
                          }))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="cal-clearance" className="block text-[11px] text-slate-500 mb-1">
                        Home Drop (mm)
                      </label>
                      <input
                        id="cal-clearance"
                        type="number"
                        min={10}
                        max={150}
                        step={5}
                        value={settings.homingClearanceZ}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            homingClearanceZ: Math.max(10, parseFloat(e.target.value) || 50),
                          }))
                        }
                        className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs text-slate-700">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.mat.clipToMat}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({
                            ...prev,
                            mat: { ...prev.mat, clipToMat: e.target.checked },
                          }))
                        }
                        className="accent-emerald-600"
                      />
                      Clip paths to safe margin
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.homeAtStart}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({ ...prev, homeAtStart: e.target.checked }))
                        }
                        className="accent-emerald-600"
                      />
                      Home all axes (G28) at start
                    </label>
                    {settings.homeAtStart && (
                      <div className="pl-5 space-y-1.5">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.twoFileSplit}
                            onChange={(e) =>
                              onUpdateSettings((prev) => ({ ...prev, twoFileSplit: e.target.checked }))
                            }
                            className="accent-emerald-600"
                          />
                          Two-file homing split
                        </label>
                        {!settings.twoFileSplit && (
                          <div className="flex items-center justify-between gap-2">
                            <label htmlFor="homing-dwell-sec" className="text-[11px] text-slate-600">
                              Dwell after homing (s)
                            </label>
                            <input
                              id="homing-dwell-sec"
                              type="number"
                              min={0}
                              max={120}
                              step={5}
                              value={settings.homingDwellSec}
                              onChange={(e) =>
                                onUpdateSettings((prev) => ({
                                  ...prev,
                                  homingDwellSec: Math.max(0, parseInt(e.target.value, 10) || 0),
                                }))
                              }
                              className="w-16 rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                            />
                          </div>
                        )}
                      </div>
                    )}
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.motorsOffAtEnd}
                        onChange={(e) =>
                          onUpdateSettings((prev) => ({ ...prev, motorsOffAtEnd: e.target.checked }))
                        }
                        className="accent-emerald-600"
                      />
                      Disable motors at end (M84)
                    </label>

                    <div className="pt-1 border-t border-slate-100 space-y-1.5">
                      <div className="grid grid-cols-2 gap-2">
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.mirrorMachineX}
                            onChange={(e) =>
                              onUpdateSettings((prev) => ({
                                ...prev,
                                mirrorMachineX: e.target.checked,
                              }))
                            }
                            className="accent-emerald-600"
                          />
                          Mirror X
                        </label>
                        <label className="flex items-center gap-2 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={settings.mirrorMachineY}
                            onChange={(e) =>
                              onUpdateSettings((prev) => ({
                                ...prev,
                                mirrorMachineY: e.target.checked,
                              }))
                            }
                            className="accent-emerald-600"
                          />
                          Mirror Y
                        </label>
                      </div>
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={settings.useArcMoves}
                          onChange={(e) =>
                            onUpdateSettings((prev) => ({
                              ...prev,
                              useArcMoves: e.target.checked,
                            }))
                          }
                          className="accent-emerald-600 mt-0.5"
                        />
                        <span>
                          Use G2/G3 arc moves{' '}
                          <span className="block text-[10.5px] text-amber-700">
                            Marlin/Klipper only — do not use on Bambu printers
                          </span>
                        </span>
                      </label>
                    </div>
                  </div>

                  {/* Quick Bambu Printer Guide */}
                  <div className="pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => setShowBambuHelp((v) => !v)}
                      className="w-full flex items-center justify-between text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                    >
                      <span>How to send to a Bambu printer</span>
                      {showBambuHelp ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                    {showBambuHelp && (
                      <ol className="mt-2 space-y-1 text-[11px] text-slate-600 list-decimal pl-4 leading-snug">
                        <li>Export G-code and copy to the microSD card (or send via Bambu Studio / LAN).</li>
                        <li>Run Part 1 (Homing) with no holder attached so Z drops safely.</li>
                        <li>Clip on your holder, leave steppers engaged, and run Part 2.</li>
                      </ol>
                    )}
                  </div>

                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <button
                      type="button"
                      onClick={onLoadCalibrationTest}
                      className="w-full py-1.5 px-2.5 rounded-md border border-slate-200 hover:border-emerald-600 hover:text-emerald-700 bg-white text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      Load 20mm Calibration Test
                    </button>
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={handleExportProfile}
                        className="inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-700 cursor-pointer"
                      >
                        <Download className="w-3 h-3" />
                        Save
                      </button>
                      <input
                        ref={profileInputRef}
                        type="file"
                        accept="application/json,.json"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleImportProfile(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => profileInputRef.current?.click()}
                        className="inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-700 cursor-pointer"
                      >
                        <Upload className="w-3 h-3" />
                        Load
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateSettings(() => createDefaultMachineSettings());
                          onNotify('Restored default X2D settings.');
                        }}
                        className="inline-flex items-center justify-center gap-1 py-1.5 px-1.5 rounded-md border border-slate-200 hover:bg-slate-50 text-[11px] font-medium text-slate-600 cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Reset
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </aside>
  );
}
