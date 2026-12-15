import { caps } from "./limits.ts";

export type ChargeInput = {
  plan: string;
  /** Creator bypass. PlanInfo collapses the plan name to "pro" and sets this flag. */
  creator?: boolean;
  scansUsed: number;
  cards: number;
};

export type ChargeDecision = {
  allow: boolean;
  /** How many daily scans to consume. Creator stays at 0. */
  consume: number;
};

function usedCount(scansUsed: number): number {
  if (!Number.isFinite(scansUsed) || scansUsed <= 0) return 0;
  return Math.floor(scansUsed);
}

/** Each identified card consumes one scan. Batch and multi both pass the card count. */
export function cardsInScan(cards: number): number {
  if (!Number.isFinite(cards) || cards <= 0) return 0;
  return Math.floor(cards);
}

export function isCreator(input: { plan: string; creator?: boolean }): boolean {
  return input.creator === true || input.plan === "creator";
}

export function scansRoom(input: { plan: string; creator?: boolean; scansUsed: number }): number {
  if (isCreator(input)) return Number.POSITIVE_INFINITY;
  return Math.max(0, caps(input.plan).scanCap - usedCount(input.scansUsed));
}

/**
 * Free and Pro stop at the daily cap. A batch or a binder page asks for one
 * charge per card, so three cards need three slots. Creator never consumes
 * and is never blocked.
 */
export function chargeDecision(input: ChargeInput): ChargeDecision {
  const count = cardsInScan(input.cards);
  if (count <= 0) return { allow: false, consume: 0 };
  if (isCreator(input)) return { allow: true, consume: 0 };
  if (usedCount(input.scansUsed) + count > caps(input.plan).scanCap) return { allow: false, consume: 0 };
  return { allow: true, consume: count };
}
