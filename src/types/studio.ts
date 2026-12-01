export interface Pt {
  x: number;
  y: number;
}

export interface Contour {
  pts: Pt[];
  closed: boolean;
}

export interface VectorShape {
  contours: Contour[];
  evenOdd: boolean;
  /** 0 = no fill, 1 = dark fill, 2 = white/light cutout */
  fill: 0 | 1 | 2;
  /** 0 (black) .. 1 (white) */
  lum: number;
  stroke: boolean;
}

export type ToolMode = 'blade' | 'pen';

export type OperationType = 'cut' | 'draw' | 'score';

export type DrawFillStyle = 'outline' | 'hatch' | 'contour';

export type TextFontStyle = 'sans' | 'serif' | 'mono' | 'script';
export type TextAlign = 'left' | 'center' | 'right';

export interface TextMeta {
  text: string;
  fontStyle?: TextFontStyle;
  align?: TextAlign;
  fontSizeMm?: number;
  spacing?: number;
  lineHeight?: number;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  wordWrap?: boolean;
  wrapWidthMm?: number;
}

export interface CanvasItem {
  id: string;
  name: string;
  kind: 'text' | 'shape' | 'svg' | 'image' | 'freehand' | 'offset';
  operation: OperationType;
  visible: boolean;
  locked: boolean;
  /** Local coordinate space bounding box (0..unitW, 0..unitH) */
  unitW: number;
  unitH: number;
  /** Position on the bed in mm (top-left of unrotated bounding box in canvas coords where y=0 is back/top of bed) */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Rotation in degrees clockwise */
  rotation: number;
  mirrorX: boolean;
  mirrorY: boolean;
  /** Vector shapes for SVG/shapes/offsets (supports filled regions + cutouts) */
  shapes: VectorShape[];
  /** Draw-mode fill settings */
  fillStyle: DrawFillStyle;
  hatchAngle: number;
  hatchSpacing: number;
  hatchCross: boolean;
  /** Optional metadata for text/shape regeneration */
  meta?: Partial<TextMeta> & {
    shapeKey?: string;
    sourceItemId?: string;
    offsetMm?: number;
  };
}

export interface PrinterPreset {
  id: string;
  name: string;
  bedX: number;
  bedY: number;
  note: string;
}

export interface MatPreset {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface MaterialPreset {
  id: string;
  name: string;
  operation: OperationType;
  description: string;
  feedWork: number;
  accel: number;
  feedLand: number;
  /** Drag-knife specific defaults */
  knifeOffset?: number;
  cornerAngle?: number;
  overcut?: number;
  /** Score specific dash length */
  scoreDash?: number;
  scoreGap?: number;
}

export interface ToolCalibration {
  zUp: number;
  zDown: number;
  feedWork: number;
  feedTravel: number;
  feedZ: number;
  feedLand: number;
  accel: number;
  settleMs: number;
  /** penPosition = nozzlePosition + toolOffset (mm). Negative X = mounted left of nozzle */
  toolOffsetX: number;
  toolOffsetY: number;
}

export interface DragKnifeConfig {
  /** Distance between swivel axis and blade tip (mm), typically 0.25–0.6mm */
  bladeOffset: number;
  /** Angle threshold (deg) above which swivel arc is inserted */
  cornerAngle: number;
  /** Extra distance past start point on closed paths to ensure clean closure (mm) */
  overcut: number;
  /** Inside-out ordering (holes cut before outer perimeter) */
  insideOut: boolean;
}

export interface MatConfig {
  printerId: string;
  bedX: number;
  bedY: number;
  matPresetId: string;
  /** Sheet/mat width and height in mm */
  sheetW: number;
  sheetH: number;
  /** Bottom-left corner of sheet on bed in machine coords (X right, Y up from front) */
  sheetX: number;
  sheetY: number;
  /** Safe inner margin on the sheet (mm) */
  margin: number;
  clipToMat: boolean;
}

export interface MachineSettings {
  toolMode: ToolMode;
  mat: MatConfig;
  drawTool: ToolCalibration;
  cutTool: ToolCalibration;
  scoreTool: ToolCalibration;
  knife: DragKnifeConfig;
  cutPresetId: string;
  drawPresetId: string;
  homeAtStart: boolean;
  twoFileSplit: boolean;
  homingClearanceZ: number;
  /** Seconds to pause (G4 S...) after single-file G28 homing so user can clip on the tool */
  homingDwellSec: number;
  motorsOffAtEnd: boolean;
  mirrorMachineX: boolean;
  mirrorMachineY: boolean;
  /** Emit G2/G3 circular arcs where appropriate (Marlin/Klipper only; keep false for Bambu Lab) */
  useArcMoves: boolean;
  simplifyEps: number;
  minPathLen: number;
}

export interface CompiledOperationPaths {
  operation: OperationType;
  /** Machine-coordinate paths (X right 0..bedX, Y up from front 0..bedY) representing physical TOOL TIP */
  paths: Pt[][];
  /** Pre-knife visual paths for cut preview comparison */
  rawPaths: Pt[][];
  workLenMm: number;
  travelLenMm: number;
  liftCount: number;
  estimatedSec: number;
  outsideMat: boolean;
  outsideBed: boolean;
  nozzleOutCount: number;
  nozzleWorstOverMm: number;
}

export interface GCodeFilePart {
  id: string;
  filename: string;
  title: string;
  operation: OperationType | 'homing' | 'combined';
  instruction: string;
  gcode: string;
  lineCount: number;
  workLenMm: number;
  travelLenMm: number;
  liftCount: number;
  estimatedSec: number;
}

export interface GCodeBundle {
  parts: GCodeFilePart[];
  warnings: string[];
  totalEstimatedSec: number;
  totalWorkLenMm: number;
  totalTravelLenMm: number;
  totalLifts: number;
  hasNozzleReachError: boolean;
  reachErrorDetail: string | null;
}

export interface SimMove {
  type: 'rapid' | 'work' | 'dwell';
  operation: OperationType;
  from: Pt;
  to: Pt;
  z: number;
  durSec: number;
  cumStartSec: number;
  cumEndSec: number;
  line: number;
}

export interface SimTimeline {
  moves: SimMove[];
  totalSec: number;
}

export type WorkspaceTab = 'canvas' | 'gcode';
