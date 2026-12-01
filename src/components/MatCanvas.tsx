import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FileCode2,
  LayoutGrid,
  Magnet,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Square,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  CanvasItem,
  CompiledOperationPaths,
  MachineSettings,
  Pt,
  SimTimeline,
} from '../types/studio';
import {
  clamp,
  dist,
  hitTestItem,
  itemCenter,
  makeItemTransformer,
  simplifyPath,
  transformItemLocalToWorld,
} from '../engine/geometry';
import {
  formatDuration,
  getActiveTool,
  getReachableCanvasRect,
  machineTipToCanvasPt,
} from '../engine/gcode';
import { nextItemId } from '../engine/fonts';
import { computeSmartSnap, type SnapGuide } from '../engine/snapping';

interface MatCanvasProps {
  items: CanvasItem[];
  selectedId: string | null;
  settings: MachineSettings;
  compiled: CompiledOperationPaths;
  simActive: boolean;
  simTimeline: SimTimeline;
  freehandActive: boolean;
  canUndo: boolean;
  canRedo: boolean;
  setupOpen: boolean;
  onSelect: (id: string | null) => void;
  onSetSimActive: (active: boolean) => void;
  onUpdateItem: (id: string, patch: Partial<CanvasItem>, recordHistory?: boolean) => void;
  onAddFreehandItem: (item: CanvasItem) => void;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSetup: () => void;
  onAutoNestAll?: () => void;
  onExportSvg?: () => void;
}

export function MatCanvas({
  items,
  selectedId,
  settings,
  compiled,
  simActive,
  simTimeline,
  freehandActive,
  canUndo,
  canRedo,
  setupOpen,
  onSelect,
  onSetSimActive,
  onUpdateItem,
  onAddFreehandItem,
  onUndo,
  onRedo,
  onToggleSetup,
  onAutoNestAll,
  onExportSvg,
}: MatCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [zoom, setZoom] = useState(1);
  const [showTravels, setShowTravels] = useState(false);
  const [showKnifeComp, setShowKnifeComp] = useState(false);
  const [showViewMenu, setShowViewMenu] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [cursorMm, setCursorMm] = useState<Pt | null>(null);

  // Merged inline simulation playback state
  const [simPlaying, setSimPlaying] = useState(false);
  const [simTime, setSimTime] = useState(0);
  const [simSpeed, setSimSpeed] = useState(40);
  const simTimeRef = useRef(0);
  const simLastRef = useRef<number | null>(null);

  const isBlade = settings.toolMode === 'blade';
  const activeColor = isBlade ? '#DC2626' : '#0F172A';
  const activeTool = getActiveTool(settings);

  // Dragging refs
  const layoutRef = useRef({ scale: 1, ox: 0, oy: 0 });
  const activeGuidesRef = useRef<SnapGuide[]>([]);
  const dragRef = useRef<{
    kind: 'move' | 'resize' | 'rotate' | 'freehand';
    startMm: Pt;
    snapshot?: CanvasItem;
    freehandPts?: Pt[];
  } | null>(null);
  const freehandPreviewRef = useRef<Pt[]>([]);

  // Reset simulation progress when timeline changes
  useEffect(() => {
    setSimPlaying(false);
    setSimTime(0);
    simTimeRef.current = 0;
    simLastRef.current = null;
  }, [simTimeline]);

  // Compute current simulation frame info
  const simState = useMemo(() => {
    const moves = simTimeline.moves;
    if (moves.length === 0) {
      return {
        idx: 0,
        frac: 0,
        tip: { x: settings.mat.sheetX, y: settings.mat.sheetY },
        down: false,
        z: activeTool.zUp,
      };
    }
    const t = clamp(simTime, 0, simTimeline.totalSec);
    if (t >= simTimeline.totalSec) {
      const last = moves[moves.length - 1];
      return { idx: moves.length - 1, frac: 1, tip: last.to, down: false, z: last.z };
    }
    let lo = 0;
    let hi = moves.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (moves[mid].cumEndSec >= t) hi = mid;
      else lo = mid + 1;
    }
    const m = moves[lo];
    const frac = m.durSec > 0 ? clamp((t - m.cumStartSec) / m.durSec, 0, 1) : 1;
    const tip = {
      x: m.from.x + (m.to.x - m.from.x) * frac,
      y: m.from.y + (m.to.y - m.from.y) * frac,
    };
    return {
      idx: lo,
      frac,
      tip,
      down: m.type === 'work',
      z: m.z,
    };
  }, [simTimeline, simTime, settings.mat.sheetX, settings.mat.sheetY, activeTool.zUp]);

  // Simulation playback loop
  useEffect(() => {
    if (!simPlaying || !simActive) return;
    let rafId = 0;
    simLastRef.current = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - (simLastRef.current ?? now)) / 1000);
      simLastRef.current = now;
      const nextT = simTimeRef.current + dt * simSpeed;
      if (nextT >= simTimeline.totalSec) {
        simTimeRef.current = simTimeline.totalSec;
        setSimTime(simTimeline.totalSec);
        setSimPlaying(false);
        return;
      }
      simTimeRef.current = nextT;
      setSimTime(nextT);
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [simPlaying, simSpeed, simTimeline.totalSec, simActive]);

  const toggleSimulate = () => {
    if (simActive) {
      setSimPlaying(false);
      onSetSimActive(false);
      simTimeRef.current = 0;
      setSimTime(0);
    } else {
      if (compiled.paths.length === 0) return;
      onSelect(null);
      onSetSimActive(true);
      simTimeRef.current = 0;
      setSimTime(0);
      setSimPlaying(true);
    }
  };

  // Render canvas
  const drawCanvas = () => {
    const cv = canvasRef.current;
    const par = containerRef.current;
    if (!cv || !par) return;
    const W = par.clientWidth;
    const H = par.clientHeight;
    if (W < 20 || H < 20) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(W * dpr);
    const targetH = Math.round(H * dpr);
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW;
      cv.height = targetH;
    }
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    const { mat } = settings;
    const pad = 42;
    const fitScale = Math.min((W - pad * 2) / mat.bedX, (H - pad * 2) / mat.bedY);
    const s = Math.max(0.4, fitScale * zoom);
    const ox = (W - mat.bedX * s) / 2;
    const oy = (H - mat.bedY * s) / 2;
    layoutRef.current = { scale: s, ox, oy };

    const cx = (mmX: number) => ox + mmX * s;
    const cy = (mmY: number) => oy + mmY * s;

    // 1. Build Plate (flat architectural drafting surface, zero heavy shadow)
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx(0), cy(0), mat.bedX * s, mat.bedY * s);

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.04)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 50; x < mat.bedX; x += 50) {
      ctx.moveTo(cx(x) + 0.5, cy(0));
      ctx.lineTo(cx(x) + 0.5, cy(mat.bedY));
    }
    for (let my = 50; my < mat.bedY; my += 50) {
      ctx.moveTo(cx(0), cy(mat.bedY - my) + 0.5);
      ctx.lineTo(cx(mat.bedX), cy(mat.bedY - my) + 0.5);
    }
    ctx.stroke();

    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx(0), cy(0), mat.bedX * s, mat.bedY * s);

    // 2. Material Sheet / Cutting Mat (pure blank surface with whisper-subtle neutral grid)
    const matCanvasX = mat.sheetX;
    const matCanvasY = mat.bedY - (mat.sheetY + mat.sheetH);
    const matInsideBed =
      mat.sheetX >= 0 &&
      mat.sheetY >= 0 &&
      mat.sheetX + mat.sheetW <= mat.bedX + 0.05 &&
      mat.sheetY + mat.sheetH <= mat.bedY + 0.05;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(cx(matCanvasX), cy(matCanvasY), mat.sheetW * s, mat.sheetH * s);

    ctx.save();
    ctx.beginPath();
    ctx.rect(cx(matCanvasX), cy(matCanvasY), mat.sheetW * s, mat.sheetH * s);
    ctx.clip();
    for (let gx = 10; gx < mat.sheetW; gx += 10) {
      ctx.strokeStyle = gx % 50 === 0 ? 'rgba(15, 23, 42, 0.09)' : 'rgba(15, 23, 42, 0.042)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx(matCanvasX + gx) + 0.5, cy(matCanvasY));
      ctx.lineTo(cx(matCanvasX + gx) + 0.5, cy(matCanvasY + mat.sheetH));
      ctx.stroke();
    }
    for (let gy = 10; gy < mat.sheetH; gy += 10) {
      ctx.strokeStyle = gy % 50 === 0 ? 'rgba(15, 23, 42, 0.09)' : 'rgba(15, 23, 42, 0.042)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx(matCanvasX), cy(matCanvasY + mat.sheetH - gy) + 0.5);
      ctx.lineTo(cx(matCanvasX + mat.sheetW), cy(matCanvasY + mat.sheetH - gy) + 0.5);
      ctx.stroke();
    }
    ctx.restore();

    ctx.strokeStyle = matInsideBed ? '#CBD5E1' : '#DC2626';
    ctx.lineWidth = matInsideBed ? 1 : 1.75;
    ctx.strokeRect(cx(matCanvasX), cy(matCanvasY), mat.sheetW * s, mat.sheetH * s);

    if (mat.margin > 0 && mat.sheetW > 2 * mat.margin && mat.sheetH > 2 * mat.margin) {
      ctx.save();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(100, 116, 139, 0.32)';
      ctx.lineWidth = 1;
      ctx.strokeRect(
        cx(matCanvasX + mat.margin),
        cy(matCanvasY + mat.margin),
        (mat.sheetW - 2 * mat.margin) * s,
        (mat.sheetH - 2 * mat.margin) * s
      );
      ctx.restore();
    }

    // 3. Active Toolhead Mount Offset Unreachable Shading
    if (activeTool.toolOffsetX !== 0 || activeTool.toolOffsetY !== 0) {
      const r = getReachableCanvasRect(mat.bedX, mat.bedY, activeTool);
      ctx.save();
      ctx.fillStyle = 'rgba(220, 38, 38, 0.06)';
      if (r.x0 > 0) ctx.fillRect(cx(0), cy(0), r.x0 * s, mat.bedY * s);
      if (r.x1 < mat.bedX) ctx.fillRect(cx(r.x1), cy(0), (mat.bedX - r.x1) * s, mat.bedY * s);
      if (r.y0 > 0) ctx.fillRect(cx(0), cy(0), mat.bedX * s, r.y0 * s);
      if (r.y1 < mat.bedY) ctx.fillRect(cx(0), cy(r.y1), mat.bedX * s, (mat.bedY - r.y1) * s);
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(cx(r.x0), cy(r.y0), Math.max(0, r.x1 - r.x0) * s, Math.max(0, r.y1 - r.y0) * s);
      ctx.restore();
    }

    // 4. Rulers & Bed Edge Labels
    ctx.fillStyle = '#94A3B8';
    ctx.font = '500 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    for (let x = 0; x <= mat.bedX; x += 50) {
      ctx.fillText(String(x), cx(x), cy(0) - 6);
    }
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let my = 0; my <= mat.bedY; my += 50) {
      ctx.fillText(String(my), cx(0) - 7, cy(mat.bedY - my));
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#64748B';
    ctx.fillText('0,0 Front-Left', cx(0), cy(mat.bedY) + 7);
    ctx.textAlign = 'right';
    ctx.fillText(`${mat.bedX}×${mat.bedY} mm`, cx(mat.bedX), cy(mat.bedY) + 7);

    // 5. Toolpaths (Inline Simulate vs Canvas Design)
    if (simActive) {
      // Faint ghost of full job
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (const p of compiled.paths) {
        if (p.length < 2) continue;
        const p0 = machineTipToCanvasPt(p[0], mat.bedY);
        ctx.moveTo(cx(p0.x), cy(p0.y));
        for (let i = 1; i < p.length; i++) {
          const pi = machineTipToCanvasPt(p[i], mat.bedY);
          ctx.lineTo(cx(pi.x), cy(pi.y));
        }
      }
      ctx.stroke();
      ctx.restore();

      // Completed simulated moves
      const moves = simTimeline.moves;
      if (moves.length > 0) {
        const limit = Math.min(simState.idx, moves.length - 1);
        for (let i = 0; i <= limit; i++) {
          const m = moves[i];
          if (m.type === 'dwell') continue;
          const f = i === limit ? simState.frac : 1;
          if (f <= 0) continue;
          const toPt =
            f >= 1
              ? m.to
              : { x: m.from.x + (m.to.x - m.from.x) * f, y: m.from.y + (m.to.y - m.from.y) * f };
          const a = machineTipToCanvasPt(m.from, mat.bedY);
          const b = machineTipToCanvasPt(toPt, mat.bedY);

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(cx(a.x), cy(a.y));
          ctx.lineTo(cx(b.x), cy(b.y));
          if (m.type === 'rapid') {
            ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
            ctx.lineWidth = 1;
            ctx.setLineDash([3, 3]);
          } else {
            ctx.strokeStyle = activeColor;
            ctx.lineWidth = isBlade
              ? Math.max(1.1, Math.min(2.4, 0.5 * s))
              : Math.max(0.75, Math.min(2.5, 0.4 * s));
            ctx.lineCap = 'round';
          }
          ctx.stroke();
          ctx.restore();
        }

        // Virtual X2D toolhead marker
        const tipC = machineTipToCanvasPt(simState.tip, mat.bedY);
        const mx = cx(tipC.x);
        const my = cy(tipC.y);
        ctx.save();
        ctx.beginPath();
        ctx.arc(mx, my, simState.down ? 6 : 8, 0, Math.PI * 2);
        if (simState.down) {
          ctx.fillStyle = activeColor;
          ctx.fill();
          ctx.strokeStyle = '#FFFFFF';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
          ctx.fill();
          ctx.strokeStyle = '#0F172A';
          ctx.lineWidth = 2;
          ctx.stroke();
        }
        ctx.restore();
      }
    } else {
      // Optional rapid travel lines
      if (showTravels) {
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.32)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        let prevEnd: Pt = { x: mat.sheetX, y: mat.sheetY };
        ctx.beginPath();
        for (const p of compiled.paths) {
          if (p.length < 2) continue;
          const a = machineTipToCanvasPt(prevEnd, mat.bedY);
          const b = machineTipToCanvasPt(p[0], mat.bedY);
          ctx.moveTo(cx(a.x), cy(a.y));
          ctx.lineTo(cx(b.x), cy(b.y));
          prevEnd = p[p.length - 1];
        }
        ctx.stroke();
        ctx.restore();
      }

      // Draw compiled active single-tool paths
      const drawPaths = isBlade && !showKnifeComp ? compiled.rawPaths : compiled.paths;
      ctx.save();
      ctx.strokeStyle = activeColor;
      ctx.lineWidth = isBlade
        ? Math.max(1.0, Math.min(2.2, 0.45 * s))
        : Math.max(0.7, Math.min(2.4, 0.36 * s));
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (const p of drawPaths) {
        if (p.length < 2) continue;
        const p0 = machineTipToCanvasPt(p[0], mat.bedY);
        ctx.moveTo(cx(p0.x), cy(p0.y));
        for (let i = 1; i < p.length; i++) {
          const pi = machineTipToCanvasPt(p[i], mat.bedY);
          ctx.lineTo(cx(pi.x), cy(pi.y));
        }
      }
      ctx.stroke();
      ctx.restore();

      // Selected item highlight & handles
      for (const item of items) {
        if (!item.visible || item.id !== selectedId) continue;
        const xf = makeItemTransformer(item);

        ctx.save();
        ctx.strokeStyle = isBlade ? 'rgba(220,38,38,0.28)' : 'rgba(5,150,105,0.35)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        for (const sh of item.shapes) {
          for (const c of sh.contours) {
            if (c.pts.length < 2) continue;
            const p0 = xf(c.pts[0]);
            ctx.moveTo(cx(p0.x), cy(p0.y));
            for (let i = 1; i < c.pts.length; i++) {
              const pi = xf(c.pts[i]);
              ctx.lineTo(cx(pi.x), cy(pi.y));
            }
            if (c.closed) ctx.closePath();
          }
        }
        ctx.stroke();
        ctx.restore();

        const corners = [
          { x: 0, y: 0 },
          { x: item.width, y: 0 },
          { x: item.width, y: item.height },
          { x: 0, y: item.height },
        ].map((c) => transformItemLocalToWorld(item, c));

        ctx.save();
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        corners.forEach((pt, idx) => {
          if (idx === 0) ctx.moveTo(cx(pt.x), cy(pt.y));
          else ctx.lineTo(cx(pt.x), cy(pt.y));
        });
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);

        if (!item.locked) {
          for (const pt of corners) {
            ctx.fillStyle = '#FFFFFF';
            ctx.strokeStyle = '#059669';
            ctx.lineWidth = 1.5;
            ctx.fillRect(cx(pt.x) - 4.5, cy(pt.y) - 4.5, 9, 9);
            ctx.strokeRect(cx(pt.x) - 4.5, cy(pt.y) - 4.5, 9, 9);
          }

          const topMid = transformItemLocalToWorld(item, { x: item.width / 2, y: 0 });
          const rotHandle = transformItemLocalToWorld(item, {
            x: item.width / 2,
            y: -24 / s,
          });
          ctx.strokeStyle = '#059669';
          ctx.lineWidth = 1.25;
          ctx.beginPath();
          ctx.moveTo(cx(topMid.x), cy(topMid.y));
          ctx.lineTo(cx(rotHandle.x), cy(rotHandle.y));
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(cx(rotHandle.x), cy(rotHandle.y), 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#FFFFFF';
          ctx.fill();
          ctx.stroke();
        }
        ctx.restore();
      }

      // Freehand live sketch stroke
      if (freehandPreviewRef.current.length > 1) {
        const pts = freehandPreviewRef.current;
        ctx.save();
        ctx.strokeStyle = '#059669';
        ctx.lineWidth = 1.8;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        pts.forEach((p, i) => {
          if (i === 0) ctx.moveTo(cx(p.x), cy(p.y));
          else ctx.lineTo(cx(p.x), cy(p.y));
        });
        ctx.stroke();
        ctx.restore();
      }

      // Smart guide alignment lines during drag
      if (activeGuidesRef.current.length > 0) {
        ctx.save();
        ctx.font = '600 10px "JetBrains Mono", monospace';
        for (const g of activeGuidesRef.current) {
          const isMat = g.source === 'mat' || g.source === 'margin';
          const color = isMat ? '#059669' : '#0284C7';
          ctx.strokeStyle = color;
          ctx.fillStyle = color;
          ctx.lineWidth = 1.1;
          ctx.setLineDash(g.source === 'margin' ? [4, 3] : []);

          if (g.orientation === 'vertical') {
            const px = Math.round(cx(g.pos)) + 0.5;
            const y0 = cy(g.from);
            const y1 = cy(g.to);
            ctx.beginPath();
            ctx.moveTo(px, y0);
            ctx.lineTo(px, y1);
            ctx.stroke();

            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(px - 3.5, y0);
            ctx.lineTo(px + 3.5, y0);
            ctx.moveTo(px - 3.5, y1);
            ctx.lineTo(px + 3.5, y1);
            ctx.stroke();

            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(255,255,255,0.92)';
            ctx.strokeText(g.label, px + 5, y0 + 4);
            ctx.fillText(g.label, px + 5, y0 + 4);
          } else {
            const py = Math.round(cy(g.pos)) + 0.5;
            const x0 = cx(g.from);
            const x1 = cx(g.to);
            ctx.beginPath();
            ctx.moveTo(x0, py);
            ctx.lineTo(x1, py);
            ctx.stroke();

            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(x0, py - 3.5);
            ctx.lineTo(x0, py + 3.5);
            ctx.moveTo(x1, py - 3.5);
            ctx.lineTo(x1, py + 3.5);
            ctx.stroke();

            ctx.textAlign = 'left';
            ctx.textBaseline = 'bottom';
            ctx.lineWidth = 3;
            ctx.strokeStyle = 'rgba(255,255,255,0.92)';
            ctx.strokeText(g.label, x0 + 5, py - 4);
            ctx.fillText(g.label, x0 + 5, py - 4);
          }
        }
        ctx.restore();
      }
    }

    if (items.length === 0) {
      ctx.save();
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 12.5px "DM Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        'Drop an SVG here, or add artwork from the left',
        cx(mat.bedX / 2),
        cy(mat.bedY / 2)
      );
      ctx.restore();
    }
  };

  useEffect(() => {
    drawCanvas();
  });

  useEffect(() => {
    const par = containerRef.current;
    if (!par) return;
    const ro = new ResizeObserver(() => drawCanvas());
    ro.observe(par);
    return () => ro.disconnect();
  });

  const clientToCanvasMm = (clientX: number, clientY: number): Pt => {
    const cv = canvasRef.current;
    if (!cv) return { x: 0, y: 0 };
    const rect = cv.getBoundingClientRect();
    const { scale, ox, oy } = layoutRef.current;
    return {
      x: (clientX - rect.left - ox) / scale,
      y: (clientY - rect.top - oy) / scale,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (simActive || e.button !== 0) return;
    const mm = clientToCanvasMm(e.clientX, e.clientY);

    if (freehandActive) {
      freehandPreviewRef.current = [mm];
      dragRef.current = { kind: 'freehand', startMm: mm, freehandPts: [mm] };
      e.currentTarget.setPointerCapture(e.pointerId);
      drawCanvas();
      return;
    }

    const { scale } = layoutRef.current;
    const sel = items.find((i) => i.id === selectedId);
    if (sel && !sel.locked) {
      const rotHandle = transformItemLocalToWorld(sel, { x: sel.width / 2, y: -24 / scale });
      if (dist(mm, rotHandle) * scale < 12) {
        dragRef.current = { kind: 'rotate', startMm: mm, snapshot: { ...sel } };
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
      const corners = [
        { x: 0, y: 0 },
        { x: sel.width, y: 0 },
        { x: sel.width, y: sel.height },
        { x: 0, y: sel.height },
      ].map((c) => transformItemLocalToWorld(sel, c));
      for (const c of corners) {
        if (dist(mm, c) * scale < 12) {
          dragRef.current = { kind: 'resize', startMm: mm, snapshot: { ...sel } };
          e.currentTarget.setPointerCapture(e.pointerId);
          return;
        }
      }
    }

    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it.visible) continue;
      if (hitTestItem(it, mm, 3 / scale)) {
        onSelect(it.id);
        if (!it.locked) {
          dragRef.current = { kind: 'move', startMm: mm, snapshot: { ...it } };
          e.currentTarget.setPointerCapture(e.pointerId);
        }
        return;
      }
    }

    onSelect(null);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const mm = clientToCanvasMm(e.clientX, e.clientY);
    setCursorMm({ x: mm.x, y: settings.mat.bedY - mm.y });

    const drag = dragRef.current;
    if (!drag || simActive) return;

    if (drag.kind === 'freehand' && drag.freehandPts) {
      const last = drag.freehandPts[drag.freehandPts.length - 1];
      if (!last || dist(last, mm) > 0.4) {
        drag.freehandPts.push(mm);
        freehandPreviewRef.current = drag.freehandPts;
        drawCanvas();
      }
      return;
    }

    if (!drag.snapshot) return;
    const snap = drag.snapshot;

    if (drag.kind === 'move') {
      const rawX = snap.x + (mm.x - drag.startMm.x);
      const rawY = snap.y + (mm.y - drag.startMm.y);
      if (snapEnabled && !e.altKey) {
        const threshMm = Math.max(1.2, 6 / Math.max(0.2, layoutRef.current.scale));
        const res = computeSmartSnap(snap, rawX, rawY, items, settings.mat, threshMm);
        activeGuidesRef.current = res.guides;
        onUpdateItem(snap.id, { x: res.x, y: res.y }, false);
      } else {
        activeGuidesRef.current = [];
        onUpdateItem(snap.id, { x: rawX, y: rawY }, false);
      }
    } else if (drag.kind === 'resize') {
      activeGuidesRef.current = [];
      const c = itemCenter(snap);
      const startD = Math.max(2, dist(drag.startMm, c));
      const curD = Math.max(2, dist(mm, c));
      const factor = clamp(curD / startD, 0.08, 12);
      const nw = Math.max(3, snap.width * factor);
      const nh = Math.max(3, snap.height * factor);
      onUpdateItem(snap.id, { width: nw, height: nh, x: c.x - nw / 2, y: c.y - nh / 2 }, false);
    } else if (drag.kind === 'rotate') {
      activeGuidesRef.current = [];
      const c = itemCenter(snap);
      let ang = (Math.atan2(mm.y - c.y, mm.x - c.x) * 180) / Math.PI + 90;
      if (e.shiftKey) ang = Math.round(ang / 15) * 15;
      onUpdateItem(snap.id, { rotation: ang }, false);
    }
  };

  const handlePointerUp = () => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    activeGuidesRef.current = [];

    if (drag.kind === 'freehand' && drag.freehandPts && drag.freehandPts.length > 2) {
      const pts = simplifyPath(drag.freehandPts, 0.4);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const p of pts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const w = Math.max(2, maxX - minX);
      const h = Math.max(2, maxY - minY);
      const local = pts.map((p) => ({ x: p.x - minX, y: p.y - minY }));
      onAddFreehandItem({
        id: nextItemId('sk'),
        name: 'Freehand Sketch',
        kind: 'freehand',
        operation: isBlade ? 'cut' : 'draw',
        visible: true,
        locked: false,
        unitW: w,
        unitH: h,
        x: minX,
        y: minY,
        width: w,
        height: h,
        rotation: 0,
        mirrorX: false,
        mirrorY: false,
        shapes: [{ contours: [{ pts: local, closed: false }], evenOdd: false, fill: 0, lum: 0, stroke: true }],
        fillStyle: 'outline',
        hatchAngle: 45,
        hatchSpacing: 1.2,
        hatchCross: false,
      });
    } else if (drag.snapshot) {
      const current = items.find((i) => i.id === drag.snapshot!.id);
      if (current) {
        onUpdateItem(
          current.id,
          { x: current.x, y: current.y, width: current.width, height: current.height, rotation: current.rotation },
          true
        );
      }
    }
    freehandPreviewRef.current = [];
    drawCanvas();
  };

  const pathCount = compiled.paths.length;

  return (
    <section
      aria-label="X2D Cutting Mat Viewport"
      className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#F5F6F8]"
    >
      {/* Clean merged workbench toolbar */}
      <div className="h-10 shrink-0 px-4 bg-white border-b border-slate-200 flex items-center justify-between gap-4 text-xs text-slate-600 relative">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={onUndo}
              disabled={!canUndo || simActive}
              aria-label="Undo"
              className="p-1.5 rounded hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onRedo}
              disabled={!canRedo || simActive}
              aria-label="Redo"
              className="p-1.5 rounded hover:bg-slate-100 disabled:opacity-35 cursor-pointer disabled:cursor-default"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
          </div>

          <span aria-hidden="true" className="text-slate-200">|</span>

          <button
            type="button"
            aria-pressed={snapEnabled}
            disabled={simActive}
            title="Smart Guide Snapping (hold Alt while dragging to bypass)"
            onClick={() => setSnapEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 ${
              snapEnabled
                ? 'bg-emerald-50 text-emerald-700'
                : 'hover:bg-slate-100 text-slate-500'
            }`}
          >
            <Magnet className="w-3.5 h-3.5" aria-hidden="true" />
            Snap
          </button>

          <div className="relative">
            <button
              type="button"
              aria-expanded={showViewMenu}
              disabled={simActive}
              onClick={() => setShowViewMenu((v) => !v)}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 ${
                showTravels || (isBlade && showKnifeComp) || showViewMenu
                  ? 'bg-slate-100 text-slate-900'
                  : 'hover:bg-slate-100 text-slate-500'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
              View
            </button>
            {showViewMenu && !simActive && (
              <div className="absolute left-0 top-full mt-1.5 w-48 rounded-lg bg-white border border-slate-200 shadow-md p-2.5 space-y-2 z-20">
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTravels}
                    onChange={(e) => setShowTravels(e.target.checked)}
                    className="accent-emerald-600"
                  />
                  Show travel moves
                </label>
                {isBlade && (
                  <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showKnifeComp}
                      onChange={(e) => setShowKnifeComp(e.target.checked)}
                      className="accent-emerald-600"
                    />
                    Show blade swivel arcs
                  </label>
                )}
              </div>
            )}
          </div>

          {onAutoNestAll && (
            <button
              type="button"
              disabled={simActive || items.filter((i) => i.visible && !i.locked).length < 2}
              title="Auto-nest all visible unlocked layers tightly onto cutting mat"
              onClick={onAutoNestAll}
              data-testid="btn-auto-nest"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-default"
            >
              <LayoutGrid className="w-3.5 h-3.5" aria-hidden="true" />
              Auto-Nest
            </button>
          )}

          {onExportSvg && (
            <button
              type="button"
              disabled={simActive || !items.some((i) => i.visible)}
              onClick={onExportSvg}
              data-testid="btn-export-mat-svg"
              title="Export cutting mat vectors as 1:1 physical-mm SVG"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-40 disabled:cursor-default"
            >
              <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
              Export SVG
            </button>
          )}

          <span aria-hidden="true" className="text-slate-200">|</span>

          <button
            type="button"
            aria-pressed={simActive}
            disabled={compiled.paths.length === 0}
            onClick={toggleSimulate}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-medium cursor-pointer whitespace-nowrap disabled:opacity-40 ${
              simActive
                ? 'bg-slate-900 text-white'
                : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            {simActive ? (
              <>
                <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                Stop Preview
              </>
            ) : (
              <>
                <Play className="w-3 h-3 fill-current" aria-hidden="true" />
                Simulate
              </>
            )}
          </button>
        </div>

        {/* Right: Quiet single-tool stats, zoom, and on-demand Machine Setup */}
        <div className="flex items-center gap-3 shrink-0">
          {compiled.paths.length > 0 && (
            <div className="hidden lg:flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500">
              <span className={isBlade ? 'text-red-600' : 'text-slate-700'}>
                {pathCount} {pathCount === 1 ? 'path' : 'paths'}
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>{formatDuration(compiled.estimatedSec)}</span>
            </div>
          )}

          <div className="flex items-center gap-0.5 border-l border-slate-200 pl-2.5">
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Number((z - 0.2).toFixed(2)), 0.6, 6))}
              aria-label="Zoom out"
              className="p-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className="px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-slate-700 hover:bg-slate-100 rounded cursor-pointer"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setZoom((z) => clamp(Number((z + 0.2).toFixed(2)), 0.6, 6))}
              aria-label="Zoom in"
              className="p-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            data-testid="btn-machine-setup"
            aria-pressed={setupOpen && selectedId === null}
            onClick={onToggleSetup}
            title="Configure Z heights, feed rates, tool offset, and printer homing"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              setupOpen && selectedId === null
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
            Setup
          </button>
        </div>
      </div>

      {/* Main Canvas Stage */}
      <div
        ref={containerRef}
        className="flex-1 min-h-0 relative overflow-hidden"
        data-testid="mat-stage"
      >
        <canvas
          ref={canvasRef}
          data-testid="mat-canvas"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={() => setCursorMm(null)}
          className={`absolute inset-0 w-full h-full block touch-none ${
            freehandActive ? 'cursor-crosshair' : 'cursor-default'
          }`}
        />

        {!simActive && cursorMm && (
          <div className="pointer-events-none absolute bottom-3 left-4 text-[11px] font-mono tabular-nums text-slate-500">
            X {cursorMm.x.toFixed(1)} · Y {cursorMm.y.toFixed(1)} mm
          </div>
        )}
      </div>

      {/* Inline Simulation Scrubber Bar */}
      {simActive && (
        <div
          data-testid="sim-controls"
          className="shrink-0 bg-white border-t border-slate-200 px-4 py-2.5 flex items-center gap-3 flex-wrap"
        >
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                if (simTimeline.totalSec <= 0) return;
                if (simTime >= simTimeline.totalSec) {
                  simTimeRef.current = 0;
                  setSimTime(0);
                }
                setSimPlaying((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {simPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5 fill-current" />
                  Play
                </>
              )}
            </button>
            <button
              type="button"
              aria-label="Reset simulation"
              onClick={() => {
                setSimPlaying(false);
                simTimeRef.current = 0;
                setSimTime(0);
              }}
              className="p-1.5 rounded-md border border-slate-300 hover:bg-slate-50 text-slate-700 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>

          <input
            type="range"
            aria-label="Simulation timeline scrub"
            min={0}
            max={Math.max(0.01, simTimeline.totalSec)}
            step={0.05}
            value={simTime}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setSimPlaying(false);
              simTimeRef.current = v;
              setSimTime(v);
            }}
            className="flex-1 min-w-[140px] accent-emerald-600"
          />

          <select
            aria-label="Simulation playback speed"
            value={simSpeed}
            onChange={(e) => setSimSpeed(parseInt(e.target.value, 10))}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800"
          >
            <option value={5}>5×</option>
            <option value={15}>15×</option>
            <option value={40}>40×</option>
            <option value={100}>100×</option>
            <option value={250}>250×</option>
          </select>

          <div
            data-testid="sim-telemetry"
            className="text-[11px] font-mono tabular-nums text-slate-600 flex items-center gap-2 whitespace-nowrap"
          >
            <span>
              {formatDuration(simTime)} / {formatDuration(simTimeline.totalSec)}
            </span>
            <span aria-hidden="true" className="text-slate-300">·</span>
            <span>
              X{simState.tip.x.toFixed(1)} Y{simState.tip.y.toFixed(1)} Z{simState.z.toFixed(1)}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}
