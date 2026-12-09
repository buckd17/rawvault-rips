import { HISTORY_LABELS } from "@/lib/rawvault/comps-book";
import { clip } from "@/lib/rawvault/format";
import type { MarketView, Subgrade } from "@/lib/rawvault/types";
import { looksLikeSlab } from "@/lib/rawvault/value-math";

export type AiRead = {
  identified: boolean;
  category: string;
  sport: string;
  player: string;
  setName: string;
  year: string;
  cardNumber: string;
  parallel: string;
  variant: string;
  rookie: boolean;
  confidence: number | null;
  subgrades: Subgrade[];
  psaEstimate: number | null;
  rawScore: number | null;
  psa10: number | null;
  psa9: number | null;
  psa8: number | null;
  defectNotes: string[];
  summary: string;
  market: MarketView | null;
  slab: boolean;
};

const SUB_KEYS = [
  ["centering", "Centering"],
  ["corners", "Corners"],
  ["edges", "Edges"],
  ["surface", "Surface"],
] as const;

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function score(v: unknown): number | null {
  const n = num(v);
  if (n == null) return null;
  return Math.min(10, Math.max(1, n));
}

function prob(v: unknown): number | null {
  const n = num(v);
  if (n == null) return null;
  return Math.min(1, Math.max(0, n));
}

function usdToCents(v: unknown): number | null {
  const n = num(v);
  if (n == null || n < 0 || n > 20_000_000) return null;
  return Math.round(n * 100);
}

export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through */
  }
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence?.[1]) {
    return JSON.parse(fence[1]);
  }
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
  throw new Error("The read did not return JSON.");
}

export function parseAi(raw: unknown): AiRead {
  const root = obj(raw);
  const identified = root.identified !== false && Boolean(clip(root.player, 80) || clip(root.setName, 80));
  const subSource = obj(root.subgrades);
  const subgrades: Subgrade[] = SUB_KEYS.map(([key, label]) => {
    const row = obj(subSource[key]);
    const s = score(row.score ?? root[key]);
    return {
      key,
      label,
      score: s ?? 0,
      note: clip(row.note, 180),
    };
  }).filter((row) => row.score > 0);

  const scored = subgrades.map((s) => s.score);
  const rawScore =
    score(root.rawScore) ??
    (scored.length ? Math.round((scored.reduce((a, b) => a + b, 0) / scored.length) * 10) / 10 : null);

  let p10 = prob(root.psa10Probability ?? root.psa10);
  let p9 = prob(root.psa9Probability ?? root.psa9);
  let p8 = prob(root.psa8Probability ?? root.psa8);
  if (p10 != null && p9 != null && p8 != null && p10 + p9 + p8 > 1) {
    const sum = p10 + p9 + p8;
    p10 /= sum;
    p9 /= sum;
    p8 /= sum;
  }

  const defects = Array.isArray(root.defectNotes)
    ? root.defectNotes.map((d) => clip(d, 180)).filter(Boolean).slice(0, 6)
    : [];
  if (root.printLines === true) defects.unshift("Print lines called on the read.");

  const marketRaw = obj(root.market);
  const rawMedian = usdToCents(marketRaw.rawMedian ?? marketRaw.raw);
  let market: MarketView | null = null;
  if (rawMedian != null && rawMedian > 0) {
    const low = usdToCents(marketRaw.rawLow ?? marketRaw.low) ?? rawMedian;
    const high = usdToCents(marketRaw.rawHigh ?? marketRaw.high) ?? rawMedian;
    const avg = usdToCents(marketRaw.rawAvg ?? marketRaw.avg) ?? rawMedian;
    const histIn = Array.isArray(marketRaw.history) ? marketRaw.history : [];
    const histCents = histIn
      .map((h) => (typeof h === "number" ? usdToCents(h) : usdToCents(obj(h).value ?? obj(h).v)))
      .filter((n): n is number => n != null);
    const history =
      histCents.length >= 2
        ? HISTORY_LABELS.map((label, i) => ({
            label,
            value: histCents[Math.min(i, histCents.length - 1)] ?? rawMedian,
          }))
        : HISTORY_LABELS.map((label) => ({ label, value: rawMedian }));
    market = {
      source: "model",
      note: clip(marketRaw.asOfNote, 240) || "Model band from public market knowledge. Not a live sold feed.",
      ladder: { raw: rawMedian, psa8: null, psa9: null, psa10: null },
      low,
      high,
      avg,
      history,
    };
  }

  const player = clip(root.player, 80);
  const setName = clip(root.setName, 80);
  const year = clip(root.year, 12);
  const cardNumber = clip(root.cardNumber, 24);
  const parallel = clip(root.parallel, 80);

  return {
    identified: identified && Boolean(player || setName),
    category: clip(root.category, 24) || "sports",
    sport: clip(root.sport, 32),
    player,
    setName,
    year,
    cardNumber,
    parallel,
    variant: clip(root.variant, 80),
    rookie: root.rookie === true,
    confidence: prob(root.confidence),
    subgrades,
    psaEstimate: (() => {
      const n = score(root.psaEstimate);
      return n == null ? null : Math.round(n);
    })(),
    rawScore,
    psa10: p10,
    psa9: p9,
    psa8: p8,
    defectNotes: defects,
    summary: clip(root.summary, 500) || (identified ? "" : "This does not look like a readable card."),
    market,
    slab: root.slab === true || looksLikeSlab(`${clip(root.summary, 500)} ${clip(root.variant, 80)} ${clip(root.parallel, 80)}`),
  };
}

export const VISION_PROMPT = `You identify sports cards and trading-card-game cards from photos and estimate what that exact card sells for raw.
Return ONLY a JSON object with this shape:
{
  "identified": boolean,
  "category": "sports" | "tcg",
  "sport": "baseball|basketball|football|hockey|soccer|pokemon|magic|yugioh|onepiece|lorcana|other",
  "player": string,
  "setName": string,
  "year": string,
  "cardNumber": string,
  "parallel": string,
  "variant": string,
  "rookie": boolean,
  "confidence": number,
  "slab": boolean,
  "summary": string,
  "market": {
    "rawMedian": number,
    "rawAvg": number,
    "rawLow": number,
    "rawHigh": number,
    "history": number[],
    "asOfNote": string
  }
}
Rules:
- If it is not a trading card, identified=false and explain in summary. Leave market numbers at 0.
- slab is true only when the photo shows a grading holder (a plastic slab). RawVault is for raw cards.
- Do not grade the card. Do not return PSA, BGS, or CGC scores or probabilities.
- Name the exact parallel you see. If unsure, say so in variant and lower confidence.
- Market numbers are an optional unsourced guess in USD for that raw card. Use 0 when you are not sure. They are not the displayed price.
- Do not invent sale IDs, dates, or specific completed listings.
- history is 8 raw-median USD points, oldest first, or an empty array if you will not guess a path.
- Read the back photo for the set number and copyright year when it is present.`;
