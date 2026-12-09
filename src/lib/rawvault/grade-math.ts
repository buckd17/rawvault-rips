export type GradeInput = {
  rawCents: number;
  psa8: number;
  psa9: number;
  psa10: number;
  p10: number | null;
  p9: number | null;
  p8: number | null;
  feeCents: number;
  shipCents: number;
};

export type GradeVerdict = "submit" | "thin" | "raw";

export type GradeReport = {
  fees: number;
  net10: number;
  net9: number;
  net8: number;
  expectedGross: number | null;
  expectedNet: number | null;
  edge: number | null;
  verdict: GradeVerdict;
  line: string;
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function gradeReport(input: GradeInput): GradeReport {
  const fees = Math.max(0, input.feeCents) + Math.max(0, input.shipCents);
  const net10 = input.psa10 - input.rawCents - fees;
  const net9 = input.psa9 - input.rawCents - fees;
  const net8 = input.psa8 - input.rawCents - fees;

  let expectedGross: number | null = null;
  let expectedNet: number | null = null;
  let edge: number | null = null;

  if (input.p10 != null && input.p9 != null && input.p8 != null) {
    let a10 = clamp01(input.p10);
    let a9 = clamp01(input.p9);
    let a8 = clamp01(input.p8);
    const sum = a10 + a9 + a8;
    if (sum > 1) {
      a10 /= sum;
      a9 /= sum;
      a8 /= sum;
    }
    const rest = Math.max(0, 1 - a10 - a9 - a8);
    expectedGross =
      a10 * input.psa10 +
      a9 * input.psa9 +
      a8 * input.psa8 +
      rest * Math.round(input.rawCents * 0.75);
    expectedNet = expectedGross - fees;
    edge = expectedNet - input.rawCents;
  }

  let verdict: GradeVerdict = "raw";
  let line = "Keep it raw. The fee does not clear a miss.";
  if (edge != null) {
    if (edge >= 2500) {
      verdict = "submit";
      line = "Submit. Expected resale clears the raw sale and the fee.";
    } else if (edge >= 0) {
      verdict = "thin";
      line = "Thin. Only submit if the corners are cleaner than this read.";
    } else {
      verdict = "raw";
      line = "Keep it raw. Grading eats the card at these odds.";
    }
  } else if (net9 > 0 && net10 > 0) {
    verdict = "thin";
    line = "A 9 clears the fee. A miss does not. This read has no odds.";
  }

  return { fees, net10, net9, net8, expectedGross, expectedNet, edge, verdict, line };
}

export const FEE_PRESETS = [
  { id: "economy", label: "Economy", cents: 2500 },
  { id: "regular", label: "Regular", cents: 7500 },
  { id: "express", label: "Express", cents: 15000 },
] as const;
