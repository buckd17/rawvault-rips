/** Spendable cash includes deposits still on hold. Frozen dispute funds stay put. */
export function cashAvailable(balanceCents: number, heldCents: number, frozenCents: number) {
  const balance = Math.max(0, Math.round(balanceCents) || 0);
  const held = Math.max(0, Math.round(heldCents) || 0);
  const frozen = Math.max(0, Math.round(frozenCents) || 0);
  return {
    spendableCents: Math.max(0, balance - frozen),
    withdrawableCents: Math.max(0, balance - held - frozen),
  };
}
