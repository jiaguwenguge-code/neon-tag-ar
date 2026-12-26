export interface VisionTargetBox {
  /** Normalized left edge (0..1) */
  x: number;
  /** Normalized top edge (0..1) */
  y: number;
  /** Normalized width (0..1) */
  w: number;
  /** Normalized height (0..1) */
  h: number;
}

export interface VisionResult {
  /** Reticle target likelihood from 0..1 */
  confidence: number;
  /** Whether meaningful motion was detected near the center reticle */
  hasMotion: boolean;
  /** Local silhouette/edge contrast score (0..1) */
  contrast: number;
  /** Optional bounding box around the strongest local target silhouette (normalized 0..1) */
  targetBox: VisionTargetBox | null;
  /** Processing path used (always 100% local on device) */
  mode: 'local-silhouette' | 'demo';
}

const FRAME_W = 160;
const FRAME_H = 90;
const GRID_COLS = 16;
const GRID_ROWS = 9;
const CELL_W = FRAME_W / GRID_COLS; // 10
const CELL_H = FRAME_H / GRID_ROWS; // 10

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * 100% local in-browser reticle target tracker.
 * Runs exclusively on an offscreen 160x90 canvas — zero camera frames ever leave the device.
 */
export class LocalVisionTracker {
  private readonly width = FRAME_W;
  private readonly height = FRAME_H;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;

  private prevLuma: Float32Array;
  private prevR: Uint8ClampedArray;
  private prevG: Uint8ClampedArray;
  private prevB: Uint8ClampedArray;
  private hasPrevFrame = false;

  private smoothConfidence = 0;
  private smoothContrast = 0;
  private lastResult: VisionResult = {
    confidence: 0,
    hasMotion: false,
    contrast: 0,
    targetBox: null,
    mode: 'demo',
  };
  private lastAnalyzeAt = 0;
  private minIntervalMs: number;
  private demoPhase = 0;

  constructor(minIntervalMs = 66) {
    this.minIntervalMs = minIntervalMs;
    const pixelCount = this.width * this.height;
    this.prevLuma = new Float32Array(pixelCount);
    this.prevR = new Uint8ClampedArray(pixelCount);
    this.prevG = new Uint8ClampedArray(pixelCount);
    this.prevB = new Uint8ClampedArray(pixelCount);

    if (typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.canvas.width = this.width;
      this.canvas.height = this.height;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
  }

  public analyzeFrame(videoEl: HTMLVideoElement | null): VisionResult {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastAnalyzeAt < this.minIntervalMs && this.lastAnalyzeAt > 0) {
      return this.lastResult;
    }
    this.lastAnalyzeAt = now;

    if (
      !videoEl ||
      !this.ctx ||
      !this.canvas ||
      videoEl.readyState < 2 ||
      videoEl.videoWidth === 0 ||
      videoEl.videoHeight === 0
    ) {
      this.hasPrevFrame = false;
      this.lastResult = this.buildDemoResult(now);
      return this.lastResult;
    }

    let imageData: ImageData;
    try {
      this.ctx.drawImage(videoEl, 0, 0, this.width, this.height);
      imageData = this.ctx.getImageData(0, 0, this.width, this.height);
    } catch {
      this.hasPrevFrame = false;
      this.lastResult = this.buildDemoResult(now);
      return this.lastResult;
    }

    const data = imageData.data;
    const w = this.width;
    const h = this.height;

    // Reticle core box (central ~22% width, ~35% height) and surrounding reference ring
    const cx0 = Math.floor(w * 0.39);
    const cx1 = Math.floor(w * 0.61);
    const cy0 = Math.floor(h * 0.31);
    const cy1 = Math.floor(h * 0.69);

    const rx0 = Math.floor(w * 0.22);
    const rx1 = Math.floor(w * 0.78);
    const ry0 = Math.floor(h * 0.14);
    const ry1 = Math.floor(h * 0.86);

    const curLuma = new Float32Array(w * h);

    // Accumulators for inner box vs outer ring
    let inCount = 0;
    let ringCount = 0;

    let inMotionSum = 0;
    let ringMotionSum = 0;

    let inCb = 0;
    let inCr = 0;
    let ringCb = 0;
    let ringCr = 0;

    let inLumaSum = 0;
    let inLumaSqSum = 0;
    let ringLumaSum = 0;

    let skinOrVividCount = 0;

    // Per-cell saliency map for bounding box extraction
    const cellScore = new Float32Array(GRID_COLS * GRID_ROWS);
    const cellCount = new Uint16Array(GRID_COLS * GRID_ROWS);

    for (let y = 0; y < h; y++) {
      const rowOffset = y * w;
      const inY = y >= cy0 && y <= cy1;
      const ringY = y >= ry0 && y <= ry1;
      const gy = Math.min(GRID_ROWS - 1, Math.floor(y / CELL_H));

      for (let x = 0; x < w; x++) {
        const idx = rowOffset + x;
        const p = idx * 4;
        const r = data[p];
        const g = data[p + 1];
        const b = data[p + 2];

        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
        const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
        curLuma[idx] = luma;

        let motion = 0;
        if (this.hasPrevFrame) {
          const dl = Math.abs(luma - this.prevLuma[idx]);
          const dc = (Math.abs(r - this.prevR[idx]) + Math.abs(g - this.prevG[idx]) + Math.abs(b - this.prevB[idx])) / 3;
          motion = Math.max(dl, dc * 0.9);
        }

        const inBox = inY && x >= cx0 && x <= cx1;
        const inOuterRing = !inBox && ringY && x >= rx0 && x <= rx1;

        if (inBox) {
          inCount++;
          inMotionSum += motion;
          inCb += cb;
          inCr += cr;
          inLumaSum += luma;
          inLumaSqSum += luma * luma;

          // Broad skin tone or vivid clothing chroma signal (for people/jerseys in room)
          const isSkinTone = cb >= 77 && cb <= 127 && cr >= 133 && cr <= 173 && luma > 40 && luma < 235;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 15 ? (maxC - minC) / maxC : 0;
          if (isSkinTone || sat > 0.36) {
            skinOrVividCount++;
          }
        } else if (inOuterRing) {
          ringCount++;
          ringMotionSum += motion;
          ringCb += cb;
          ringCr += cr;
          ringLumaSum += luma;
        }

        // Accumulate motion saliency into grid
        if (this.hasPrevFrame && motion > 10) {
          const gx = Math.min(GRID_COLS - 1, Math.floor(x / CELL_W));
          const gi = gy * GRID_COLS + gx;
          cellScore[gi] += Math.min(1, (motion - 8) / 36);
          cellCount[gi]++;
        }

        this.prevLuma[idx] = luma;
        this.prevR[idx] = r;
        this.prevG[idx] = g;
        this.prevB[idx] = b;
      }
    }

    this.hasPrevFrame = true;

    // Pass 2: Sobel-like edge magnitude inside reticle vs surrounding ring
    let inEdgeSum = 0;
    let ringEdgeSum = 0;
    let inEdgeCount = 0;
    let ringEdgeCount = 0;

    for (let y = ry0; y < ry1; y++) {
      if (y <= 0 || y >= h - 1) continue;
      const gy = Math.min(GRID_ROWS - 1, Math.floor(y / CELL_H));
      for (let x = rx0; x < rx1; x++) {
        if (x <= 0 || x >= w - 1) continue;
        const idx = y * w + x;
        const gxVal = Math.abs(curLuma[idx + 1] - curLuma[idx - 1]);
        const gyVal = Math.abs(curLuma[idx + w] - curLuma[idx - w]);
        const edge = gxVal + gyVal;

        const inBox = x >= cx0 && x <= cx1 && y >= cy0 && y <= cy1;
        if (inBox) {
          inEdgeSum += edge;
          inEdgeCount++;
        } else {
          ringEdgeSum += edge;
          ringEdgeCount++;
        }

        if (edge > 28) {
          const gx = Math.min(GRID_COLS - 1, Math.floor(x / CELL_W));
          const gi = gy * GRID_COLS + gx;
          cellScore[gi] += Math.min(0.65, (edge - 24) / 140);
          cellCount[gi]++;
        }
      }
    }

    // Feature 1: Relative motion near reticle
    const meanInMotion = inCount > 0 ? inMotionSum / inCount : 0;
    const meanRingMotion = ringCount > 0 ? ringMotionSum / ringCount : 0;
    const motionScore = clamp01(meanInMotion / 18 + Math.max(0, meanInMotion - meanRingMotion * 0.7) / 16);
    const hasMotion = meanInMotion > 4.2 || meanInMotion - meanRingMotion > 3.0;

    // Feature 2: Local silhouette / edge contrast & luminance variance
    const meanInEdge = inEdgeCount > 0 ? inEdgeSum / inEdgeCount : 0;
    const meanRingEdge = ringEdgeCount > 0 ? ringEdgeSum / ringEdgeCount : 0;
    const meanInLuma = inCount > 0 ? inLumaSum / inCount : 0;
    const meanRingLuma = ringCount > 0 ? ringLumaSum / ringCount : 0;
    const variance = inCount > 0 ? Math.max(0, inLumaSqSum / inCount - meanInLuma * meanInLuma) : 0;
    const stdDev = Math.sqrt(variance);
    const edgeDiff = Math.max(0, meanInEdge - meanRingEdge * 0.65);
    const lumaSep = Math.abs(meanInLuma - meanRingLuma) / 68;
    const contrast = clamp01((meanInEdge / 42) * 0.45 + (edgeDiff / 24) * 0.3 + (stdDev / 62) * 0.25);

    // Feature 3: Skin / vivid clothing chroma separation against surrounding ring
    const avgInCb = inCount > 0 ? inCb / inCount : 128;
    const avgInCr = inCount > 0 ? inCr / inCount : 128;
    const avgRingCb = ringCount > 0 ? ringCb / ringCount : 128;
    const avgRingCr = ringCount > 0 ? ringCr / ringCount : 128;
    const chromaDist = Math.hypot(avgInCb - avgRingCb, avgInCr - avgRingCr);
    const skinVividRatio = inCount > 0 ? skinOrVividCount / inCount : 0;
    const chromaScore = clamp01((chromaDist / 22) * 0.62 + skinVividRatio * 0.55 + lumaSep * 0.2);

    // Weighted fusion
    const rawConfidence = clamp01(motionScore * 0.36 + contrast * 0.34 + chromaScore * 0.3);

    // Smooth temporal EMA (snappy rise, gentle fall)
    const alphaRise = 0.42;
    const alphaFall = 0.22;
    this.smoothConfidence +=
      (rawConfidence - this.smoothConfidence) * (rawConfidence > this.smoothConfidence ? alphaRise : alphaFall);
    this.smoothContrast += (contrast - this.smoothContrast) * 0.3;

    // Extract salient target bounding box near reticle when confidence is sufficient
    let targetBox: VisionTargetBox | null = null;
    if (this.smoothConfidence > 0.26) {
      let minGx = GRID_COLS;
      let maxGx = -1;
      let minGy = GRID_ROWS;
      let maxGy = -1;

      const avgCellBias = 0.22;
      for (let gy = 1; gy < GRID_ROWS - 1; gy++) {
        for (let gx = 2; gx < GRID_COLS - 2; gx++) {
          const gi = gy * GRID_COLS + gx;
          // Give gentle spatial priority to cells near the center reticle
          const distFromCenter = Math.hypot((gx + 0.5) / GRID_COLS - 0.5, (gy + 0.5) / GRID_ROWS - 0.5);
          const centerWeight = 1.25 - distFromCenter;
          const score = (cellScore[gi] / Math.max(1, CELL_W * CELL_H * 0.25)) * centerWeight;
          if (score > avgCellBias) {
            if (gx < minGx) minGx = gx;
            if (gx > maxGx) maxGx = gx;
            if (gy < minGy) minGy = gy;
            if (gy > maxGy) maxGy = gy;
          }
        }
      }

      if (maxGx >= minGx && maxGy >= minGy) {
        const x = clamp01(minGx / GRID_COLS);
        const y = clamp01(minGy / GRID_ROWS);
        const bw = clamp01((maxGx - minGx + 1) / GRID_COLS);
        const bh = clamp01((maxGy - minGy + 1) / GRID_ROWS);
        targetBox = { x, y, w: Math.max(0.1, bw), h: Math.max(0.14, bh) };
      } else {
        targetBox = { x: 0.38, y: 0.3, w: 0.24, h: 0.4 };
      }
    }

    this.lastResult = {
      confidence: Number(this.smoothConfidence.toFixed(3)),
      hasMotion,
      contrast: Number(this.smoothContrast.toFixed(3)),
      targetBox,
      mode: 'local-silhouette',
    };
    return this.lastResult;
  }

  private buildDemoResult(now: number): VisionResult {
    this.demoPhase = (now * 0.0012) % (Math.PI * 2);
    const wave = 0.5 + 0.5 * Math.sin(this.demoPhase);
    const confidence = Number((0.46 + wave * 0.34).toFixed(3));
    const contrast = Number((0.52 + 0.2 * Math.cos(this.demoPhase * 1.4)).toFixed(3));
    return {
      confidence,
      hasMotion: wave > 0.35,
      contrast,
      targetBox: {
        x: 0.39 + Math.sin(this.demoPhase * 0.7) * 0.02,
        y: 0.3 + Math.cos(this.demoPhase * 0.9) * 0.015,
        w: 0.22,
        h: 0.38,
      },
      mode: 'demo',
    };
  }

  public reset(): void {
    this.hasPrevFrame = false;
    this.smoothConfidence = 0;
    this.smoothContrast = 0;
    this.lastAnalyzeAt = 0;
    this.prevLuma.fill(0);
    this.prevR.fill(0);
    this.prevG.fill(0);
    this.prevB.fill(0);
  }

  public dispose(): void {
    this.reset();
    this.ctx = null;
    this.canvas = null;
  }
}
