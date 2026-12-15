import type { Sql } from "@/lib/db";
import { ebayRawListings, pricesFor, searchCatalogs } from "@/lib/rawvault/catalog";
import { routeGame } from "@/lib/rawvault/scan-categories";
import type { CatalogMatch, MarketView, ValueLink } from "@/lib/rawvault/types";
import { keepMask, normalizeIdentity, summarizeCents, type CardIdentity } from "@/lib/rawvault/value-math";

export type ResolvedCard = {
  identityKey: string;
  status: "matched" | "unverified";
  catalog: CatalogMatch | null;
  candidates: CatalogMatch[];
  market: MarketView | null;
  providerNotes: string[];
};

type CachePayload = {
  catalog: CatalogMatch;
  market: MarketView | null;
  providerNotes: string[];
};

function asPayload(v: unknown): CachePayload | null {
  if (!v || typeof v !== "object") return null;
  const row = v as CachePayload;
  if (!row.catalog || typeof row.catalog !== "object") return null;
  return row;
}

export async function resolveCard(
  sql: Sql,
  query: CardIdentity & { category?: string },
  opts?: { force?: boolean; pinned?: CatalogMatch },
): Promise<ResolvedCard> {
  const identity: CardIdentity = { ...query, game: routeGame(query.category, query.game) };
  const langSuffix = query.language && query.language !== "en" ? `|${query.language}` : "";
  const keyFor = (card: CardIdentity) => normalizeIdentity(card) + langSuffix;
  if (opts?.pinned) {
    const keyed = keyFor({
      game: identity.game,
      year: opts.pinned.year || identity.year,
      setName: opts.pinned.setName || identity.setName,
      player: opts.pinned.name || identity.player,
      number: opts.pinned.number || identity.number,
      parallel: identity.parallel,
    });
    const market = await loadCached(sql, keyed, opts.force);
    if (market) {
      return {
        identityKey: keyed,
        status: "matched",
        catalog: market.catalog,
        candidates: [],
        market: market.market,
        providerNotes: market.providerNotes,
      };
    }
    const fresh = await priceMatch(identity, opts.pinned);
    await storeCache(sql, keyed, fresh);
    return {
      identityKey: keyed,
      status: "matched",
      catalog: opts.pinned,
      candidates: [],
      market: fresh.market,
      providerNotes: fresh.providerNotes,
    };
  }

  const found = await searchCatalogs(identity);
  const best = found.candidates.find((row) => row.accepted) ?? null;
  if (!best) {
    return {
      identityKey: keyFor(identity),
      status: "unverified",
      catalog: null,
      candidates: found.candidates.slice(0, 5).map((row) => row.match),
      market: null,
      providerNotes: found.notes,
    };
  }
  const keyed = keyFor({
    game: identity.game,
    year: best.match.year || identity.year,
    setName: best.match.setName || identity.setName,
    player: best.match.name || identity.player,
    number: best.match.number || identity.number,
    parallel: identity.parallel,
  });
  const cached = await loadCached(sql, keyed, opts?.force);
  if (cached) {
    return {
      identityKey: keyed,
      status: "matched",
      catalog: cached.catalog,
      candidates: found.candidates.slice(0, 5).map((row) => row.match),
      market: cached.market,
      providerNotes: cached.providerNotes,
    };
  }
  const links = [...best.links, ...(await ebayRawListings(identity, found.notes))];
  if (best.match.source === "sportscardspro") {
    links.push(...(await pricesFor(best.match, identity.parallel)));
  }
  const market = marketFrom(links, found.notes);
  const payload: CachePayload = { catalog: best.match, market, providerNotes: found.notes };
  await storeCache(sql, keyed, payload);
  return {
    identityKey: keyed,
    status: "matched",
    catalog: best.match,
    candidates: found.candidates.slice(0, 5).map((row) => row.match),
    market,
    providerNotes: found.notes,
  };
}

async function priceMatch(identity: CardIdentity, pinned: CatalogMatch): Promise<CachePayload> {
  const notes: string[] = [];
  const links = [...(await pricesFor(pinned, identity.parallel)), ...(await ebayRawListings(identity, notes))];
  return { catalog: pinned, market: marketFrom(links, notes), providerNotes: notes };
}

function marketFrom(links: ValueLink[], notes: string[]): MarketView | null {
  const sold = links.filter((link) => link.cents != null && link.cents > 0 && link.kind !== "asking" && link.kind !== "listing" && link.kind !== "search");
  const mask = keepMask(sold.map((link) => link.cents ?? 0));
  const kept = sold.filter((_, index) => mask[index]);
  const band = summarizeCents(sold.map((link) => link.cents ?? 0));
  if (!band || kept.length === 0) return null;
  const fetchedAt = new Date().toISOString();
  const top = Math.max(...kept.map((link) => link.cents ?? 0));
  const outlier = band.dropped > 0 ? ` ${band.dropped} outlier${band.dropped === 1 ? "" : "s"} left out.` : "";
  const gap = notes.length ? ` ${notes.join(" ")}` : "";
  return {
    source: "sourced",
    note: `Sold raw prices only. ${band.count} sale${band.count === 1 ? "" : "s"}. Top ${top}.${outlier}${gap}`.trim(),
    ladder: { raw: band.avg, psa8: null, psa9: null, psa10: null },
    low: band.low,
    high: top,
    avg: band.avg,
    history: [],
    compCount: band.count,
    fetchedAt,
    links: kept,
  };
}

async function loadCached(sql: Sql, key: string, force?: boolean): Promise<CachePayload | null> {
  if (force) return null;
  const rows = await sql<{ payload: unknown }>`
    select payload from comp_cache where identity_key = ${key} and expires_at > now()
  `;
  const payload = rows[0]?.payload;
  const parsed = typeof payload === "string" ? safeParse(payload) : payload;
  return asPayload(parsed);
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function storeCache(sql: Sql, key: string, payload: CachePayload) {
  const json = JSON.stringify(payload);
  await sql`
    insert into comp_cache (identity_key, payload, fetched_at, expires_at)
    values (${key}, ${json}::jsonb, now(), now() + interval '24 hours')
    on conflict (identity_key) do update set
      payload = excluded.payload,
      fetched_at = now(),
      expires_at = now() + interval '24 hours'
  `;
}
