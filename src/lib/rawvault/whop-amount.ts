function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

/**
 * Whop webhook money. Integer amounts of 100 or more are cents (payment.amount).
 * Fractional or smaller numbers are dollars (plan.renewal_price).
 */
export function whopAmountCents(data: Record<string, unknown>): number {
  const payment = obj(data.payment);
  const plan = obj(data.plan);
  const candidates = [
    payment.amount,
    payment.final_amount,
    payment.usd_total,
    data.amount,
    data.total,
    plan.raw_renewal_price,
    plan.renewal_price,
    plan.initial_price,
  ];
  for (const candidate of candidates) {
    const value = typeof candidate === "number" ? candidate : typeof candidate === "string" ? Number(candidate) : NaN;
    if (!Number.isFinite(value) || value <= 0) continue;
    if (Number.isInteger(value) && value >= 100) return Math.round(value);
    return Math.round(value * 100);
  }
  return 0;
}
