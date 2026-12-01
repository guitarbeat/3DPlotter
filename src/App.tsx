import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  CanvasItem,
  GCodeFilePart,
  MachineSettings,
  ToolMode,
  WorkspaceTab,
} from './types/studio';
import { createDefaultMachineSettings } from './engine/presets';
import {
  createCalibrationTestProject,
  createGreetingCardProject,
  createStarterStickerProject,
  createStickerBorderItem,
  nextItemId,
} from './engine/fonts';
import {
  buildSimTimelineFromCompiled,
  compileActiveJobPaths,
  generateGCodeBundle,
} from './engine/gcode';
import { parseSvgDocument } from './engine/svgParser';
import { booleanCombineItems } from './engine/booleanOps';
import {
  buildMatItemsSvg,
  triggerTextDownload,
} from './engine/shared/downloads';
import {
  autoNestAllMatItems,
  createContourCutBorderItem,
  tileCanvasItemOnMat,
} from './engine/shared/vectorOps';
import type { ArrangementMode, RotationStep } from './engine/sticker/types';
import { TopBar } from './components/TopBar';
import { LeftToolPanel } from './components/LeftToolPanel';
import { MatCanvas } from './components/MatCanvas';
import { RightInspector } from './components/RightInspector';
import { GCodeView } from './components/GCodeView';
import { ExportModal } from './components/ExportModal';

const SETTINGS_STORAGE_KEY = 'x2d-craft-studio.settings.v1';

function loadSavedSettings(): MachineSettings {
  const fallback = createDefaultMachineSettings();
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      ...fallback,
      ...parsed,
      toolMode: parsed.toolMode === 'pen' ? 'pen' : 'blade',
      mat: { ...fallback.mat, ...(parsed.mat || {}) },
      drawTool: { ...fallback.drawTool, ...(parsed.drawTool || {}) },
      cutTool: { ...fallback.cutTool, ...(parsed.cutTool || {}) },
      scoreTool: { ...fallback.scoreTool, ...(parsed.scoreTool || {}) },
      knife: { ...fallback.knife, ...(parsed.knife || {}) },
    };
  } catch {
    return fallback;
  }
}

export default function App() {
  const [settings, setSettings] = useState<MachineSettings>(() => loadSavedSettings());
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('canvas');
  const [projectName, setProjectName] = useState('x2d_design');
  const [items, setItems] = useState<CanvasItem[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [freehandActive, setFreehandActive] = useState(false);
  const [simActive, setSimActive] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  useEffect(() => {
    if (selectedId) setSetupOpen(false);
  }, [selectedId]);

  const [past, setPast] = useState<CanvasItem[][]>([]);
  const [future, setFuture] = useState<CanvasItem[][]>([]);

  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
  }, []);

  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 3200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  useEffect(() => {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
  }, [settings]);

  const commitItems = useCallback((next: CanvasItem[] | ((prev: CanvasItem[]) => CanvasItem[])) => {
    setItems((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      setPast((p) => [...p.slice(-24), prev]);
      setFuture([]);
      return resolved;
    });
  }, []);

  const handleUndo = useCallback(() => {
    setPast((p) => {
      if (p.length === 0) return p;
      const previous = p[p.length - 1];
      setFuture((f) => [items, ...f.slice(0, 24)]);
      setItems(previous);
      setSelectedId(null);
      return p.slice(0, -1);
    });
  }, [items]);

  const handleRedo = useCallback(() => {
    setFuture((f) => {
      if (f.length === 0) return f;
      const nextState = f[0];
      setPast((p) => [...p.slice(-24), items]);
      setItems(nextState);
      setSelectedId(null);
      return f.slice(1);
    });
  }, [items]);

  const matCenterX = settings.mat.sheetX + settings.mat.sheetW / 2;
  const matCenterY = settings.mat.bedY - (settings.mat.sheetY + settings.mat.sheetH / 2);

  // Single active toolpath compilation (Blade OR Pen)
  const compiledJob = useMemo(
    () => compileActiveJobPaths(items, settings),
    [items, settings]
  );

  // Compute G-code bundle on demand (G-Code view or Export modal) to keep dense plots 60fps on Canvas
  const gcodeBundle = useMemo(() => {
    if (activeTab !== 'gcode' && !exportOpen) {
      return {
        parts: [],
        warnings: [],
        totalEstimatedSec: compiledJob.estimatedSec,
        totalWorkLenMm: compiledJob.workLenMm,
        totalTravelLenMm: compiledJob.travelLenMm,
        totalLifts: compiledJob.liftCount,
        hasNozzleReachError: compiledJob.nozzleOutCount > 0,
        reachErrorDetail: null,
      };
    }
    return generateGCodeBundle(items, settings, projectName);
  }, [activeTab, exportOpen, items, settings, projectName, compiledJob]);

  // Compute simulation timeline only when inline preview is active
  const simTimeline = useMemo(
    () => (simActive ? buildSimTimelineFromCompiled(compiledJob, settings) : { moves: [], totalSec: 0 }),
    [simActive, compiledJob, settings]
  );

  const selectedItem = useMemo(
    () => items.find((i) => i.id === selectedId) ?? null,
    [items, selectedId]
  );

  const handleChangeToolMode = useCallback(
    (mode: ToolMode) => {
      setSettings((prev) => (prev.toolMode === mode ? prev : { ...prev, toolMode: mode }));
      notify(mode === 'blade' ? 'Switched to Blade (drag-knife cut) mode.' : 'Switched to Pen (ink plotter) mode.');
    },
    [notify]
  );

  const handleAddItems = useCallback(
    (newItems: CanvasItem[], replace = false) => {
      let placed = newItems;
      if (!replace && newItems.length === 1 && items.length > 0 && newItems[0].kind !== 'freehand') {
        const candidate = newItems[0];
        const candCx = candidate.x + candidate.width / 2;
        const candCy = candidate.y + candidate.height / 2;
        const overlapsExisting = items.some((it) => {
          const icx = it.x + it.width / 2;
          const icy = it.y + it.height / 2;
          return Math.hypot(icx - candCx, icy - candCy) < 16;
        });
        if (overlapsExisting) {
          const matTopY = settings.mat.bedY - (settings.mat.sheetY + settings.mat.sheetH) + settings.mat.margin + 6;
          const matBotY = settings.mat.bedY - settings.mat.sheetY - settings.mat.margin - candidate.height - 6;
          const targetY = Math.min(matBotY, Math.max(matTopY, candidate.y + 46));
          placed = [{ ...candidate, y: targetY }];
        }
      }
      commitItems((prev) => (replace ? placed : [...prev, ...placed]));
      if (placed.length > 0) setSelectedId(placed[placed.length - 1].id);
      setFreehandActive(false);
    },
    [commitItems, items, settings.mat]
  );

  const handleUpdateItem = useCallback(
    (id: string, patch: Partial<CanvasItem>, recordHistory = true) => {
      const apply = (prev: CanvasItem[]) =>
        prev.map((it) => {
          if (it.id !== id) return it;
          if (it.locked && patch.locked === undefined && patch.visible === undefined) {
            return it;
          }
          return { ...it, ...patch };
        });
      if (recordHistory) commitItems(apply);
      else setItems(apply);
    },
    [commitItems]
  );

  const handleDuplicate = useCallback(
    (id: string) => {
      const src = items.find((i) => i.id === id);
      if (!src) return;
      const copy: CanvasItem = {
        ...src,
        id: nextItemId(src.kind),
        name: `${src.name} Copy`,
        x: src.x + 8,
        y: src.y + 8,
        shapes: src.shapes.map((s) => ({
          ...s,
          contours: s.contours.map((c) => ({ ...c, pts: c.pts.map((p) => ({ ...p })) })),
        })),
      };
      commitItems((prev) => [...prev, copy]);
      setSelectedId(copy.id);
      notify(`Duplicated "${src.name}".`);
    },
    [items, commitItems, notify]
  );

  const handleDelete = useCallback(
    (id: string) => {
      commitItems((prev) => prev.filter((it) => it.id !== id));
      setSelectedId((cur) => (cur === id ? null : cur));
    },
    [commitItems]
  );

  const handleAddCutBorder = useCallback(
    (
      sourceId: string,
      offsetMm: number,
      style: 'contour' | 'hull' = 'contour',
      opts?: { mergeNearby: boolean; fillHoles: boolean }
    ) => {
      const src = items.find((i) => i.id === sourceId);
      if (!src) return;
      const border =
        style === 'contour'
          ? createContourCutBorderItem(src, offsetMm, {
              mergeNearby: opts?.mergeNearby ?? true,
              fillHoles: opts?.fillHoles ?? true,
            })
          : createStickerBorderItem(src, offsetMm);
      if (!border) {
        notify('Could not generate cut border for this layer.');
        return;
      }
      commitItems((prev) => [border, ...prev]);
      setSelectedId(border.id);
      notify(
        `Added +${offsetMm.toFixed(1)} mm ${style === 'contour' ? 'contour' : 'convex'} border around "${src.name}".`
      );
    },
    [items, commitItems, notify]
  );

  const handleTileItemOnMat = useCallback(
    (
      sourceId: string,
      opts: {
        copies: number | null;
        gapMm: number;
        rotationStep: RotationStep;
        arrangement?: ArrangementMode;
      }
    ) => {
      const src = items.find((i) => i.id === sourceId);
      if (!src || src.locked) return;
      const res = tileCanvasItemOnMat(src, settings.mat, opts);
      if (res.items.length === 0) {
        notify('Layer is too large to fit inside the cutting mat margins.');
        return;
      }
      commitItems((prev) => {
        const idx = prev.findIndex((i) => i.id === sourceId);
        if (idx === -1) return [...prev, ...res.items];
        const next = [...prev];
        next.splice(idx, 1, ...res.items);
        return next;
      });
      setSelectedId(res.items[0].id);
      const extra =
        res.gridCapacity > 0 && res.items.length > res.gridCapacity
          ? ` (plain grid fits ${res.gridCapacity})`
          : '';
      notify(
        `Nested ${res.items.length} ${res.items.length === 1 ? 'copy' : 'copies'} on mat${extra}.`
      );
    },
    [items, settings.mat, commitItems, notify]
  );

  const handleAutoNestAll = useCallback(() => {
    const res = autoNestAllMatItems(items, settings.mat, 2.0, 90);
    if (res.movedCount === 0) {
      notify('No unlocked visible layers could be nested inside the mat.');
      return;
    }
    commitItems(res.items);
    const rotNote = res.rotatedCount > 0 ? ` (${res.rotatedCount} rotated)` : '';
    notify(`Auto-nested ${res.movedCount} layers onto cutting mat${rotNote}.`);
  }, [items, settings.mat, commitItems, notify]);

  const handleExportMatSvg = useCallback(() => {
    const svg = buildMatItemsSvg(items, settings.mat, true);
    const base = (projectName || 'x2d_design').replace(/[^a-z0-9_-]/gi, '_') || 'x2d_design';
    triggerTextDownload(svg, `${base}_mat.svg`, 'image/svg+xml;charset=utf-8');
    notify(`Exported ${base}_mat.svg (1:1 mm scale).`);
  }, [items, settings.mat, projectName, notify]);

  const handleBooleanCombine = useCallback(
    (primaryId: string, secondaryId: string, op: 'union' | 'difference') => {
      const primary = items.find((i) => i.id === primaryId);
      const secondary = items.find((i) => i.id === secondaryId);
      if (!primary || !secondary || primary.locked || secondary.locked) return;
      const combined = booleanCombineItems(primary, secondary, op);
      if (!combined) {
        notify(
          op === 'union'
            ? 'Could not weld those two layers — ensure both have closed shapes.'
            : 'Subtract resulted in an empty shape.'
        );
        return;
      }
      commitItems((prev) => {
        const filtered = prev.filter((it) => it.id !== primaryId && it.id !== secondaryId);
        return [...filtered, combined];
      });
      setSelectedId(combined.id);
      notify(
        op === 'union'
          ? `Welded "${primary.name}" + "${secondary.name}".`
          : `Subtracted "${secondary.name}" from "${primary.name}".`
      );
    },
    [items, commitItems, notify]
  );

  const handleCenterItem = useCallback(
    (id: string) => {
      const it = items.find((i) => i.id === id);
      if (!it || it.locked) return;
      handleUpdateItem(id, { x: matCenterX - it.width / 2, y: matCenterY - it.height / 2 });
    },
    [items, matCenterX, matCenterY, handleUpdateItem]
  );

  const handleFitItem = useCallback(
    (id: string) => {
      const it = items.find((i) => i.id === id);
      if (!it || it.locked) return;
      const availW = Math.max(10, settings.mat.sheetW - settings.mat.margin * 2);
      const availH = Math.max(10, settings.mat.sheetH - settings.mat.margin * 2);
      const scale = Math.min(availW / Math.max(1, it.width), availH / Math.max(1, it.height));
      const nw = it.width * scale;
      const nh = it.height * scale;
      handleUpdateItem(id, {
        width: nw,
        height: nh,
        x: matCenterX - nw / 2,
        y: matCenterY - nh / 2,
      });
    },
    [items, settings.mat, matCenterX, matCenterY, handleUpdateItem]
  );

  const handleLoadTemplate = useCallback(
    (templateId: 'sticker' | 'calibration' | 'card') => {
      let nextItems: CanvasItem[] = [];
      if (templateId === 'sticker') {
        nextItems = createStarterStickerProject(matCenterX, matCenterY);
        setProjectName('x2d_badge');
      } else if (templateId === 'calibration') {
        nextItems = createCalibrationTestProject(matCenterX, matCenterY);
        setProjectName('x2d_test_20mm');
      } else {
        nextItems = createGreetingCardProject(matCenterX, matCenterY);
        setProjectName('x2d_card');
      }
      commitItems(nextItems);
      setSelectedId(nextItems[0]?.id ?? null);
      setSimActive(false);
      setActiveTab('canvas');
      notify(
        `Loaded ${
          templateId === 'calibration'
            ? '20mm Calibration Test'
            : templateId === 'card'
              ? 'A6 Greeting Card'
              : 'Badge Label'
        }.`
      );
    },
    [matCenterX, matCenterY, commitItems, notify]
  );

  const downloadPart = useCallback((part: GCodeFilePart) => {
    triggerTextDownload(part.gcode, part.filename, 'text/plain;charset=utf-8');
  }, []);

  const downloadAllParts = useCallback(() => {
    if (gcodeBundle.parts.length === 0) return;
    gcodeBundle.parts.forEach((part, idx) => {
      setTimeout(() => downloadPart(part), idx * 350);
    });
    notify(
      `Exported ${gcodeBundle.parts.length} G-code file${gcodeBundle.parts.length === 1 ? '' : 's'}.`
    );
  }, [gcodeBundle.parts, downloadPart, notify]);

  // Global keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId) {
        const it = items.find((i) => i.id === selectedId);
        if (it?.locked) {
          notify(`"${it.name}" is locked — unlock it first to delete.`);
          return;
        }
        e.preventDefault();
        handleDelete(selectedId);
        return;
      }
      if (selectedId && ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const it = items.find((i) => i.id === selectedId);
        if (!it || it.locked) return;
        e.preventDefault();
        const step = e.shiftKey ? 5 : 1;
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        handleUpdateItem(selectedId, { x: it.x + dx, y: it.y + dy });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId, items, handleDelete, handleUndo, handleRedo, handleUpdateItem, notify]);

  // Window drag-and-drop for SVG files
  useEffect(() => {
    const onDragOver = (e: DragEvent) => e.preventDefault();
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      const file = e.dataTransfer?.files?.[0];
      if (!file || (!/\.svg$/i.test(file.name) && file.type !== 'image/svg+xml')) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = parseSvgDocument(String(reader.result));
          const maxFit = Math.min(settings.mat.sheetW * 0.7, settings.mat.sheetH * 0.7, 130);
          const scale = Math.min(maxFit / parsed.unitW, maxFit / parsed.unitH);
          const w = Math.max(5, parsed.unitW * scale);
          const h = Math.max(5, parsed.unitH * scale);
          const item: CanvasItem = {
            id: nextItemId('svg'),
            name: file.name.replace(/\.svg$/i, '').slice(0, 24) || 'SVG Design',
            kind: 'svg',
            operation: settings.toolMode === 'blade' ? 'cut' : 'draw',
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
          handleAddItems([item]);
          setActiveTab('canvas');
          notify(`Imported ${file.name}.`);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'Invalid SVG file.');
        }
      };
      reader.readAsText(file);
    };
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('drop', onDrop);
    return () => {
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('drop', onDrop);
    };
  }, [settings.mat, settings.toolMode, matCenterX, matCenterY, handleAddItems, notify]);

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-[#F5F6F8] text-slate-900">
      <TopBar
        activeTab={activeTab}
        toolMode={settings.toolMode}
        onSelectTab={(t) => {
          setFreehandActive(false);
          setActiveTab(t);
        }}
        onChangeToolMode={handleChangeToolMode}
        onOpenExport={() => setExportOpen(true)}
        hasItems={items.some((i) => i.visible)}
      />

      {activeTab === 'canvas' ? (
        <main className="flex-1 min-h-0 flex overflow-hidden">
          <LeftToolPanel
            items={items}
            selectedId={selectedId}
            toolMode={settings.toolMode}
            freehandActive={freehandActive}
            matCenterX={matCenterX}
            matCenterY={matCenterY}
            matWidth={settings.mat.sheetW}
            matHeight={settings.mat.sheetH}
            onSelect={setSelectedId}
            onAddItems={handleAddItems}
            onToggleVisibility={(id) => {
              const it = items.find((i) => i.id === id);
              if (it) handleUpdateItem(id, { visible: !it.visible });
            }}
            onToggleLock={(id) => {
              const it = items.find((i) => i.id === id);
              if (it) handleUpdateItem(id, { locked: !it.locked });
            }}
            onDuplicate={handleDuplicate}
            onDelete={handleDelete}
            onClearMat={() => {
              commitItems([]);
              setSelectedId(null);
              notify('Cleared bed.');
            }}
            onToggleFreehand={() => {
              setSelectedId(null);
              setFreehandActive((v) => !v);
            }}
            onLoadTemplate={handleLoadTemplate}
            onNotify={notify}
          />

          <MatCanvas
            items={items}
            selectedId={selectedId}
            settings={settings}
            compiled={compiledJob}
            simActive={simActive}
            simTimeline={simTimeline}
            freehandActive={freehandActive}
            canUndo={past.length > 0}
            canRedo={future.length > 0}
            setupOpen={setupOpen}
            onSelect={setSelectedId}
            onSetSimActive={setSimActive}
            onUpdateItem={handleUpdateItem}
            onAddFreehandItem={(item) => {
              handleAddItems([item]);
              notify('Added sketch to bed.');
            }}
            onUndo={handleUndo}
            onRedo={handleRedo}
            onToggleSetup={() => {
              setSelectedId(null);
              setSetupOpen((v) => !v);
            }}
            onAutoNestAll={handleAutoNestAll}
            onExportSvg={handleExportMatSvg}
          />

          {(selectedItem !== null || setupOpen) && (
            <RightInspector
              selectedItem={selectedItem}
              items={items}
              settings={settings}
              onDeselect={() => setSelectedId(null)}
              onCloseSetup={() => setSetupOpen(false)}
              onUpdateItem={handleUpdateItem}
              onAddCutBorder={handleAddCutBorder}
              onTileItemOnMat={handleTileItemOnMat}
              onBooleanCombine={handleBooleanCombine}
              onCenterItem={handleCenterItem}
              onFitItem={handleFitItem}
              onUpdateSettings={setSettings}
              onLoadCalibrationTest={() => handleLoadTemplate('calibration')}
              onNotify={notify}
            />
          )}
        </main>
      ) : (
        <GCodeView
          bundle={gcodeBundle}
          onDownloadPart={downloadPart}
          onDownloadAll={downloadAllParts}
          onNotify={notify}
        />
      )}

      <ExportModal
        open={exportOpen}
        projectName={projectName}
        bundle={gcodeBundle}
        settings={settings}
        onChangeProjectName={setProjectName}
        onToggleTwoFileSplit={(val) =>
          setSettings((prev) => ({ ...prev, twoFileSplit: val }))
        }
        onClose={() => setExportOpen(false)}
        onDownloadAll={downloadAllParts}
        onViewGCode={() => setActiveTab('gcode')}
      />

      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-md bg-slate-900 text-white text-xs font-medium shadow-lg"
        >
          {toastMsg}
        </div>
      )}
    </div>
  );
}
