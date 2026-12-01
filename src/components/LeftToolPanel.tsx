import { useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Eye,
  EyeOff,
  Lock,
  Pencil,
  Plus,
  Trash2,
  Unlock,
  Upload,
  X,
} from 'lucide-react';
import type { CanvasItem, ToolMode } from '../types/studio';
import { nextItemId } from '../engine/fonts';
import { traceRasterImageToItem } from '../engine/rasterTrace';
import { parseSvgDocument } from '../engine/svgParser';

interface LeftToolPanelProps {
  items: CanvasItem[];
  selectedId: string | null;
  toolMode: ToolMode;
  freehandActive: boolean;
  matCenterX: number;
  matCenterY: number;
  matWidth: number;
  matHeight: number;
  onSelect: (id: string | null) => void;
  onAddItems: (newItems: CanvasItem[], replace?: boolean) => void;
  onToggleVisibility: (id: string) => void;
  onToggleLock: (id: string) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onClearMat: () => void;
  onToggleFreehand: () => void;
  onLoadTemplate: (templateId: 'sticker' | 'calibration' | 'card') => void;
  onNotify: (msg: string) => void;
}

export function LeftToolPanel({
  items,
  selectedId,
  toolMode,
  freehandActive,
  matCenterX,
  matCenterY,
  matWidth,
  matHeight,
  onSelect,
  onAddItems,
  onToggleVisibility,
  onToggleLock,
  onDuplicate,
  onDelete,
  onClearMat,
  onToggleFreehand,
  onLoadTemplate,
  onNotify,
}: LeftToolPanelProps) {
  const [textInput, setTextInput] = useState('HELLO X2D');
  const [showTemplates, setShowTemplates] = useState(false);

  // Inline raster trace state (only shown when user imports a PNG/JPG)
  const [loadedImg, setLoadedImg] = useState<{
    img: HTMLImageElement;
    name: string;
    dataUrl: string;
  } | null>(null);
  const [traceStyle, setTraceStyle] = useState<
    'logo_bw' | 'adaptive_scan' | 'color_sticker' | 'hatch'
  >('logo_bw');
  const [traceCurveMode, setTraceCurveMode] = useState<'spline' | 'polygon'>('spline');
  const [imgThreshold, setImgThreshold] = useState(145);
  const [traceMaxColors, setTraceMaxColors] = useState(6);
  const [stripBg, setStripBg] = useState(true);
  const [showTraceTune, setShowTraceTune] = useState(false);
  const [tracingBusy, setTracingBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeOp = toolMode === 'blade' ? 'cut' : 'draw';

  const handleAddText = async () => {
    const { createTextItem } = await import('../engine/fonts');
    const wrapW = Math.max(40, Math.min(220, matWidth - 24));
    const isMulti = textInput.includes('\n') || textInput.trim().length > 26;
    const item = createTextItem(textInput, matCenterX, matCenterY, activeOp, isMulti ? 5.5 : 10, 1.2, {
      wordWrap: isMulti,
      wrapWidthMm: wrapW,
      align: isMulti ? 'left' : 'center',
    });
    if (!item) {
      onNotify('Enter or paste some text first.');
      return;
    }
    onAddItems([item]);
    onNotify(`Added "${item.name}" — select it to format.`);
  };

  const handleImportFile = (file: File) => {
    if (file.name.toLowerCase().endsWith('.svg') || file.type === 'image/svg+xml') {
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = parseSvgDocument(String(reader.result));
          const maxFit = Math.min(matWidth * 0.7, matHeight * 0.7, 130);
          const scale = Math.min(maxFit / parsed.unitW, maxFit / parsed.unitH);
          const w = Math.max(5, parsed.unitW * scale);
          const h = Math.max(5, parsed.unitH * scale);
          const item: CanvasItem = {
            id: nextItemId('svg'),
            name: file.name.replace(/\.svg$/i, '').slice(0, 24) || 'SVG Design',
            kind: 'svg',
            operation: activeOp,
            visible: true,
            locked: false,
            unitW: parsed.unitW,
            unitH: parsed.unitH,
            x: matCenterX - w / 2,
            y: matCenterY - h / 2,
            width: w,
            height: h,
            rotation: 0,
            mirrorX: false,
            mirrorY: false,
            shapes: parsed.shapes,
            fillStyle: 'outline',
            hatchAngle: 45,
            hatchSpacing: 1.2,
            hatchCross: false,
          };
          onAddItems([item]);
          onNotify(`Imported ${file.name}.`);
        } catch (err) {
          onNotify(err instanceof Error ? err.message : 'Could not parse SVG file.');
        }
      };
      reader.readAsText(file);
      return;
    }

    if (file.type.startsWith('image/')) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result);
        const img = new Image();
        img.onload = () => {
          setLoadedImg({ img, name: file.name, dataUrl });
          onNotify(`Loaded ${file.name} — choose a trace style below.`);
        };
        img.src = dataUrl;
      };
      reader.readAsDataURL(file);
      return;
    }

    onNotify('Choose an SVG, PNG, JPG, or WebP file.');
  };

  const handleTraceImage = async () => {
    if (!loadedImg) return;

    if (traceStyle === 'hatch') {
      const item = traceRasterImageToItem(
        loadedImg.img,
        loadedImg.name,
        {
          threshold: imgThreshold,
          invert: false,
          spacingPx: 5,
          angleDeg: 45,
          crossHatch: false,
        },
        matCenterX,
        matCenterY,
        80
      );
      if (!item) {
        onNotify('No dark regions detected — try adjusting the threshold.');
        return;
      }
      onAddItems([item]);
      setLoadedImg(null);
      onNotify(`Hatched ${loadedImg.name} onto the bed.`);
      return;
    }

    setTracingBusy(true);
    try {
      const resp = await fetch('/api/trace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imageBase64: loadedImg.dataUrl,
          options: {
            tracePreset: traceStyle,
            hierarchical: 'cutout',
            mode: traceCurveMode,
            binaryThreshold: imgThreshold,
            maxColors: traceMaxColors,
            stripBackground: stripBg,
          },
        }),
      });
      const payload = (await resp.json()) as {
        svg?: string;
        pathCount?: number;
        error?: string;
      };
      if (!resp.ok || !payload.svg) {
        throw new Error(payload.error || 'Vector tracing failed.');
      }
      const parsed = parseSvgDocument(payload.svg);
      const maxFit = Math.min(matWidth * 0.65, matHeight * 0.65, 110);
      const scale = Math.min(maxFit / parsed.unitW, maxFit / parsed.unitH);
      const w = Math.max(8, parsed.unitW * scale);
      const h = Math.max(8, parsed.unitH * scale);
      const item: CanvasItem = {
        id: nextItemId('trc'),
        name: loadedImg.name.replace(/\.[^.]+$/, '').slice(0, 22) || 'Traced Vector',
        kind: 'svg',
        operation: activeOp,
        visible: true,
        locked: false,
        unitW: parsed.unitW,
        unitH: parsed.unitH,
        x: matCenterX - w / 2,
        y: matCenterY - h / 2,
        width: w,
        height: h,
        rotation: 0,
        mirrorX: false,
        mirrorY: false,
        shapes: parsed.shapes,
        fillStyle: toolMode === 'pen' ? 'hatch' : 'outline',
        hatchAngle: 45,
        hatchSpacing: 1.2,
        hatchCross: false,
      };
      onAddItems([item]);
      setLoadedImg(null);
      const count = payload.pathCount ?? parsed.shapes.length;
      onNotify(`Vectorized ${loadedImg.name} (${count} ${count === 1 ? 'path' : 'paths'}).`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Could not trace image.');
    } finally {
      setTracingBusy(false);
    }
  };

  return (
    <aside
      aria-label="Artwork and layers"
      className="w-[236px] shrink-0 bg-white border-r border-slate-200 flex flex-col min-h-0"
    >
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* 1. Primary Action: Unified SVG / Image Import */}
        <section className="space-y-2.5">
          <input
            ref={fileInputRef}
            type="file"
            accept=".svg,image/svg+xml,image/png,image/jpeg,image/webp"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) handleImportFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-md border border-dashed border-slate-300 bg-slate-50/50 hover:border-emerald-600 hover:bg-emerald-50/30 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            Import SVG or Image
          </button>

          {/* Inline Raster Trace Drawer (only appears when PNG/JPG is queued) */}
          {loadedImg && (
            <div className="p-2.5 rounded-md border border-slate-200 bg-slate-50/60 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-slate-800 truncate">
                  {loadedImg.name}
                </span>
                <button
                  type="button"
                  onClick={() => setLoadedImg(null)}
                  aria-label="Cancel image trace"
                  className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <select
                id="vtrace-preset"
                aria-label="Trace style"
                value={traceStyle}
                onChange={(e) =>
                  setTraceStyle(
                    e.target.value as 'logo_bw' | 'adaptive_scan' | 'color_sticker' | 'hatch'
                  )
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
              >
                <option value="logo_bw">Logo Cutout (B/W)</option>
                <option value="adaptive_scan">Scan / Uneven Light</option>
                <option value="color_sticker">Color Vector</option>
                <option value="hatch">Pen Hatch Lines</option>
              </select>

              <button
                type="button"
                onClick={() => setShowTraceTune((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
              >
                {showTraceTune ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                Tune trace options
              </button>

              {showTraceTune && (
                <div className="space-y-2 pt-0.5">
                  {traceStyle !== 'hatch' && (
                    <select
                      aria-label="Curve style"
                      value={traceCurveMode}
                      onChange={(e) =>
                        setTraceCurveMode(e.target.value as 'spline' | 'polygon')
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="spline">Smooth Curves</option>
                      <option value="polygon">Sharp Polygons</option>
                    </select>
                  )}
                  {traceStyle === 'color_sticker' ? (
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 mb-0.5">
                        <label htmlFor="vtrace-colors">Max Colors</label>
                        <span className="font-mono tabular-nums">{traceMaxColors}</span>
                      </div>
                      <input
                        id="vtrace-colors"
                        type="range"
                        min={2}
                        max={12}
                        value={traceMaxColors}
                        onChange={(e) => setTraceMaxColors(parseInt(e.target.value, 10))}
                        className="w-full accent-emerald-600"
                      />
                    </div>
                  ) : (
                    <div>
                      <div className="flex justify-between text-[11px] text-slate-600 mb-0.5">
                        <label htmlFor="vtrace-thresh">Threshold</label>
                        <span className="font-mono tabular-nums">{imgThreshold}</span>
                      </div>
                      <input
                        id="vtrace-thresh"
                        type="range"
                        min={20}
                        max={235}
                        value={imgThreshold}
                        onChange={(e) => setImgThreshold(parseInt(e.target.value, 10))}
                        className="w-full accent-emerald-600"
                      />
                    </div>
                  )}
                  {traceStyle !== 'hatch' && (
                    <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={stripBg}
                        onChange={(e) => setStripBg(e.target.checked)}
                        className="accent-emerald-600"
                      />
                      Strip white background
                    </label>
                  )}
                </div>
              )}

              <button
                type="button"
                disabled={tracingBusy}
                onClick={handleTraceImage}
                className="w-full py-1.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {tracingBusy ? 'Vectorizing...' : 'Vectorize to Bed'}
              </button>
            </div>
          )}
        </section>

        {/* 2. Quick Add Text */}
        <section className="space-y-1.5 pt-3.5 border-t border-slate-100">
          <label htmlFor="studio-text-input" className="block text-xs font-semibold text-slate-900">
            Add Text
          </label>
          <textarea
            id="studio-text-input"
            rows={3}
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleAddText();
              }
            }}
            placeholder="Type or paste multi-line text..."
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-1 focus:ring-emerald-600 resize-y leading-relaxed"
          />
          <button
            type="button"
            onClick={handleAddText}
            aria-label="Add text to bed"
            className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 px-3 rounded-md bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Add Text to Bed
          </button>
        </section>

        {/* 3. Freehand Sketch */}
        <section className="pt-3.5 border-t border-slate-100">
          <button
            type="button"
            onClick={onToggleFreehand}
            aria-pressed={freehandActive}
            className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-md border text-xs font-semibold transition-colors cursor-pointer ${
              freehandActive
                ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                : 'border-slate-300 bg-white hover:border-slate-400 hover:bg-slate-50 text-slate-800'
            }`}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            {freehandActive ? 'Stop Freehand Sketch' : 'Freehand Sketch'}
          </button>
        </section>

        {/* 4. Inline Layers List */}
        <section className="space-y-2 pt-3.5 border-t border-slate-100" data-testid="layers-panel">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold text-slate-900">
              Layers{' '}
              <span className="font-mono tabular-nums text-slate-400 font-normal">
                ({items.length})
              </span>
            </h2>
            {items.length > 0 && (
              <button
                type="button"
                onClick={onClearMat}
                className="text-[11px] text-slate-500 hover:text-red-600 transition-colors cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>

          {items.length === 0 ? (
            <div className="py-5 px-3 text-center rounded-md border border-dashed border-slate-200">
              <p className="text-xs text-slate-500">Import an SVG, add text, or sketch above.</p>
            </div>
          ) : (
            <ul className="space-y-0.5">
              {items
                .slice()
                .reverse()
                .map((item) => {
                  const selected = item.id === selectedId;
                  return (
                    <li
                      key={item.id}
                      className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-md transition-colors ${
                        selected
                          ? 'bg-emerald-50 text-slate-900'
                          : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onSelect(item.id)}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="text-xs font-medium text-slate-900 truncate">
                          {item.name}
                        </div>
                        <div className="text-[10.5px] text-slate-500 font-mono tabular-nums whitespace-nowrap truncate">
                          {item.width.toFixed(0)}×{item.height.toFixed(0)} mm
                        </div>
                      </button>
                      <div
                        className={`items-center gap-0.5 shrink-0 ${
                          selected || !item.visible || item.locked
                            ? 'flex'
                            : 'hidden group-hover:flex group-focus-within:flex'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onToggleVisibility(item.id)}
                          aria-label={`${item.visible ? 'Hide' : 'Show'} ${item.name}`}
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          {item.visible ? (
                            <Eye className="w-3.5 h-3.5" />
                          ) : (
                            <EyeOff className="w-3.5 h-3.5 text-slate-300" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onToggleLock(item.id)}
                          aria-label={`${item.locked ? 'Unlock' : 'Lock'} ${item.name}`}
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          {item.locked ? (
                            <Lock className="w-3.5 h-3.5 text-amber-600" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDuplicate(item.id)}
                          aria-label={`Duplicate ${item.name}`}
                          className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onDelete(item.id)}
                          aria-label={`Delete ${item.name}`}
                          className="p-0.5 rounded text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </li>
                  );
                })}
            </ul>
          )}
        </section>

        {/* 5. Collapsible Starter Examples */}
        <section className="pt-3.5 border-t border-slate-100 space-y-2">
          <button
            type="button"
            onClick={() => setShowTemplates((v) => !v)}
            className="w-full flex items-center justify-between text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
          >
            <span>Templates</span>
            {showTemplates ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </button>
          {showTemplates && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => onLoadTemplate('sticker')}
                className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 hover:border-emerald-600 bg-white text-xs cursor-pointer"
              >
                <div className="font-medium text-slate-900">Badge Label</div>
                <div className="text-[11px] text-slate-500">124×60 mm starter</div>
              </button>
              <button
                type="button"
                onClick={() => onLoadTemplate('calibration')}
                className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 hover:border-emerald-600 bg-white text-xs cursor-pointer"
              >
                <div className="font-medium text-slate-900">20mm Test Pattern</div>
                <div className="text-[11px] text-slate-500">Z-height &amp; offset check</div>
              </button>
              <button
                type="button"
                onClick={() => onLoadTemplate('card')}
                className="w-full text-left px-2.5 py-1.5 rounded-md border border-slate-200 hover:border-emerald-600 bg-white text-xs cursor-pointer"
              >
                <div className="font-medium text-slate-900">A6 Greeting Card</div>
                <div className="text-[11px] text-slate-500">148×105 mm layout</div>
              </button>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
