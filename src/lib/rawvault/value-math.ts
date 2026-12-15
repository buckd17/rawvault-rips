/** Pure identity, graded-listing, and comp-band helpers. No network. */

export type CardIdentity = {
  game: string;
  year: string;
  setName: string;
  player: string;
  number: string;
  parallel: string;
  /** Fine desk from the scanner. Empty keeps the legacy sport/category route. */
  category?: string;
  /** Printed language: en, ja, zh, ko. */
  language?: string;
};

export type MatchConfidence = "high" | "medium" | "low";

export const RAW_CONDITIONS = [
  { id: "raw", label: "Raw (unspecified)" },
  { id: "nm", label: "Near mint" },
  { id: "lp", label: "Lightly played" },
  { id: "mp", label: "Moderately played" },
  { id: "hp", label: "Heavily played" },
  { id: "dmg", label: "Damaged" },
] as const;

export function conditionLabel(id: string): string {
  return RAW_CONDITIONS.find((row) => row.id === id)?.label ?? "Raw (unspecified)";
}

export function isRawCondition(id: string): boolean {
  return RAW_CONDITIONS.some((row) => row.id === id);
}

export function norm(raw: string): string {
  return raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normKeyPart(raw: string): string {
  return raw
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

export function normYear(raw: string): string {
  const match = raw.match(/(?:19|20)\d{2}/);
  return match ? match[0] : normKeyPart(raw);
}

export function normNumber(raw: string): string {
  return normKeyPart(raw).replace(/^0+(?=\d)/, "");
}

export function normParallel(raw: string): string {
  const key = normKeyPart(raw);
  if (!key || key === "base" || key === "raw" || key === "unlimited") return "";
  return key;
}

/** Grade is intentionally ignored. Condition is a label, not part of the key. */
export function normalizeIdentity(card: CardIdentity): string {
  return [
    normKeyPart(card.game),
    normYear(card.year),
    normKeyPart(card.setName),
    normKeyPart(card.player),
    normNumber(card.number),
    normParallel(card.parallel),
  ].join("|");
}

export function tokenOverlap(a: string, b: string): number {
  const left = new Set(norm(a).split(" ").filter((token) => token.length > 1 && token !== "the"));
  const right = new Set(norm(b).split(" ").filter((token) => token.length > 1 && token !== "the"));
  if (left.size === 0 || right.size === 0) return 0;
  let hit = 0;
  for (const token of left) if (right.has(token)) hit += 1;
  return hit / left.size;
}

export function matchConfidence(
  query: CardIdentity,
  candidate: { name: string; setName: string; number: string; year: string },
): { confidence: MatchConfidence; numberMatched: boolean; score: number } {
  const qNum = normNumber(query.number);
  const cNum = normNumber(candidate.number);
  const numberMatched = Boolean(qNum && cNum && qNum === cNum);
  const nameScore = Math.max(tokenOverlap(query.player, candidate.name), tokenOverlap(candidate.name, query.player));
  const setScore = Math.max(tokenOverlap(query.setName, candidate.setName), tokenOverlap(candidate.setName, query.setName));
  const qYear = normYear(query.year);
  const cYear = normYear(candidate.year);
  const yearMatched = Boolean(qYear && cYear && qYear === cYear);
  let score = nameScore * 0.5 + setScore * 0.3;
  if (numberMatched) score += 0.35;
  if (yearMatched) score += 0.15;
  let confidence: MatchConfidence = "low";
  if (numberMatched && nameScore >= 0.6 && (setScore >= 0.4 || yearMatched)) confidence = "high";
  else if ((numberMatched && nameScore >= 0.4) || (nameScore >= 0.75 && setScore >= 0.5)) confidence = "medium";
  return { confidence, numberMatched, score };
}

/** A low-confidence hit is never treated as fact. */
export function acceptMatch(confidence: MatchConfidence, numberMatched: boolean): boolean {
  if (confidence === "high") return true;
  return confidence === "medium" && numberMatched;
}

const GRADED_TITLE =
  /\b(psa|bgs|sgc|cgc|csg|bvg|bccg|beckett)\b|\bgraded\b|\bslabs?\b|\bgem\s*m(?:t|int)\b|\bpristine\b|\bblack\s*label\b|\bmint\s*(?:10|9(?:\.5)?)\b|\b(?:10|9\.5|9|8\.5)\s*(?:psa|bgs|sgc|cgc)\b|\b(?:psa|bgs|sgc|cgc|csg)\s*#?\s*(?:10|9\.5|9|8\.5|8|7|6|5)\b/i;

/** True when an eBay title is a graded or slabbed listing. Bare card numbers like "#10" stay. */
export function isGradedListingTitle(title: string): boolean {
  return GRADED_TITLE.test(title);
}

/** Explicit slab language from a vision summary. A bare "raw" mention is not a slab. */
export function looksLikeSlab(text: string): boolean {
  return /\b(psa|bgs|sgc|cgc|beckett)\s*(slab|holder|case|capsule)\b|\bgraded\s+slab\b|\bin a (?:slab|grading holder)\b/i.test(
    text,
  );
}

export function catalogFamily(sport: string, category: string): "pokemon" | "magic" | "cards" {
  const blob = norm(`${sport} ${category}`);
  if (blob.includes("pokemon")) return "pokemon";
  if (blob.includes("magic")) return "magic";
  return "cards";
}

function quantile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0] ?? 0;
  const idx = p * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo] ?? 0;
  const weight = idx - lo;
  return (sorted[lo] ?? 0) * (1 - weight) + (sorted[hi] ?? 0) * weight;
}

/**
 * Keep mask aligned to the input. Non-positive prices drop.
 * With 4 or more positive prices, values outside 1.5×IQR drop.
 * Fewer than 4 positive prices are kept (IQR is not stable).
 */
export function keepMask(cents: number[]): boolean[] {
  const mask = cents.map((n) => Number.isFinite(n) && n > 0);
  const positive = cents.map((n, i) => (mask[i] ? i : -1)).filter((i) => i >= 0);
  if (positive.length >= 4) {
    const sorted = positive.map((i) => cents[i] ?? 0).sort((a, b) => a - b);
    const q1 = quantile(sorted, 0.25);
    const q3 = quantile(sorted, 0.75);
    const iqr = q3 - q1;
    const lo = q1 - 1.5 * iqr;
    const hi = q3 + 1.5 * iqr;
    for (const i of positive) {
      const value = cents[i] ?? 0;
      if (value < lo || value > hi) mask[i] = false;
    }
  }
  return mask;
}

export function summarizeCents(cents: number[]): {
  low: number;
  avg: number;
  high: number;
  count: number;
  dropped: number;
} | null {
  const mask = keepMask(cents);
  const kept = cents.filter((_, i) => mask[i]);
  if (kept.length === 0) return null;
  const low = Math.min(...kept);
  const high = Math.max(...kept);
  const avg = Math.round(kept.reduce((sum, value) => sum + value, 0) / kept.length);
  return { low, avg, high, count: kept.length, dropped: cents.length - kept.length };
}

/** Dollar figure safe to show as the price. Model guesses are not a price. */
export function sourcedRawCents(
  market: {
    source?: string;
    compCount?: number;
    avg?: number | null;
    ladder?: { raw?: number | null };
  } | null | undefined,
): number | null {
  if (!market || market.source !== "sourced") return null;
  if ((market.compCount ?? 0) <= 0) return null;
  const cents = market.avg ?? market.ladder?.raw ?? null;
  if (cents == null || !Number.isFinite(cents) || cents <= 0) return null;
  return Math.round(cents);
}
