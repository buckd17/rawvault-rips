/** How a closed Stripe dispute should move wallet funds. */
export function disputeCloseAction(status: string): "unfreeze" | "reverse" | "ignore" {
  const name = status.trim().toLowerCase();
  if (name === "won" || name === "warning_closed") return "unfreeze";
  if (name === "lost" || name === "charge_refunded") return "reverse";
  return "ignore";
}
