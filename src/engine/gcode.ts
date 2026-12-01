import type {
  CanvasItem,
  CompiledOperationPaths,
  GCodeBundle,
  GCodeFilePart,
  MachineSettings,
  OperationType,
  Pt,
  SimMove,
  SimTimeline,
  ToolCalibration,
  ToolMode,
} from '../types/studio';
import {
  applyDragKnife,
  generateScoreDashes,
  orderCutInsideOut,
  orderPathsNearest,
  rotateCutStarts,
} from './dragKnife';
import { generateContourFill, generateHatchPass, type TransformedFillShape } from './fillEngine';
import {
  JOIN_TOL,
  clamp,
  clipPolylineRect,
  dist,
  makeItemTransformer,
  polyLength,
  simplifyPath,
} from './geometry';

const NOZZLE_TOL = 0.02;

/**
 * Coordinate convention:
 *  - Canvas coords: x = 0..bedX (left->right), y = 0..bedY (top/back -> bottom/front)
 *  - Machine physical tool-tip coords: mx = x (left->right), my = bedY - y (front=0 -> back=bedY)
 *  - Machine nozzle coords: nozzle = toolTip - toolOffset (penPosition = nozzlePosition + toolOffset)
 */
export function canvasPtToMachineTip(p: Pt, bedY: number): Pt {
  return { x: p.x, y: bedY - p.y };
}

export function machineTipToCanvasPt(p: Pt, bedY: number): Pt {
  return { x: p.x, y: bedY - p.y };
}

export function machineTipToNozzle(
  tip: Pt,
  tool: Pick<ToolCalibration, 'toolOffsetX' | 'toolOffsetY'>,
  bedX: number,
  bedY: number,
  mirrorX: boolean,
  mirrorY: boolean
): Pt {
  let x = tip.x - tool.toolOffsetX;
  let y = tip.y - tool.toolOffsetY;
  if (mirrorX) x = bedX - x;
  if (mirrorY) y = bedY - y;
  return { x, y };
}

export function nozzleToMachineTip(
  nozzle: Pt,
  tool: Pick<ToolCalibration, 'toolOffsetX' | 'toolOffsetY'>,
  bedX: number,
  bedY: number,
  mirrorX: boolean,
  mirrorY: boolean
): Pt {
  let x = nozzle.x;
  let y = nozzle.y;
  if (mirrorX) x = bedX - x;
  if (mirrorY) y = bedY - y;
  return { x: x + tool.toolOffsetX, y: y + tool.toolOffsetY };
}

/** Reachable rectangle for physical tool tip in CANVAS coordinates (y=0 top/back) */
export function getReachableCanvasRect(
  bedX: number,
  bedY: number,
  tool: Pick<ToolCalibration, 'toolOffsetX' | 'toolOffsetY'>
): { x0: number; y0: number; x1: number; y1: number } {
  return {
    x0: Math.max(0, tool.toolOffsetX),
    y0: Math.max(0, -tool.toolOffsetY),
    x1: Math.min(bedX, bedX + tool.toolOffsetX),
    y1: Math.min(bedY, bedY - tool.toolOffsetY),
  };
}

export function getActiveOperation(toolMode: ToolMode): OperationType {
  return toolMode === 'blade' ? 'cut' : 'draw';
}

export function getActiveTool(settings: MachineSettings): ToolCalibration {
  return settings.toolMode === 'blade' ? settings.cutTool : settings.drawTool;
}

export function getToolForOperation(
  settings: MachineSettings,
  op: OperationType
): ToolCalibration {
  if (op === 'cut') return settings.cutTool;
  if (op === 'score') return settings.scoreTool;
  return settings.drawTool;
}

export function moveTimeSec(lenMm: number, feedMmPerMin: number, accelMmPerS2: number): number {
  if (lenMm <= 0) return 0;
  const v = Math.max(1, feedMmPerMin) / 60;
  let t = lenMm / v;
  if (accelMmPerS2 > 0) t += v / accelMmPerS2;
  return t;
}

export function zCycleTimeSec(tool: ToolCalibration): number {
  const vz = Math.max(1, tool.feedZ) / 60;
  const vl = Math.max(1, tool.feedLand) / 60;
  const dz = Math.max(0.1, tool.zUp - tool.zDown);
  const slow = Math.min(1.0, dz);
  return dz / vz + (dz - slow) / vz + slow / vl + (2 * Math.max(0, tool.settleMs)) / 1000;
}

/** Compiles all visible items for the currently selected single tool (Blade or Pen) */
export function compileActiveJobPaths(
  items: CanvasItem[],
  settings: MachineSettings
): CompiledOperationPaths {
  const op = getActiveOperation(settings.toolMode);
  return compileOperationPaths(items, op, settings, true);
}

/** Compiles visible items into ordered machine tool-tip paths */
export function compileOperationPaths(
  items: CanvasItem[],
  operation: OperationType,
  settings: MachineSettings,
  includeAllVisible = false
): CompiledOperationPaths {
  const { mat } = settings;
  const tool = getToolForOperation(settings, operation);
  const opItems = includeAllVisible
    ? items.filter((it) => it.visible)
    : items.filter((it) => it.visible && it.operation === operation);

  const outlines: Pt[][] = [];
  const fillPaths: Pt[][] = [];

  for (const item of opItems) {
    const xf = makeItemTransformer(item);
    const fillShapes: TransformedFillShape[] = [];
    let anyDark = false;

    for (const s of item.shapes) {
      const wantFill = operation === 'draw' && (item.fillStyle === 'hatch' || item.fillStyle === 'contour');
      const isDark = s.fill === 1;
      const isWhite = s.fill === 2;
      let ts: TransformedFillShape | null = null;
      if (wantFill && (isDark || isWhite)) {
        ts = { polys: [], evenOdd: s.evenOdd, erase: isWhite, step: 1 };
        if (isDark) {
          anyDark = true;
          const dark = 1 - s.lum;
          ts.step = dark >= 0.66 ? 1 : dark >= 0.4 ? 2 : dark >= 0.28 ? 3 : 4;
        }
      }

      const wantOutline = operation === 'cut'
        ? s.fill === 1 || s.stroke
        : s.stroke || s.fill === 1;

      for (const c of s.contours) {
        // Transform from local item space -> canvas mm -> machine tip mm (Y up)
        const machinePts = c.pts.map((p) => canvasPtToMachineTip(xf(p), mat.bedY));
        if (ts && machinePts.length >= 3) {
          ts.polys.push(machinePts);
        }
        if (wantOutline && !isWhite) {
          let line = machinePts;
          const closed = c.closed || (s.fill === 1 && machinePts.length >= 3);
          if (closed && machinePts.length >= 3) {
            line = machinePts.slice();
            line.push({ ...machinePts[0] });
          }
          line = simplifyPath(line, settings.simplifyEps);
          if (line.length >= 2) outlines.push(line);
        }
      }

      if (ts && ts.polys.length > 0) fillShapes.push(ts);
    }

    if (operation === 'draw' && anyDark && item.hatchSpacing > 0.05) {
      if (item.fillStyle === 'hatch') {
        generateHatchPass(fillShapes, item.hatchAngle, item.hatchSpacing, 0.1, false, fillPaths);
        if (item.hatchCross) {
          generateHatchPass(
            fillShapes,
            item.hatchAngle + 90,
            item.hatchSpacing,
            0.1,
            true,
            fillPaths
          );
        }
      } else if (item.fillStyle === 'contour') {
        generateContourFill(fillShapes, item.hatchSpacing, settings.simplifyEps, fillPaths);
      }
    }
  }

  let all = outlines.concat(fillPaths);

  // Clip to mat safe area if enabled
  const mx0 = mat.sheetX + mat.margin;
  const my0 = mat.sheetY + mat.margin;
  const mx1 = mat.sheetX + mat.sheetW - mat.margin;
  const my1 = mat.sheetY + mat.sheetH - mat.margin;

  if (mat.clipToMat && mx1 > mx0 && my1 > my0) {
    const clipped: Pt[][] = [];
    for (const p of all) clipPolylineRect(p, mx0, my0, mx1, my1, clipped);
    all = clipped;
  }

  // Filter microscopic specks
  const kept = all.filter((p) => polyLength(p) >= settings.minPathLen);

  // Score dashes
  const prepared = operation === 'score' ? generateScoreDashes(kept, 4.5, 2.2) : kept;

  const startPt: Pt = { x: mat.sheetX, y: mat.sheetY };
  let rawOrdered: Pt[][];
  let finalPaths: Pt[][];

  if (operation === 'cut') {
    const rotated = rotateCutStarts(prepared);
    rawOrdered = settings.knife.insideOut
      ? orderCutInsideOut(rotated, startPt)
      : orderPathsNearest(rotated, startPt);
    finalPaths = applyDragKnife(rawOrdered, settings.knife);
  } else {
    rawOrdered = orderPathsNearest(prepared, startPt);
    finalPaths = rawOrdered;
  }

  // Bounds & nozzle reach verification
  let outsideMat = false;
  let outsideBed = false;
  let nozzleOutCount = 0;
  let nozzleWorstOverMm = 0;
  const tol = 0.05;

  for (const path of finalPaths) {
    for (const pt of path) {
      if (
        pt.x < mat.sheetX - tol ||
        pt.x > mat.sheetX + mat.sheetW + tol ||
        pt.y < mat.sheetY - tol ||
        pt.y > mat.sheetY + mat.sheetH + tol
      ) {
        outsideMat = true;
      }
      if (pt.x < -tol || pt.x > mat.bedX + tol || pt.y < -tol || pt.y > mat.bedY + tol) {
        outsideBed = true;
      }
      const nzl = machineTipToNozzle(
        pt,
        tool,
        mat.bedX,
        mat.bedY,
        settings.mirrorMachineX,
        settings.mirrorMachineY
      );
      let over = 0;
      if (nzl.x < 0) over = Math.max(over, -nzl.x);
      else if (nzl.x > mat.bedX) over = Math.max(over, nzl.x - mat.bedX);
      if (nzl.y < 0) over = Math.max(over, -nzl.y);
      else if (nzl.y > mat.bedY) over = Math.max(over, nzl.y - mat.bedY);
      if (over > NOZZLE_TOL) {
        nozzleOutCount++;
        if (over > nozzleWorstOverMm) nozzleWorstOverMm = over;
      }
    }
  }

  // Timing & distance estimate
  const zt = zCycleTimeSec(tool);
  let workLenMm = 0;
  let travelLenMm = 0;
  let estimatedSec = 0;
  let liftCount = 0;
  let cur = startPt;
  let down = false;

  for (const path of finalPaths) {
    if (path.length < 2) continue;
    const d = dist(cur, path[0]);
    if (!(down && d < JOIN_TOL)) {
      travelLenMm += d;
      estimatedSec += moveTimeSec(d, tool.feedTravel, tool.accel) + zt;
      liftCount++;
      down = true;
    }
    const len = polyLength(path);
    workLenMm += len;
    estimatedSec += moveTimeSec(len, tool.feedWork, tool.accel);
    cur = path[path.length - 1];
  }

  return {
    operation,
    paths: finalPaths,
    rawPaths: rawOrdered,
    workLenMm,
    travelLenMm,
    liftCount,
    estimatedSec,
    outsideMat,
    outsideBed,
    nozzleOutCount,
    nozzleWorstOverMm,
  };
}

function f3(v: number): string {
  return (Math.abs(v) < 0.0005 ? 0 : v).toFixed(3);
}

function fInt(v: number): string {
  return String(Math.round(v));
}

function timestampStr(): string {
  const now = new Date();
  const p2 = (n: number) => (n < 10 ? `0${n}` : String(n));
  return `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())} ${p2(now.getHours())}:${p2(now.getMinutes())}`;
}

function buildHomingGCode(settings: MachineSettings, projectName: string): string {
  const { mat } = settings;
  const activeTool = getActiveTool(settings);
  const toolNoun = settings.toolMode === 'blade' ? 'blade holder' : 'pen holder';
  const clearanceZ = Math.min(250, activeTool.zDown + settings.homingClearanceZ);
  const fz = activeTool.feedZ;
  const lines: string[] = [
    `; X2D Craft Studio — PART 1: HOMING ONLY (${projectName})`,
    `; Generated: ${timestampStr()}`,
    `; Printer bed: ${mat.bedX}x${mat.bedY}mm`,
    `; IMPORTANT: Run this file with NO ${toolNoun} mounted!`,
    `; After homing, the bed lowers to Z${f3(clearanceZ)} so you can safely clip on your ${toolNoun}.`,
    `; No bed/nozzle heaters or extrusion commands are included.`,
    'G21 ; millimeters',
    'G90 ; absolute coordinates',
    'G28 ; home all axes',
    `G1 Z${f3(clearanceZ)} F${fInt(fz)} ; lower bed for safe ${toolNoun} mounting`,
    'M400 ; wait for moves to finish',
    `; Mount your ${toolNoun} now, leave steppers engaged, and start Part 2.`,
  ];
  return lines.join('\n') + '\n';
}

function circumcircle(a: Pt, b: Pt, c: Pt): { cx: number; cy: number; r: number } | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1e-6) return null;
  const a2 = a.x * a.x + a.y * a.y;
  const b2 = b.x * b.x + b.y * b.y;
  const c2 = c.x * c.x + c.y * c.y;
  const cx = (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d;
  const cy = (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d;
  const r = Math.hypot(a.x - cx, a.y - cy);
  if (!Number.isFinite(r) || r < 0.5 || r > 500) return null;
  return { cx, cy, r };
}

function tryFitArcRun(
  pts: Pt[],
  startIdx: number
): { endIdx: number; cx: number; cy: number; ccw: boolean } | null {
  if (startIdx + 3 >= pts.length) return null;
  const p0 = pts[startIdx];
  let best: { endIdx: number; cx: number; cy: number; ccw: boolean } | null = null;

  for (let j = startIdx + 3; j < pts.length; j++) {
    const pj = pts[j];
    if (dist(p0, pj) < 0.25) break;
    const pm = pts[Math.floor((startIdx + j) / 2)];
    const circ = circumcircle(p0, pm, pj);
    if (!circ) break;

    let valid = true;
    let sign = 0;
    let totalSweep = 0;
    for (let k = startIdx; k <= j; k++) {
      const pk = pts[k];
      if (Math.abs(Math.hypot(pk.x - circ.cx, pk.y - circ.cy) - circ.r) > 0.035) {
        valid = false;
        break;
      }
      if (k < j) {
        const pn = pts[k + 1];
        const mx = (pk.x + pn.x) * 0.5;
        const my = (pk.y + pn.y) * 0.5;
        if (Math.abs(Math.hypot(mx - circ.cx, my - circ.cy) - circ.r) > 0.08) {
          valid = false;
          break;
        }
        const ax = pk.x - circ.cx;
        const ay = pk.y - circ.cy;
        const bx = pn.x - circ.cx;
        const by = pn.y - circ.cy;
        const cross = ax * by - ay * bx;
        const dot = ax * bx + ay * by;
        const stepAng = Math.atan2(cross, dot);
        if (Math.abs(stepAng) < 1e-4) {
          valid = false;
          break;
        }
        const curSign = stepAng > 0 ? 1 : -1;
        if (sign === 0) sign = curSign;
        else if (curSign !== sign) {
          valid = false;
          break;
        }
        totalSweep += Math.abs(stepAng);
        if (totalSweep > Math.PI * 0.95) {
          valid = false;
          break;
        }
      }
    }

    if (!valid || sign === 0) break;
    best = { endIdx: j, cx: circ.cx, cy: circ.cy, ccw: sign > 0 };
  }

  return best;
}

function buildOperationGCode(
  compiled: CompiledOperationPaths,
  settings: MachineSettings,
  projectName: string,
  includeHome: boolean,
  stepLabel: string
): string {
  const { mat } = settings;
  const op = compiled.operation;
  const tool = getToolForOperation(settings, op);
  const toolTitle = op === 'cut' ? 'DRAG-KNIFE CUT' : op === 'score' ? 'SCORE / FOLD' : 'PEN DRAW';
  const toolNoun = op === 'cut' ? 'blade holder' : 'pen holder';
  const slowDist = Math.min(1.0, Math.max(0, tool.zUp - tool.zDown));
  const settleMs = Math.max(0, Math.round(tool.settleMs));
  const useArcs = Boolean(settings.useArcMoves);

  const lines: string[] = [
    `; X2D Craft Studio — ${stepLabel}: ${toolTitle} (${projectName})`,
    `; Generated: ${timestampStr()}`,
    `; Paths: ${compiled.paths.length} | Work: ${(compiled.workLenMm / 1000).toFixed(2)}m | Travel: ${(compiled.travelLenMm / 1000).toFixed(2)}m`,
    `; Z Up: ${f3(tool.zUp)}mm | Z Down: ${f3(tool.zDown)}mm | Feed: F${fInt(tool.feedWork)} | Accel: ${fInt(tool.accel)} mm/s2`,
  ];

  if (op === 'cut') {
    lines.push(
      `; Drag-knife: offset ${settings.knife.bladeOffset.toFixed(2)}mm | corner angle ${settings.knife.cornerAngle}deg | overcut ${settings.knife.overcut.toFixed(1)}mm`
    );
  }
  if (tool.toolOffsetX !== 0 || tool.toolOffsetY !== 0) {
    lines.push(
      `; Tool offset (penPosition = nozzlePosition + offset): X${f3(tool.toolOffsetX)} Y${f3(tool.toolOffsetY)}`
    );
  }
  lines.push('; NO heating, NO extrusion — cold toolhead operation only');
  lines.push('G21 ; millimeters');
  lines.push('G90 ; absolute positioning');

  if (includeHome) {
    lines.push('G28 ; home all axes');
    const dwellSec = Math.max(0, Math.round(settings.homingDwellSec || 0));
    if (dwellSec > 0) {
      const clearanceZ = Math.min(250, tool.zDown + settings.homingClearanceZ);
      lines.push(`G1 Z${f3(clearanceZ)} F${fInt(tool.feedZ)} ; clearance to clip on ${toolNoun}`);
      lines.push(`G4 S${dwellSec} ; pause ${dwellSec}s to clip on ${toolNoun}`);
    }
  } else if (settings.homeAtStart && settings.twoFileSplit) {
    lines.push('; No G28: printer must already be homed via Part 1 with tool holder mounted.');
  }

  if (tool.accel > 0) {
    lines.push(`M204 S${fInt(tool.accel)} ; limit acceleration for clean corners`);
  }
  lines.push(`G1 Z${f3(tool.zUp)} F${fInt(tool.feedZ)} ; move tool to safe travel height`);
  if (settleMs > 0) lines.push(`G4 P${settleMs}`);

  let down = false;
  let cx = -1e9;
  let cy = -1e9;

  for (const path of compiled.paths) {
    if (path.length < 2) continue;
    const nozzlePts = path.map((pt) => {
      const pn = machineTipToNozzle(
        pt,
        tool,
        mat.bedX,
        mat.bedY,
        settings.mirrorMachineX,
        settings.mirrorMachineY
      );
      return { x: clamp(pn.x, 0, mat.bedX), y: clamp(pn.y, 0, mat.bedY) };
    });

    const x0 = nozzlePts[0].x;
    const y0 = nozzlePts[0].y;
    const joined = down && Math.abs(x0 - cx) < JOIN_TOL && Math.abs(y0 - cy) < JOIN_TOL;

    if (!joined) {
      if (down) {
        lines.push(`G1 Z${f3(tool.zUp)} F${fInt(tool.feedZ)}`);
        if (settleMs > 0) lines.push(`G4 P${settleMs}`);
      }
      lines.push(`G0 X${f3(x0)} Y${f3(y0)} F${fInt(tool.feedTravel)}`);
      if (tool.zUp - tool.zDown > slowDist + 0.001) {
        lines.push(`G1 Z${f3(tool.zDown + slowDist)} F${fInt(tool.feedZ)} ; fast approach`);
      }
      lines.push(`G1 Z${f3(tool.zDown)} F${fInt(tool.feedLand)} ; gentle touchdown`);
      if (settleMs > 0) lines.push(`G4 P${settleMs}`);
      down = true;
      cx = x0;
      cy = y0;
    }

    let k = 0;
    while (k < nozzlePts.length - 1) {
      if (useArcs) {
        const arc = tryFitArcRun(nozzlePts, k);
        if (arc) {
          const end = nozzlePts[arc.endIdx];
          const I = arc.cx - cx;
          const J = arc.cy - cy;
          lines.push(
            `${arc.ccw ? 'G3' : 'G2'} X${f3(end.x)} Y${f3(end.y)} I${f3(I)} J${f3(J)} F${fInt(tool.feedWork)}`
          );
          cx = end.x;
          cy = end.y;
          k = arc.endIdx;
          continue;
        }
      }
      const next = nozzlePts[k + 1];
      cx = next.x;
      cy = next.y;
      lines.push(`G1 X${f3(cx)} Y${f3(cy)} F${fInt(tool.feedWork)}`);
      k++;
    }
  }

  if (down) {
    lines.push(`G1 Z${f3(tool.zUp)} F${fInt(tool.feedZ)} ; lift tool`);
  }
  lines.push(`G1 Z${f3(Math.min(250, tool.zUp + 12))} F${fInt(tool.feedZ)} ; park clearance`);
  lines.push(
    `G0 X${f3(mat.bedX / 2)} Y${f3(Math.max(10, mat.bedY - 12))} F${fInt(tool.feedTravel)} ; park head at rear`
  );
  lines.push('M400 ; finish all moves');
  if (settings.motorsOffAtEnd) {
    lines.push('M84 ; disable stepper motors');
  }
  return lines.join('\n') + '\n';
}

export function generateGCodeBundle(
  items: CanvasItem[],
  settings: MachineSettings,
  projectName = 'x2d_project'
): GCodeBundle {
  const safeName =
    projectName
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'x2d_project';

  const compiled = compileActiveJobPaths(items, settings);
  const tool = getActiveTool(settings);
  const isBlade = settings.toolMode === 'blade';
  const modeLabel = isBlade ? 'Blade' : 'Pen';

  const warnings: string[] = [];
  let hasNozzleReachError = false;
  let reachErrorDetail: string | null = null;

  if (compiled.paths.length > 0) {
    if (tool.zUp <= tool.zDown) {
      warnings.push(
        `${modeLabel}: Z Up (${tool.zUp}mm) must be greater than Z Down (${tool.zDown}mm).`
      );
    }
    if (compiled.outsideBed) {
      warnings.push(
        `Some paths extend outside the ${settings.mat.bedX}×${settings.mat.bedY}mm bed.`
      );
    }
    if (compiled.outsideMat) {
      warnings.push('Some paths extend outside the material sheet.');
    }
    if (compiled.nozzleOutCount > 0) {
      hasNozzleReachError = true;
      reachErrorDetail = `${compiled.nozzleOutCount} point(s) push the nozzle outside 0–${settings.mat.bedX}mm by up to ${compiled.nozzleWorstOverMm.toFixed(1)}mm due to toolhead offset.`;
      warnings.push(reachErrorDetail);
    }
  }

  const parts: GCodeFilePart[] = [];
  let stepNum = 1;

  if (compiled.paths.length > 0 && settings.homeAtStart && settings.twoFileSplit) {
    const homingText = buildHomingGCode(settings, safeName);
    parts.push({
      id: 'part_homing',
      filename: `${safeName}_Part1_Homing.gcode`,
      title: 'Part 1: Homing',
      operation: 'homing',
      instruction: `Run first with NO ${isBlade ? 'blade' : 'pen'} holder installed. Homes X2D and lowers the bed so you can clip on your holder.`,
      gcode: homingText,
      lineCount: homingText.split('\n').length,
      workLenMm: 0,
      travelLenMm: 0,
      liftCount: 0,
      estimatedSec: 18,
    });
    stepNum++;
  }

  if (compiled.paths.length > 0) {
    const includeHome = settings.homeAtStart && !settings.twoFileSplit;
    const stepLabel = settings.twoFileSplit && settings.homeAtStart ? `PART ${stepNum}` : 'JOB';
    const gcode = buildOperationGCode(compiled, settings, safeName, includeHome, stepLabel);
    const filename =
      settings.twoFileSplit && settings.homeAtStart
        ? `${safeName}_Part${stepNum}_${modeLabel}.gcode`
        : `${safeName}_${modeLabel}.gcode`;

    const instruction = isBlade
      ? 'Mount your Drag-Knife Blade Holder (verify a cutting mat protects the bed) and run this file.'
      : 'Mount your Pen Holder (leave steppers engaged if Part 1 ran) and run this file.';

    parts.push({
      id: `part_${compiled.operation}`,
      filename,
      title:
        settings.twoFileSplit && settings.homeAtStart
          ? `Part ${stepNum}: ${modeLabel}`
          : `${modeLabel} G-Code`,
      operation: compiled.operation,
      instruction,
      gcode,
      lineCount: gcode.split('\n').length,
      workLenMm: compiled.workLenMm,
      travelLenMm: compiled.travelLenMm,
      liftCount: compiled.liftCount,
      estimatedSec: compiled.estimatedSec,
    });
  }

  return {
    parts,
    warnings,
    totalEstimatedSec: compiled.estimatedSec,
    totalWorkLenMm: compiled.workLenMm,
    totalTravelLenMm: compiled.travelLenMm,
    totalLifts: compiled.liftCount,
    hasNozzleReachError,
    reachErrorDetail,
  };
}

/** Parses one or more operation G-code parts back into a unified simulation timeline (in physical tool-tip machine coords) */
export function parseBundleToSimTimeline(
  bundle: GCodeBundle,
  settings: MachineSettings
): SimTimeline {
  const moves: SimMove[] = [];
  let cumT = 0;

  for (const part of bundle.parts) {
    if (part.operation === 'homing' || part.operation === 'combined') continue;
    const op = part.operation;
    const tool = getToolForOperation(settings, op);
    const lines = part.gcode.split('\n');
    let x = settings.mat.sheetX;
    let y = settings.mat.sheetY;
    let z = tool.zUp;
    let feed = tool.feedTravel;
    let modalG = 0;

    for (let li = 0; li < lines.length; li++) {
      const raw = lines[li].split(';')[0].trim();
      if (!raw) continue;
      const words = raw.match(/[A-Za-z][-+]?\d*\.?\d*/g);
      if (!words) continue;
      let g: number | null = null;
      let nx: number | undefined;
      let ny: number | undefined;
      let nz: number | undefined;
      let ni: number | undefined;
      let nj: number | undefined;
      let nf: number | undefined;
      let np: number | undefined;
      let ns: number | undefined;
      for (const w of words) {
        const c = w[0].toUpperCase();
        const v = parseFloat(w.slice(1));
        if (!Number.isFinite(v)) continue;
        if (c === 'G') g = Math.round(v);
        else if (c === 'X') nx = v;
        else if (c === 'Y') ny = v;
        else if (c === 'Z') nz = v;
        else if (c === 'I') ni = v;
        else if (c === 'J') nj = v;
        else if (c === 'F') nf = v;
        else if (c === 'P') np = v;
        else if (c === 'S') ns = v;
      }
      if (nf !== undefined && nf > 0) feed = nf;
      if (g === 0 || g === 1 || g === 2 || g === 3) modalG = g;
      if (g === 4 && (np !== undefined || ns !== undefined)) {
        const dur = ns !== undefined ? Math.max(0, ns) : Math.max(0, (np ?? 0) / 1000);
        if (dur <= 0) continue;
        const tip = nozzleToMachineTip(
          { x, y },
          tool,
          settings.mat.bedX,
          settings.mat.bedY,
          settings.mirrorMachineX,
          settings.mirrorMachineY
        );
        moves.push({
          type: 'dwell',
          operation: op,
          from: tip,
          to: tip,
          z,
          durSec: dur,
          cumStartSec: cumT,
          cumEndSec: cumT + dur,
          line: li + 1,
        });
        cumT += dur;
        continue;
      }
      if (nz !== undefined) {
        const dz = Math.abs(nz - z);
        const dur = dz > 0 ? (dz / Math.max(1, feed)) * 60 : 0;
        z = nz;
        if (dur > 0) cumT += dur;
      }
      if (nx !== undefined || ny !== undefined) {
        const tx = nx ?? x;
        const ty = ny ?? y;
        if ((modalG === 2 || modalG === 3) && (ni !== undefined || nj !== undefined)) {
          const arcCx = x + (ni ?? 0);
          const arcCy = y + (nj ?? 0);
          const r = Math.hypot(x - arcCx, y - arcCy);
          let a0 = Math.atan2(y - arcCy, x - arcCx);
          let a1 = Math.atan2(ty - arcCy, tx - arcCx);
          const ccw = modalG === 3;
          let da = a1 - a0;
          if (ccw) {
            if (da <= 0) da += Math.PI * 2;
          } else {
            if (da >= 0) da -= Math.PI * 2;
          }
          const segs = Math.max(4, Math.min(48, Math.ceil((Math.abs(da) * r) / 0.8)));
          let px = x;
          let py = y;
          for (let sIdx = 1; sIdx <= segs; sIdx++) {
            const ang = a0 + (da * sIdx) / segs;
            const sx = sIdx === segs ? tx : arcCx + r * Math.cos(ang);
            const sy = sIdx === segs ? ty : arcCy + r * Math.sin(ang);
            const fromTip = nozzleToMachineTip(
              { x: px, y: py },
              tool,
              settings.mat.bedX,
              settings.mat.bedY,
              settings.mirrorMachineX,
              settings.mirrorMachineY
            );
            const toTip = nozzleToMachineTip(
              { x: sx, y: sy },
              tool,
              settings.mat.bedX,
              settings.mat.bedY,
              settings.mirrorMachineX,
              settings.mirrorMachineY
            );
            const d = dist(fromTip, toTip);
            const dur = d > 0 ? moveTimeSec(d, feed, tool.accel) : 0;
            moves.push({
              type: 'work',
              operation: op,
              from: fromTip,
              to: toTip,
              z,
              durSec: dur,
              cumStartSec: cumT,
              cumEndSec: cumT + dur,
              line: li + 1,
            });
            cumT += dur;
            px = sx;
            py = sy;
          }
          x = tx;
          y = ty;
          continue;
        }
        const fromTip = nozzleToMachineTip(
          { x, y },
          tool,
          settings.mat.bedX,
          settings.mat.bedY,
          settings.mirrorMachineX,
          settings.mirrorMachineY
        );
        const toTip = nozzleToMachineTip(
          { x: tx, y: ty },
          tool,
          settings.mat.bedX,
          settings.mat.bedY,
          settings.mirrorMachineX,
          settings.mirrorMachineY
        );
        const d = dist(fromTip, toTip);
        const isRapid = modalG === 0 || z > tool.zDown + 0.25;
        const dur = d > 0 ? moveTimeSec(d, feed, tool.accel) : 0;
        moves.push({
          type: isRapid ? 'rapid' : 'work',
          operation: op,
          from: fromTip,
          to: toTip,
          z,
          durSec: dur,
          cumStartSec: cumT,
          cumEndSec: cumT + dur,
          line: li + 1,
        });
        cumT += dur;
        x = tx;
        y = ty;
      }
    }
  }

  return { moves, totalSec: cumT };
}

/** Fast O(N) simulation timeline builder directly from compiled tool-tip paths */
export function buildSimTimelineFromCompiled(
  compiled: CompiledOperationPaths,
  settings: MachineSettings
): SimTimeline {
  const moves: SimMove[] = [];
  const tool = getToolForOperation(settings, compiled.operation);
  const op = compiled.operation;
  let cumT = 0;
  let cur: Pt = { x: settings.mat.sheetX, y: settings.mat.sheetY };
  let down = false;
  let line = 1;

  for (let pi = 0; pi < compiled.paths.length; pi++) {
    const path = compiled.paths[pi];
    if (path.length < 2) continue;
    const d0 = dist(cur, path[0]);
    if (!(down && d0 < JOIN_TOL)) {
      if (d0 > 0) {
        const dur = moveTimeSec(d0, tool.feedTravel, tool.accel);
        moves.push({
          type: 'rapid',
          operation: op,
          from: cur,
          to: path[0],
          z: tool.zUp,
          durSec: dur,
          cumStartSec: cumT,
          cumEndSec: cumT + dur,
          line: line++,
        });
        cumT += dur;
      }
      down = true;
    }
    for (let k = 1; k < path.length; k++) {
      const a = path[k - 1];
      const b = path[k];
      const seg = dist(a, b);
      const dur = seg > 0 ? moveTimeSec(seg, tool.feedWork, tool.accel) : 0;
      moves.push({
        type: 'work',
        operation: op,
        from: a,
        to: b,
        z: tool.zDown,
        durSec: dur,
        cumStartSec: cumT,
        cumEndSec: cumT + dur,
        line: line++,
      });
      cumT += dur;
    }
    cur = path[path.length - 1];
  }

  return { moves, totalSec: cumT };
}

export function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  const rem = s % 60;
  if (m < 60) return `${m}m ${rem < 10 ? '0' : ''}${rem}s`;
  const h = Math.floor(m / 60);
  const rm = m % 60;
  return `${h}h ${rm}m`;
}
