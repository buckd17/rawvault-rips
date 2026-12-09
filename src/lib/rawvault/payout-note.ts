/** House payout label. The destination itself lives in HOUSE_PAYOUT_NOTE, never in source. */
export function housePayoutNote(): string {
  return process.env.HOUSE_PAYOUT_NOTE?.trim() || "";
}

export function housePayoutLabel(): string {
  return housePayoutNote() || "the house payout";
}
