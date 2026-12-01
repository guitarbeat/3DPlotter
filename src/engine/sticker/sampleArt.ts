import type { StickerSource } from './types';

let sampleCounter = 0;

/**
 * Procedurally renders crisp, high-resolution transparent-background sample stickers
 * directly onto an HTML canvas (no external URLs, instant offline load, organic non-rectangular
 * silhouettes so color bleed and shape-hugging sheet nesting visibly shine).
 */
export function createSampleSticker(variant: 'sprout' | 'astro' = 'sprout'): StickerSource {
  const canvas = document.createElement('canvas');
  const w = variant === 'sprout' ? 480 : 520;
  const h = variant === 'sprout' ? 760 : 620;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for sample sticker.');
  }
  ctx.clearRect(0, 0, w, h);

  if (variant === 'sprout') {
    drawSproutMascot(ctx, w, h);
  } else {
    drawAstroCat(ctx, w, h);
  }

  const imgData = ctx.getImageData(0, 0, w, h);

  // Build compact thumbnail
  const thumbCanvas = document.createElement('canvas');
  const thumbSize = 96;
  thumbCanvas.width = thumbSize;
  thumbCanvas.height = thumbSize;
  const tctx = thumbCanvas.getContext('2d');
  if (tctx) {
    const scale = Math.min((thumbSize - 8) / w, (thumbSize - 8) / h);
    const dw = w * scale;
    const dh = h * scale;
    tctx.drawImage(canvas, (thumbSize - dw) / 2, (thumbSize - dh) / 2, dw, dh);
  }

  sampleCounter += 1;
  return {
    id: `stk-${variant}-${sampleCounter}-${Date.now().toString(36)}`,
    name: variant === 'sprout' ? 'sprout-buddy' : 'astro-cat',
    width: w,
    height: h,
    rgba: imgData.data,
    thumbUrl: thumbCanvas.toDataURL('image/png'),
    heightMm: 60,
    copies: null,
  };
}

/** Sample 1: Organic botanical sprout creature — tapered silhouette that interlocks nicely when nested */
function drawSproutMascot(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Top perched songbird (gives asymmetric narrow crown for realistic nesting!)
  ctx.save();
  ctx.translate(w * 0.52, h * 0.17);
  // Bird tail & body
  ctx.fillStyle = '#334155';
  ctx.beginPath();
  ctx.moveTo(-88, -10);
  ctx.bezierCurveTo(-92, -62, -18, -86, 36, -54);
  ctx.bezierCurveTo(66, -36, 98, -44, 118, -56);
  ctx.bezierCurveTo(106, -12, 76, 18, 22, 24);
  ctx.bezierCurveTo(-36, 30, -84, 14, -88, -10);
  ctx.closePath();
  ctx.fill();

  // Bird belly highlight
  ctx.fillStyle = '#475569';
  ctx.beginPath();
  ctx.ellipse(-8, -8, 52, 24, -0.15, 0, Math.PI * 2);
  ctx.fill();

  // Beak
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.moveTo(-82, -24);
  ctx.lineTo(-120, -10);
  ctx.lineTo(-80, 4);
  ctx.closePath();
  ctx.fill();

  // Bird eye
  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(-50, -30, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.arc(-52, -30, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Bird feet
  ctx.strokeStyle = '#D97706';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(-18, 20);
  ctx.lineTo(-22, 62);
  ctx.moveTo(16, 20);
  ctx.lineTo(22, 62);
  ctx.stroke();
  ctx.restore();

  // Main botanical sprout body (vibrant olive-emerald gradient + organic tendrils)
  const bodyGrad = ctx.createRadialGradient(w * 0.45, h * 0.43, 30, w * 0.5, h * 0.52, 210);
  bodyGrad.addColorStop(0, '#84CC16');
  bodyGrad.addColorStop(0.55, '#4D7C0F');
  bodyGrad.addColorStop(1, '#365314');

  // Lower stem & legs
  ctx.fillStyle = '#3F6212';
  ctx.beginPath();
  ctx.moveTo(w * 0.34, h * 0.62);
  ctx.quadraticCurveTo(w * 0.31, h * 0.84, w * 0.33, h * 0.92);
  ctx.quadraticCurveTo(w * 0.40, h * 0.96, w * 0.47, h * 0.92);
  ctx.lineTo(w * 0.49, h * 0.81);
  ctx.lineTo(w * 0.53, h * 0.81);
  ctx.lineTo(w * 0.55, h * 0.92);
  ctx.quadraticCurveTo(w * 0.63, h * 0.96, w * 0.70, h * 0.91);
  ctx.quadraticCurveTo(w * 0.72, h * 0.82, w * 0.67, h * 0.62);
  ctx.closePath();
  ctx.fill();

  // Little cream boots/toes
  ctx.fillStyle = '#CBD5E1';
  ctx.beginPath();
  ctx.ellipse(w * 0.40, h * 0.925, 34, 15, 0, 0, Math.PI * 2);
  ctx.ellipse(w * 0.62, h * 0.92, 34, 15, 0, 0, Math.PI * 2);
  ctx.fill();

  // Sprout cap / leafy dome
  ctx.fillStyle = bodyGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h * 0.55);
  ctx.bezierCurveTo(w * 0.08, h * 0.36, w * 0.28, h * 0.22, w * 0.51, h * 0.23);
  ctx.bezierCurveTo(w * 0.78, h * 0.24, w * 0.92, h * 0.41, w * 0.86, h * 0.57);
  ctx.bezierCurveTo(w * 0.83, h * 0.66, w * 0.76, h * 0.71, w * 0.68, h * 0.72);
  ctx.bezierCurveTo(w * 0.60, h * 0.62, w * 0.54, h * 0.73, w * 0.46, h * 0.72);
  ctx.bezierCurveTo(w * 0.37, h * 0.71, w * 0.34, h * 0.62, w * 0.26, h * 0.69);
  ctx.bezierCurveTo(w * 0.18, h * 0.70, w * 0.15, h * 0.62, w * 0.14, h * 0.55);
  ctx.closePath();
  ctx.fill();

  // Leaf tendrils hanging down sides
  ctx.fillStyle = '#65A30D';
  const tendrils: [number, number, number, number, number][] = [
    [0.24, 0.62, 26, 62, 0.25],
    [0.37, 0.66, 24, 58, 0.08],
    [0.64, 0.65, 24, 58, -0.14],
    [0.78, 0.59, 24, 54, -0.32],
  ];
  for (const [rx, ry, rw, rh, rot] of tendrils) {
    ctx.save();
    ctx.translate(w * rx, h * ry);
    ctx.rotate(rot);
    ctx.beginPath();
    ctx.ellipse(0, 0, rw, rh, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Soft painterly highlight spots on dome
  ctx.fillStyle = 'rgba(217, 249, 157, 0.32)';
  ctx.beginPath();
  ctx.ellipse(w * 0.39, h * 0.33, 48, 28, -0.35, 0, Math.PI * 2);
  ctx.fill();

  // Expressive eyes
  ctx.fillStyle = '#1E293B';
  ctx.beginPath();
  ctx.ellipse(w * 0.41, h * 0.41, 20, 26, 0.12, 0, Math.PI * 2);
  ctx.ellipse(w * 0.64, h * 0.40, 19, 25, -0.12, 0, Math.PI * 2);
  ctx.fill();

  // Eye sparkles
  ctx.fillStyle = '#ECFCCB';
  ctx.beginPath();
  ctx.arc(w * 0.39, h * 0.395, 5.5, 0, Math.PI * 2);
  ctx.arc(w * 0.62, h * 0.385, 5.5, 0, Math.PI * 2);
  ctx.fill();

  // Cute tiny smile
  ctx.strokeStyle = '#1E293B';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(w * 0.525, h * 0.465, 16, 0.2, Math.PI - 0.2);
  ctx.stroke();

  // Subtle rosy cheeks
  ctx.fillStyle = 'rgba(251, 146, 60, 0.45)';
  ctx.beginPath();
  ctx.ellipse(w * 0.32, h * 0.47, 16, 10, 0, 0, Math.PI * 2);
  ctx.ellipse(w * 0.72, h * 0.46, 16, 10, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.restore();
}

/** Sample 2: Playful Astro Cat badge — distinct palette & ears/tail silhouette for multi-design sheets */
function drawAstroCat(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  // Curved tail sweeping out to the right
  ctx.strokeStyle = '#0F766E';
  ctx.lineWidth = 44;
  ctx.beginPath();
  ctx.moveTo(w * 0.68, h * 0.72);
  ctx.bezierCurveTo(w * 0.92, h * 0.74, w * 0.94, h * 0.48, w * 0.80, h * 0.42);
  ctx.stroke();

  ctx.strokeStyle = '#14B8A6';
  ctx.lineWidth = 26;
  ctx.stroke();

  // Suit torso
  const suitGrad = ctx.createLinearGradient(w * 0.2, h * 0.55, w * 0.8, h * 0.95);
  suitGrad.addColorStop(0, '#0EA5E9');
  suitGrad.addColorStop(1, '#1D4ED8');
  ctx.fillStyle = suitGrad;
  ctx.beginPath();
  ctx.moveTo(w * 0.24, h * 0.62);
  ctx.bezierCurveTo(w * 0.16, h * 0.74, w * 0.20, h * 0.91, w * 0.34, h * 0.93);
  ctx.lineTo(w * 0.66, h * 0.93);
  ctx.bezierCurveTo(w * 0.80, h * 0.91, w * 0.82, h * 0.74, w * 0.74, h * 0.62);
  ctx.closePath();
  ctx.fill();

  // Chest badge
  ctx.fillStyle = '#F59E0B';
  ctx.beginPath();
  ctx.roundRect(w * 0.40, h * 0.71, w * 0.20, h * 0.12, 14);
  ctx.fill();
  ctx.fillStyle = '#FEF3C7';
  ctx.beginPath();
  ctx.arc(w * 0.46, h * 0.77, 10, 0, Math.PI * 2);
  ctx.fill();

  // Helmet outer ring
  const helmetGrad = ctx.createRadialGradient(w * 0.42, h * 0.30, 20, w * 0.49, h * 0.39, 195);
  helmetGrad.addColorStop(0, '#38BDF8');
  helmetGrad.addColorStop(0.6, '#0284C7');
  helmetGrad.addColorStop(1, '#0F172A');

  ctx.fillStyle = helmetGrad;
  ctx.beginPath();
  ctx.arc(w * 0.49, h * 0.39, 178, 0, Math.PI * 2);
  ctx.fill();

  // Cat ears poking up cleanly
  ctx.fillStyle = '#EA580C';
  ctx.beginPath();
  ctx.moveTo(w * 0.24, h * 0.29);
  ctx.lineTo(w * 0.20, h * 0.08);
  ctx.lineTo(w * 0.40, h * 0.18);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(w * 0.74, h * 0.29);
  ctx.lineTo(w * 0.78, h * 0.08);
  ctx.lineTo(w * 0.58, h * 0.18);
  ctx.closePath();
  ctx.fill();

  // Inner ears
  ctx.fillStyle = '#FDBA74';
  ctx.beginPath();
  ctx.moveTo(w * 0.26, h * 0.25);
  ctx.lineTo(w * 0.24, h * 0.13);
  ctx.lineTo(w * 0.36, h * 0.19);
  ctx.closePath();
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(w * 0.72, h * 0.25);
  ctx.lineTo(w * 0.74, h * 0.13);
  ctx.lineTo(w * 0.62, h * 0.19);
  ctx.closePath();
  ctx.fill();

  // Cat head inside visor
  ctx.fillStyle = '#F97316';
  ctx.beginPath();
  ctx.ellipse(w * 0.49, h * 0.41, 116, 102, 0, 0, Math.PI * 2);
  ctx.fill();

  // Forehead stripes
  ctx.fillStyle = '#C2410C';
  ctx.beginPath();
  ctx.roundRect(w * 0.47, h * 0.26, 20, 38, 10);
  ctx.roundRect(w * 0.41, h * 0.28, 16, 28, 8);
  ctx.roundRect(w * 0.54, h * 0.28, 16, 28, 8);
  ctx.fill();

  // Eyes
  ctx.fillStyle = '#0F172A';
  ctx.beginPath();
  ctx.arc(w * 0.40, h * 0.40, 17, 0, Math.PI * 2);
  ctx.arc(w * 0.58, h * 0.40, 17, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(w * 0.39, h * 0.39, 6, 0, Math.PI * 2);
  ctx.arc(w * 0.57, h * 0.39, 6, 0, Math.PI * 2);
  ctx.fill();

  // Nose & whiskers
  ctx.fillStyle = '#FB7185';
  ctx.beginPath();
  ctx.moveTo(w * 0.49, h * 0.455);
  ctx.lineTo(w * 0.465, h * 0.432);
  ctx.lineTo(w * 0.515, h * 0.432);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(w * 0.49, h * 0.455);
  ctx.quadraticCurveTo(w * 0.46, h * 0.485, w * 0.43, h * 0.472);
  ctx.moveTo(w * 0.49, h * 0.455);
  ctx.quadraticCurveTo(w * 0.52, h * 0.485, w * 0.55, h * 0.472);
  ctx.stroke();

  // Visor specular arc
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(w * 0.49, h * 0.39, 148, -2.5, -1.65);
  ctx.stroke();

  ctx.restore();
}
