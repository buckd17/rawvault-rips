/** Continuous-scan dedupe. Same card held in frame must not bill again. */

export const HASH_BITS = 64;
export const DUPLICATE_DISTANCE = 10;
export const DUPLICATE_COOLDOWN_MS = 10_000;

export type SeenScan = {
  hash: string;
  at: number;
};

export type ScanDecision = {
  scan: boolean;
  reason: "new" | "duplicate" | "cooldown";
};

export function hamming(a: string, b: string): number {
  if (!a || !b || a.length !== b.length) return Number.POSITIVE_INFINITY;
  let bits = 0;
  for (let i = 0; i < a.length; i += 1) {
    const x = Number.parseInt(a[i] ?? "", 16) ^ Number.parseInt(b[i] ?? "", 16);
    if (!Number.isFinite(x)) return Number.POSITIVE_INFINITY;
    bits += bitCount(x);
  }
  return bits;
}

function bitCount(n: number): number {
  let x = n;
  let bits = 0;
  while (x) {
    bits += x & 1;
    x >>= 1;
  }
  return bits;
}

/**
 * 64-bit difference hash. `luma` is row-major, one byte per pixel.
 * Adjacent samples left-to-right over a 9×8 grid.
 */
export function dHash(luma: Uint8Array, width: number, height: number): string {
  if (width < 2 || height < 1 || luma.length < width * height) return "";
  const cols = 9;
  const rows = 8;
  const bits: number[] = [];
  const at = (cx: number, cy: number) => {
    const x = Math.min(width - 1, Math.max(0, Math.floor(((cx + 0.5) * width) / cols)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(((cy + 0.5) * height) / rows)));
    return luma[y * width + x] ?? 0;
  };
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < cols - 1; x += 1) {
      bits.push(at(x, y) < at(x + 1, y) ? 1 : 0);
    }
  }
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    const nibble = ((bits[i] ?? 0) << 3) | ((bits[i + 1] ?? 0) << 2) | ((bits[i + 2] ?? 0) << 1) | (bits[i + 3] ?? 0);
    hex += nibble.toString(16);
  }
  return hex;
}

export function nearestSeen(hash: string, recent: SeenScan[]): { item: SeenScan; distance: number } | null {
  let best: SeenScan | null = null;
  let distance = Number.POSITIVE_INFINITY;
  for (const item of recent) {
    const next = hamming(hash, item.hash);
    if (next < distance) {
      distance = next;
      best = item;
    }
  }
  return best ? { item: best, distance } : null;
}

/**
 * Auto scan skips a card that is still in frame, and a card that left and
 * came back inside the cooldown. A different image (a new card dropping
 * out of a slider) scans immediately. `bypass` is the manual rescan.
 */
export function shouldScan(input: {
  now: number;
  hash: string;
  recent: SeenScan[];
  frameWasEmpty: boolean;
  bypass?: boolean;
}): ScanDecision {
  if (input.bypass) return { scan: true, reason: "new" };
  if (!input.hash) return { scan: true, reason: "new" };
  const near = nearestSeen(input.hash, input.recent);
  if (!near || near.distance > DUPLICATE_DISTANCE) return { scan: true, reason: "new" };
  if (!input.frameWasEmpty) return { scan: false, reason: "duplicate" };
  if (input.now - near.item.at < DUPLICATE_COOLDOWN_MS) return { scan: false, reason: "cooldown" };
  return { scan: true, reason: "new" };
}

export function rememberSeen(recent: SeenScan[], hash: string, at: number, keep = 12): SeenScan[] {
  if (!hash) return recent;
  const next = recent.filter((row) => hamming(row.hash, hash) > DUPLICATE_DISTANCE);
  next.push({ hash, at });
  return next.slice(-keep);
}
