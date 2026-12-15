/** Guide-frame card check, perspective warp, and binder split. Pure pixel math. */

export const STILL_MAD = 8;
export const STEADY_FRAMES = 4;
export const EMPTY_FRAMES = 3;
export const FILL_RATIO = 0.55;

export type Point = { x: number; y: number };
export type Quad = [Point, Point, Point, Point];
export type Rect = { x: number; y: number; w: number; h: number };

export function lumaOf(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  const n = Math.min(out.length, Math.floor(rgba.length / 4));
  for (let i = 0; i < n; i += 1) {
    const o = i * 4;
    out[i] = ((rgba[o] ?? 0) * 0.299 + (rgba[o + 1] ?? 0) * 0.587 + (rgba[o + 2] ?? 0) * 0.114) | 0;
  }
  return out;
}

export function meanAbsDiff(a: Uint8Array, b: Uint8Array): number {
  if (a.length === 0 || a.length !== b.length) return Number.POSITIVE_INFINITY;
  let sum = 0;
  for (let i = 0; i < a.length; i += 1) sum += Math.abs((a[i] ?? 0) - (b[i] ?? 0));
  return sum / a.length;
}

export function nextSteady(prev: number, mad: number, stillAt = STILL_MAD): number {
  return mad <= stillAt ? prev + 1 : 0;
}

export function lumaVariance(luma: Uint8Array): number {
  if (luma.length === 0) return 0;
  let sum = 0;
  for (const value of luma) sum += value;
  const mean = sum / luma.length;
  let acc = 0;
  for (const value of luma) {
    const d = value - mean;
    acc += d * d;
  }
  return acc / luma.length;
}

export function sobelMag(luma: Uint8Array, width: number, height: number): Float32Array {
  const mag = new Float32Array(width * height);
  if (width < 3 || height < 3) return mag;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      const gx =
        -(luma[i - width - 1] ?? 0) +
        (luma[i - width + 1] ?? 0) -
        2 * (luma[i - 1] ?? 0) +
        2 * (luma[i + 1] ?? 0) -
        (luma[i + width - 1] ?? 0) +
        (luma[i + width + 1] ?? 0);
      const gy =
        -(luma[i - width - 1] ?? 0) -
        2 * (luma[i - width] ?? 0) -
        (luma[i - width + 1] ?? 0) +
        (luma[i + width - 1] ?? 0) +
        2 * (luma[i + width] ?? 0) +
        (luma[i + width + 1] ?? 0);
      mag[i] = Math.hypot(gx, gy);
    }
  }
  return mag;
}

/** True when a card-sized edge box fills the guide and the crop is not a flat field. */
export function cardPresent(luma: Uint8Array, width: number, height: number): boolean {
  if (lumaVariance(luma) < 180) return false;
  return quadFromLuma(luma, width, height) != null;
}

export function quadFromLuma(luma: Uint8Array, width: number, height: number): Quad | null {
  if (width < 8 || height < 8 || luma.length < width * height) return null;
  const mag = sobelMag(luma, width, height);
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;
  let count = 0;
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      if ((mag[y * width + x] ?? 0) < 90) continue;
      count += 1;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  if (count < 12) return null;
  const bw = maxX - minX;
  const bh = maxY - minY;
  if (bw < width * FILL_RATIO || bh < height * FILL_RATIO) return null;
  const win = Math.max(2, Math.round(Math.min(width, height) * 0.12));
  const corner = (cx: number, cy: number): Point => {
    let best: Point = { x: cx, y: cy };
    let bestScore = -1;
    const x0 = Math.max(1, cx - win);
    const x1 = Math.min(width - 2, cx + win);
    const y0 = Math.max(1, cy - win);
    const y1 = Math.min(height - 2, cy + win);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const edge = mag[y * width + x] ?? 0;
        if (edge < 70) continue;
        const score = edge - (Math.abs(x - cx) + Math.abs(y - cy)) * 0.2;
        if (score > bestScore) {
          bestScore = score;
          best = { x, y };
        }
      }
    }
    return best;
  };
  return [corner(minX, minY), corner(maxX, minY), corner(maxX, maxY), corner(minX, maxY)];
}

/** Maps the `from` quad onto the `to` quad. Eight coefficients, last implied as 1. */
export function homography(from: Quad, to: Quad): number[] | null {
  const matrix: number[][] = [];
  const rhs: number[] = [];
  for (let i = 0; i < 4; i += 1) {
    const x = from[i].x;
    const y = from[i].y;
    const u = to[i].x;
    const v = to[i].y;
    matrix.push([x, y, 1, 0, 0, 0, -u * x, -u * y]);
    rhs.push(u);
    matrix.push([0, 0, 0, x, y, 1, -v * x, -v * y]);
    rhs.push(v);
  }
  return solve(matrix, rhs);
}

export function applyH(h: number[], x: number, y: number): Point {
  const den = h[6] * x + h[7] * y + 1;
  if (!Number.isFinite(den) || Math.abs(den) < 1e-8) return { x: 0, y: 0 };
  return {
    x: (h[0] * x + h[1] * y + h[2]) / den,
    y: (h[3] * x + h[4] * y + h[5]) / den,
  };
}

function solve(rows: number[][], rhs: number[]): number[] | null {
  const n = rhs.length;
  const m = rows.map((row, i) => [...row, rhs[i] ?? 0]);
  for (let col = 0; col < n; col += 1) {
    let pivot = col;
    for (let r = col + 1; r < n; r += 1) {
      if (Math.abs(m[r]?.[col] ?? 0) > Math.abs(m[pivot]?.[col] ?? 0)) pivot = r;
    }
    if (Math.abs(m[pivot]?.[col] ?? 0) < 1e-9) return null;
    if (pivot !== col) {
      const swap = m[col];
      m[col] = m[pivot] ?? [];
      m[pivot] = swap ?? [];
    }
    const div = m[col]?.[col] ?? 1;
    for (let c = col; c <= n; c += 1) {
      const row = m[col];
      if (row) row[c] = (row[c] ?? 0) / div;
    }
    for (let r = 0; r < n; r += 1) {
      if (r === col) continue;
      const factor = m[r]?.[col] ?? 0;
      for (let c = col; c <= n; c += 1) {
        const row = m[r];
        if (row) row[c] = (row[c] ?? 0) - factor * (m[col]?.[c] ?? 0);
      }
    }
  }
  return m.map((row) => row[n] ?? 0);
}

/** Inverse-sample `quad` (tl, tr, br, bl) into a straight card. */
export function warpRgba(
  src: Uint8ClampedArray,
  sw: number,
  sh: number,
  quad: Quad,
  dw: number,
  dh: number,
): Uint8ClampedArray | null {
  if (dw < 2 || dh < 2 || sw < 2 || sh < 2) return null;
  const dest: Quad = [
    { x: 0, y: 0 },
    { x: dw - 1, y: 0 },
    { x: dw - 1, y: dh - 1 },
    { x: 0, y: dh - 1 },
  ];
  const h = homography(dest, quad);
  if (!h) return null;
  const out = new Uint8ClampedArray(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    for (let x = 0; x < dw; x += 1) {
      const p = applyH(h, x, y);
      const sx = Math.round(p.x);
      const sy = Math.round(p.y);
      if (sx < 0 || sy < 0 || sx >= sw || sy >= sh) continue;
      const di = (y * dw + x) * 4;
      const si = (sy * sw + sx) * 4;
      out[di] = src[si] ?? 0;
      out[di + 1] = src[si + 1] ?? 0;
      out[di + 2] = src[si + 2] ?? 0;
      out[di + 3] = src[si + 3] ?? 255;
    }
  }
  return out;
}

/**
 * Map a guide rect drawn on an object-cover video back into video pixels.
 * `guide` is in the same coordinate space as the view (the video element box).
 */
export function coverMap(videoW: number, videoH: number, viewW: number, viewH: number, guide: Rect): Rect {
  const scale = Math.max(viewW / videoW, viewH / videoH);
  const displayedW = videoW * scale;
  const displayedH = videoH * scale;
  const offsetX = (displayedW - viewW) / 2;
  const offsetY = (displayedH - viewH) / 2;
  return {
    x: (guide.x + offsetX) / scale,
    y: (guide.y + offsetY) / scale,
    w: guide.w / scale,
    h: guide.h / scale,
  };
}

function smooth(values: Float64Array, radius: number): Float64Array {
  const out = new Float64Array(values.length);
  for (let i = 0; i < values.length; i += 1) {
    let sum = 0;
    let n = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const j = i + k;
      if (j < 0 || j >= values.length) continue;
      sum += values[j] ?? 0;
      n += 1;
    }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

function gutters(values: Float64Array, minGap: number): number[] {
  if (values.length < 8) return [];
  const radius = Math.max(2, Math.round(values.length * 0.03));
  const smoothed = smooth(values, radius);
  const sorted = Array.from(smoothed).sort((a, b) => a - b);
  const positive = sorted.filter((value) => value > 0);
  if (positive.length < 8) return [];
  const ref = positive[Math.floor(positive.length * 0.45)] ?? 0;
  if (ref <= 0) return [];
  const low = ref * 0.4;
  const edge = Math.round(values.length * 0.08);
  const minRun = Math.max(3, Math.round(values.length * 0.03));
  const found: number[] = [];
  let i = edge;
  while (i < smoothed.length - edge) {
    if ((smoothed[i] ?? 0) < low) {
      let j = i;
      while (j < smoothed.length - edge && (smoothed[j] ?? 0) < low) j += 1;
      if (j - i >= minRun) {
        const mid = Math.round((i + j) / 2);
        const prev = found[found.length - 1];
        if (prev == null || mid - prev >= minGap) found.push(mid);
      }
      i = j;
    } else {
      i += 1;
    }
  }
  return found;
}

function columnEnergy(luma: Uint8Array, width: number, height: number): Float64Array {
  const col = new Float64Array(width);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      col[x] +=
        Math.abs((luma[i + 1] ?? 0) - (luma[i - 1] ?? 0)) + Math.abs((luma[i + width] ?? 0) - (luma[i - width] ?? 0));
    }
  }
  return col;
}

function rowEnergy(luma: Uint8Array, width: number, height: number): Float64Array {
  const row = new Float64Array(height);
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = y * width + x;
      row[y] +=
        Math.abs((luma[i + 1] ?? 0) - (luma[i - 1] ?? 0)) + Math.abs((luma[i + width] ?? 0) - (luma[i - width] ?? 0));
    }
  }
  return row;
}

function regionVariance(luma: Uint8Array, width: number, rect: Rect): number {
  const x0 = Math.max(0, Math.floor(rect.x));
  const y0 = Math.max(0, Math.floor(rect.y));
  const x1 = Math.min(width, Math.ceil(rect.x + rect.w));
  const y1 = Math.min(Math.floor(luma.length / width), Math.ceil(rect.y + rect.h));
  let sum = 0;
  let n = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      sum += luma[y * width + x] ?? 0;
      n += 1;
    }
  }
  if (!n) return 0;
  const mean = sum / n;
  let acc = 0;
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const d = (luma[y * width + x] ?? 0) - mean;
      acc += d * d;
    }
  }
  return acc / n;
}

/**
 * Split a binder photo into card cells, at most 9, reading order.
 * Gutters are the dark quiet bands between cards. A single card with no
 * gutter comes back as one cell when it is portrait. A blank frame comes back empty.
 */
export function binderCells(luma: Uint8Array, width: number, height: number): Rect[] {
  if (width < 16 || height < 16 || luma.length < width * height) return [];
  const vx = gutters(columnEnergy(luma, width, height), Math.round(width * 0.16));
  const hy = gutters(rowEnergy(luma, width, height), Math.round(height * 0.16));
  const xs = [0, ...vx, width];
  const ys = [0, ...hy, height];
  const cells: Rect[] = [];
  for (let yi = 0; yi < ys.length - 1; yi += 1) {
    for (let xi = 0; xi < xs.length - 1; xi += 1) {
      const x = xs[xi] ?? 0;
      const y = ys[yi] ?? 0;
      const w = (xs[xi + 1] ?? width) - x;
      const h = (ys[yi + 1] ?? height) - y;
      const padX = Math.round(w * 0.04);
      const padY = Math.round(h * 0.04);
      const rect = { x: x + padX, y: y + padY, w: w - padX * 2, h: h - padY * 2 };
      if (rect.w < 8 || rect.h < 8) continue;
      const aspect = rect.w / rect.h;
      if (aspect < 0.5 || aspect > 0.95) continue;
      if (regionVariance(luma, width, rect) < 80) continue;
      cells.push(rect);
    }
  }
  cells.sort((a, b) => a.y - b.y || a.x - b.x);
  return cells.slice(0, 9);
}
