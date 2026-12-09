import { Link, createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <Shell dock={false}>
      <article className="mx-auto flex max-w-2xl flex-col gap-5 text-sm leading-relaxed">
        <header>
          <p className="text-xs tracking-widest text-faint uppercase">Privacy</p>
          <h1 className="mt-2 font-display text-5xl">RawVault Rips</h1>
          <p className="mt-3 text-muted">What this app stores, and who else sees a piece of it.</p>
        </header>
        <section>
          <h2 className="font-display text-2xl">Sign-in</h2>
          <p className="mt-2 text-muted">
            You can sign in with Google or X through Grok’s sign-in service, or with email and password. The account id is stored with your vault, packs, deals, and wallet.
          </p>
        </section>
        <section>
          <h2 className="font-display text-2xl">What we store</h2>
          <p className="mt-2 text-muted">
            Scans, including the photos you upload, the vault, packs, deals and messages, subscription status, wallet ledger entries, and shipping addresses you type for a shipment. Those rows live in the app database. Card photos are sent to the xAI API (Grok) so the desk can read the card. Identity fields, not the photo, are sent to Pokémon TCG (pokemontcg.io), Scryfall, SportsCardsPro / PriceCharting, and eBay when those lookups are configured.
          </p>
        </section>
        <section>
          <h2 className="font-display text-2xl">Payments</h2>
          <p className="mt-2 text-muted">
            Pro subscriptions and card deposits are processed by Stripe. Pack and card payments use Stripe Checkout and Stripe Connect. Card numbers are collected by Stripe and do not touch our servers. A Whop membership can also turn Pro on. The webhook only receives membership status, which we match to the email on your account. Wallet cash is withdrawable through a Stripe Connect payout. The collection value shown on a card is not cash and is not added to the wallet.
          </p>
        </section>
        <section>
          <h2 className="font-display text-2xl">Trackers and links</h2>
          <p className="mt-2 text-muted">
            The app does not load analytics or ad trackers. It does load Barlow and Teko from Google Fonts. Card pages link out to eBay search. If an eBay Partner Network campaign id is configured, those links include it. It is blank in the source today.
          </p>
        </section>
        <section>
          <h2 className="font-display text-2xl">Contact</h2>
          <p className="mt-2 text-muted">
            Questions: <a className="text-steel" href="https://x.com/PackRipPromos">@PackRipPromos</a> on X.
          </p>
        </section>
        <Link to="/" className="text-steel">
          Back
        </Link>
      </article>
    </Shell>
  );
}
