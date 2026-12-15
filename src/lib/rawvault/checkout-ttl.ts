/** Stripe's minimum checkout lifetime is 30 minutes. Stay just above it. */
export const CHECKOUT_TTL_SECONDS = 32 * 60;

export function checkoutExpiresAt(nowMs = Date.now()): number {
  return Math.floor(nowMs / 1000) + CHECKOUT_TTL_SECONDS;
}
