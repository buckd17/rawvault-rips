/** One Stripe transfer that makes up the seller's share of a sale. */
export type SellerTransferLeg = {
  amountCents: number;
  /**
   * Tie the leg to the card charge with `source_transaction`.
   * False means the funds come from the platform balance (the wallet-funded share).
   */
  sourceTransaction: boolean;
};

/**
 * The Stripe charge is only the non-wallet remainder. A `source_transaction`
 * transfer cannot exceed that charge, so any part of the seller's 90% that
 * the charge does not cover is a separate transfer from the platform balance.
 */
export function sellerTransferLegs(priceCents: number, walletCents: number, sellerCents: number): SellerTransferLeg[] {
  const seller = Math.max(0, Math.round(sellerCents));
  if (seller < 1) return [];
  const price = Math.max(0, Math.round(priceCents));
  const wallet = Math.min(price, Math.max(0, Math.round(walletCents)));
  const charge = Math.max(0, price - wallet);
  if (charge >= seller) return [{ amountCents: seller, sourceTransaction: true }];
  const legs: SellerTransferLeg[] = [];
  if (charge > 0) legs.push({ amountCents: charge, sourceTransaction: true });
  const rest = seller - charge;
  if (rest > 0) legs.push({ amountCents: rest, sourceTransaction: false });
  return legs;
}
