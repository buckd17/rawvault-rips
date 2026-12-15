# RawVault Rips

Marketplace for raw cards: scan, vault, packs of 3–7, and a wallet. Pro is a Stripe subscription or an active Whop membership. One Creator account is free and receives platform revenue.

## Creator account

Set `CREATOR_EMAIL` on the server to the owner’s address. Do not put that address in source.

Creator status is granted only when the signed-in user’s email matches `CREATOR_EMAIL` and `"emailVerified"` is true (email verification, or OAuth that reports a verified email, such as Google). Signing up with the address leaves `emailVerified` false, so that account is not the Creator. The check runs on the server. `getProfit`, `payoutProfit`, and the house payout note accept only that verified user.

The Creator’s plan is `creator`: Pro features, and scan, vault, and pack caps are lifted. Checkout for Pro returns without opening Stripe or Whop.

## Wallet timing

One withdrawable wallet. New card deposits sit in a 7-day hold (`DEPOSIT_HOLD_DAYS`) before withdrawal; they can still be spent. Vault value is never cash.

- **Return cards (80% to wallet):** when the return finishes and the cards are unlocked to the seller, the buyer’s 80%, the seller’s 10%, and the platform’s 10% are withdrawable immediately. No shipment.
- **Ship (packs and single-card sales):** the seller’s 90% stays pending until the seller marks the order shipped and enters a carrier and a tracking number. That tracking is stored and shown under Shipments → To receive. The platform’s 10% becomes withdrawable at the same time.

Seller withdrawals use Stripe Connect. Platform revenue is not transferred to a Connect account.

## Platform revenue vs Stripe

The Creator wallet shows three numbers:

- **Subscriptions** — Pro charges. Stripe `invoice.paid` (`amount_paid`, cents) and Whop payment or activation amounts. This cash is already on the **platform Stripe balance** (or the Whop balance) and pays out to the platform bank on that provider’s payout schedule. The dashboard does not move it again.
- **Fees withdrawable** — 10% from a completed return, or from a ship/sale after tracking is saved. On a card pack payment the platform keeps this 10% because only the seller’s 90% is transferred. A wallet-paid order has no Stripe charge; the fee is still on the ledger.
- **Fees pending** — 10% from a pack or card sale that is paid but not yet shipped with a tracking number.

“Mark withdrawable fees recorded” only flips those fee rows to `paid_out` in `house_profit`. It does not start a payout. Stripe pays the platform bank automatically.

## Environment

Never commit these. The host injects `DATABASE_URL` and Better Auth secrets.

| Variable | Role | Cost |
| --- | --- | --- |
| `CREATOR_EMAIL` | Verified owner email. One Creator. | Free |
| `STRIPE_SECRET_KEY` | Stripe secret key (Dashboard → Developers → API keys) | Stripe fees on charges |
| `STRIPE_WEBHOOK_SECRET` | Signing secret for the Stripe webhook endpoint | Free |
| `STRIPE_PRICE_MONTHLY` | Price id for Pro at $9/mo. If empty, a price with lookup key `rawvault_pro_monthly` is created | Stripe billing |
| `STRIPE_PRICE_YEARLY` | Price id for Pro at $79/yr, or lookup key `rawvault_pro_yearly` | Stripe billing |
| `WHOP_API_KEY` | Whop company API key (company `biz_4I5EXBctT5rgLS`) | Whop’s fee on memberships |
| `WHOP_WEBHOOK_SECRET` | Standard Webhooks secret (`ws_…`, used raw) | Free |
| `HOUSE_PAYOUT_NOTE` | Label for where platform payouts are noted. Not a cash tag in source | Free |
| `XAI_API_KEY` | Card photo identification. Server only, owner quota | xAI usage |
| `POKEMONTCG_API_KEY` | Optional pokemontcg.io key | Free tier or their plan |
| `PRICECHARTING_API_KEY` | SportsCardsPro / PriceCharting token (`t`). Ungraded `loose-price` only | Paid subscription |
| `EBAY_CLIENT_ID` | eBay Browse application id. Asking prices are context, not the value | eBay developer account |
| `EBAY_CLIENT_SECRET` | eBay application secret | Same |
| `EBAY_CAMPID` | Optional. Affiliate id lives in `src/lib/rawvault/affiliates.ts` until set | eBay Partner Network |
| `RESEND_API_KEY` | Sends email verification through the Resend HTTP API. If unset, signup logs a warning and continues | Resend |
| `EMAIL_FROM` | From address for that verification mail, for example `RawVault <verify@example.com>` | The domain you verify in Resend |

Apple Pay and Google Pay appear in Stripe Checkout when the domain and the device allow them. Domain association is a Stripe Dashboard step. Google Play billing is not built.

## Webhooks

- `POST /api/stripe` — `checkout.session.completed` (Pro, pack, deposit, card sale), `checkout.session.expired` (returns a wallet hold, reopens the pack or listing, and cancels the unpaid deal), `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed`, `account.updated`, `charge.dispute.created`, `charge.dispute.closed`. A win unfreezes funds back to pending or withdrawable. A loss reverses the credited amounts and marks the platform fee reversed. Deposits still use a 7-day hold.
- `POST /api/whop` — `membership.activated`, `membership.deactivated`, `membership.updated` (and `went_valid` / `went_invalid`). Signature is Standard Webhooks over the raw body.

Use the deployed origin, for example `https://<host>/api/stripe`.

## Migrations

`migrations/0008_entitlements_comps.sql`, `0009_deals.sql`, and `0010_credit_earnings.sql` apply with `npm run db:migrate` (also at the end of `npm run build`). `0010` adds `wallets.held_cents`, `wallets.pending_cents`, `wallet_ledger` (unique per user, kind, and ref), and custody on vault cards.

## Still open

- The installable shell is `public/manifest.webmanifest`, `public/sw.js`, and `public/offline.html`. Android App Links still need the real SHA-256 in place of `REPLACE_WITH_SHA256`.
- Single-card listings are at `/listings`. A verified unlocked vault card can be listed at a fixed price up to the top sold raw comp. Checkout uses `metadata.kind=card`. Wallet balance pays first. Tracking on the sale releases the 90/10 split.
- `charge.dispute.closed` restores a win and reverses a loss. `public/.well-known/assetlinks.json` uses package `me.grok.rawvaultrips` and the fingerprint placeholder `REPLACE_WITH_SHA256`.
- eBay Marketplace Insights (sold comps) is not called. Browse listings are asking prices and are excluded from the value band.
- `payoutProfit` does not move cash. Git history may still contain an older owner email and a Cash App tag; they are not in the current tree.
- Randomized paid packs, Connect KYC, and sales tax need a legal pass.
