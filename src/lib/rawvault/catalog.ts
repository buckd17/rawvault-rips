import { priceDesk, searchDesk } from "@/lib/rawvault/catalog-extra";
import { desksFor } from "@/lib/rawvault/scan-categories";
import type { CatalogMatch, ValueLink } from "@/lib/rawvault/types";
import type { CardIdentity } from "@/lib/rawvault/value-math";
import { acceptMatch, isGradedListingTitle, matchConfidence } from "@/lib/rawvault/value-math";

const COMP_TTL_MS = 24 * 60 * 60 * 1000;

export type PricedCandidate = {
  match: CatalogMatch;
  links: ValueLink[];
  accepted: boolean;
  score: number;
};

export type CatalogSearch = {
  candidates: PricedCandidate[];
  notes: string[];
};

type Loose = Record<string, unknown>;

function obj(v: unknown): Loose {
  return v && typeof v === "object" ? (v as Loose) : {};
}

function num(v: unknown): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

async function getJson(url: string, headers: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function rank(
  query: CardIdentity,
  draft: Omit<CatalogMatch, "confidence">,
  links: ValueLink[],
): PricedCandidate {
  const judged = matchConfidence(query, draft);
  const match: CatalogMatch = { ...draft, confidence: judged.confidence };
  return {
    match,
    links,
    accepted: acceptMatch(judged.confidence, judged.numberMatched),
    score: judged.score,
  };
}

async function searchPokemon(query: CardIdentity, notes: string[]): Promise<PricedCandidate[]> {
  const parts = [`name:"${query.player.replace(/"/g, "")}"`];
  if (query.number) parts.push(`number:${query.number.replace(/[^\w-]/g, "")}`);
  if (query.setName) parts.push(`set.name:"${query.setName.replace(/"/g, "")}"`);
  const url = new URL("https://api.pokemontcg.io/v2/cards");
  url.searchParams.set("q", parts.join(" "));
  url.searchParams.set("pageSize", "8");
  url.searchParams.set("orderBy", "-set.releaseDate");
  const headers: Record<string, string> = {};
  const key = process.env.POKEMONTCG_API_KEY?.trim();
  if (key) headers["X-Api-Key"] = key;
  let body: unknown;
  try {
    body = await getJson(url.toString(), headers);
  } catch {
    notes.push(key ? "Pokémon TCG API did not answer." : "Pokémon TCG API did not answer. A free key raises the rate limit.");
    return [];
  }
  const data = Array.isArray(obj(body).data) ? (obj(body).data as unknown[]) : [];
  return data.map((row) => {
    const card = obj(row);
    const set = obj(card.set);
    const images = obj(card.images);
    const tcg = obj(card.tcgplayer);
    const prices = obj(tcg.prices);
    const year = str(set.releaseDate).slice(0, 4);
    const number = str(card.number);
    const setId = str(set.id);
    const page = str(tcg.url) || (setId && number ? `https://pokemontcg.io/card/${setId}/${number}` : "");
    const cents = pokemonUngradedCents(prices, query.parallel);
    const links: ValueLink[] = [];
    if (cents && page) {
      links.push({
        source: "TCGplayer",
        label: "TCGplayer market (ungraded)",
        url: page,
        cents,
        kind: "market",
      });
    }
    return rank(
      query,
      {
        source: "pokemontcg",
        sourceLabel: "Pokémon TCG API",
        id: str(card.id) || `${setId}-${number}`,
        name: str(card.name) || query.player,
        setName: str(set.name),
        year,
        number,
        image: str(images.small) || str(images.large) || null,
        url: page || "https://pokemontcg.io",
      },
      links,
    );
  });
}

function pokemonUngradedCents(prices: Loose, parallel: string): number | null {
  const p = parallel.toLowerCase();
  const order = p.includes("reverse")
    ? ["reverseHolofoil", "holofoil", "normal", "unlimitedHolofoil"]
    : p.includes("1st") || p.includes("first")
      ? ["1stEditionHolofoil", "1stEditionNormal", "holofoil", "normal"]
      : p.includes("holo") || p.includes("foil")
        ? ["holofoil", "unlimitedHolofoil", "reverseHolofoil", "normal"]
        : ["normal", "holofoil", "reverseHolofoil", "unlimitedHolofoil"];
  for (const key of order) {
    const row = obj(prices[key]);
    const dollars = num(row.market) ?? num(row.mid);
    if (dollars != null && dollars > 0) return Math.round(dollars * 100);
  }
  return null;
}

async function searchScryfall(query: CardIdentity, notes: string[]): Promise<PricedCandidate[]> {
  const bits = [];
  if (query.player) bits.push(`!"${query.player.replace(/"/g, "")}"`);
  if (query.setName) bits.push(query.setName);
  if (query.number) bits.push(`cn:${query.number.replace(/[^\w-]/g, "")}`);
  const lang = query.language === "zh" ? "zhs" : query.language;
  if (lang === "en" || lang === "ja" || lang === "zhs" || lang === "ko") bits.push(`lang:${lang}`);
  const url = new URL("https://api.scryfall.com/cards/search");
  url.searchParams.set("q", bits.join(" "));
  let body: unknown;
  try {
    body = await getJson(url.toString(), {
      Accept: "application/json",
      "User-Agent": "RawVaultRips/1.0",
    });
  } catch {
    notes.push("Scryfall did not answer.");
    return [];
  }
  const data = Array.isArray(obj(body).data) ? (obj(body).data as unknown[]) : [];
  return data.slice(0, 8).map((row) => {
    const card = obj(row);
    const prices = obj(card.prices);
    const images = obj(card.image_uris);
    const faces = Array.isArray(card.card_faces) ? obj(card.card_faces[0]) : {};
    const faceImages = obj(faces.image_uris);
    const purchase = obj(card.purchase_uris);
    const foil = /foil/i.test(query.parallel);
    const dollars = num(foil ? prices.usd_foil ?? prices.usd : prices.usd ?? prices.usd_foil);
    const page = str(card.scryfall_uri) || str(purchase.tcgplayer);
    const tcgUrl = str(purchase.tcgplayer);
    const links: ValueLink[] = [];
    if (dollars != null && dollars > 0 && (tcgUrl || page)) {
      links.push({
        source: "Scryfall",
        label: foil ? "Scryfall foil USD (ungraded)" : "Scryfall nonfoil USD (ungraded)",
        url: tcgUrl || page,
        cents: Math.round(dollars * 100),
        kind: "market",
      });
    }
    return rank(
      query,
      {
        source: "scryfall",
        sourceLabel: "Scryfall",
        id: str(card.id),
        name: str(card.name) || query.player,
        setName: str(card.set_name),
        year: str(card.released_at).slice(0, 4),
        number: str(card.collector_number),
        image: str(images.small) || str(faceImages.small) || null,
        url: page || "https://scryfall.com",
      },
      links,
    );
  });
}

function sportsQuery(query: CardIdentity): string {
  return [query.year, query.setName, query.player, query.number ? `#${query.number.replace(/^#/, "")}` : "", query.parallel]
    .map((part) => part.trim())
    .filter(Boolean)
    .join(" ");
}

async function searchSports(query: CardIdentity, notes: string[]): Promise<PricedCandidate[]> {
  const token = process.env.PRICECHARTING_API_KEY?.trim();
  if (!token) {
    notes.push("SportsCardsPro is off until PRICECHARTING_API_KEY is set.");
    return [];
  }
  const url = new URL("https://www.sportscardspro.com/api/products");
  url.searchParams.set("t", token);
  url.searchParams.set("q", sportsQuery(query));
  let body: unknown;
  try {
    body = await getJson(url.toString());
  } catch {
    notes.push("SportsCardsPro search did not answer.");
    return [];
  }
  const products = Array.isArray(obj(body).products) ? (obj(body).products as unknown[]) : [];
  if (str(obj(body).status) && str(obj(body).status) !== "success" && products.length === 0) {
    notes.push("SportsCardsPro rejected the token or the query.");
    return [];
  }
  return products.slice(0, 8).map((row) => {
    const product = obj(row);
    const name = str(product["product-name"]);
    const setName = str(product["console-name"]);
    const id = str(product.id);
    const year = setName.match(/(?:19|20)\d{2}/)?.[0] ?? "";
    const number = name.match(/#\s*([A-Za-z0-9-]+)/)?.[1] ?? name.match(/\b(\d{1,4}[a-z]?)\b/i)?.[1] ?? "";
    const page = `https://www.sportscardspro.com/search-products?q=${encodeURIComponent(`${name} ${setName}`)}&type=prices`;
    return rank(
      query,
      {
        source: "sportscardspro",
        sourceLabel: "SportsCardsPro",
        id,
        name: name || query.player,
        setName,
        year,
        number,
        image: null,
        url: page,
      },
      [],
    );
  });
}

export async function pricesFor(match: CatalogMatch, parallel: string): Promise<ValueLink[]> {
  const extra = await priceDesk(match, parallel);
  if (extra) return extra;
  if (match.source === "sportscardspro") {
    const loose = await loosePrice(match);
    return loose ? [loose] : [];
  }
  if (match.source === "pokemontcg" && match.id) {
    const headers: Record<string, string> = {};
    const key = process.env.POKEMONTCG_API_KEY?.trim();
    if (key) headers["X-Api-Key"] = key;
    try {
      const card = obj(await getJson(`https://api.pokemontcg.io/v2/cards/${encodeURIComponent(match.id)}`, headers));
      const data = obj(card.data ?? card);
      const tcg = obj(data.tcgplayer);
      const cents = pokemonUngradedCents(obj(tcg.prices), parallel);
      const page = str(tcg.url) || match.url;
      if (cents && page) {
        return [{ source: "TCGplayer", label: "TCGplayer market (ungraded)", url: page, cents, kind: "market" }];
      }
    } catch {
      return [];
    }
  }
  if (match.source === "scryfall" && match.id) {
    try {
      const card = obj(
        await getJson(`https://api.scryfall.com/cards/${encodeURIComponent(match.id)}`, {
          Accept: "application/json",
          "User-Agent": "RawVaultRips/1.0",
        }),
      );
      const prices = obj(card.prices);
      const purchase = obj(card.purchase_uris);
      const foil = /foil/i.test(parallel);
      const dollars = num(foil ? prices.usd_foil ?? prices.usd : prices.usd ?? prices.usd_foil);
      const page = str(purchase.tcgplayer) || str(card.scryfall_uri) || match.url;
      if (dollars != null && dollars > 0 && page) {
        return [
          {
            source: "Scryfall",
            label: foil ? "Scryfall foil USD (ungraded)" : "Scryfall nonfoil USD (ungraded)",
            url: page,
            cents: Math.round(dollars * 100),
            kind: "market",
          },
        ];
      }
    } catch {
      return [];
    }
  }
  return [];
}

export async function loosePrice(match: CatalogMatch): Promise<ValueLink | null> {
  if (match.source !== "sportscardspro" || !match.id) return null;
  const token = process.env.PRICECHARTING_API_KEY?.trim();
  if (!token) return null;
  const url = new URL("https://www.sportscardspro.com/api/product");
  url.searchParams.set("t", token);
  url.searchParams.set("id", match.id);
  try {
    const body = obj(await getJson(url.toString()));
    const cents = num(body["loose-price"]);
    if (cents == null || cents <= 0) return null;
    return {
      source: "SportsCardsPro",
      label: "SportsCardsPro ungraded (loose) price",
      url: match.url,
      cents: Math.round(cents),
      kind: "loose",
    };
  } catch {
    return null;
  }
}

let ebayToken: { value: string; exp: number } | null = null;

async function ebayAccessToken(): Promise<string | null> {
  const id = process.env.EBAY_CLIENT_ID?.trim();
  const secret = process.env.EBAY_CLIENT_SECRET?.trim();
  if (!id || !secret) return null;
  if (ebayToken && ebayToken.exp > Date.now() + 30_000) return ebayToken.value;
  const res = await fetch("https://api.ebay.com/identity/v1/oauth2/token", {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope",
    signal: AbortSignal.timeout(12000),
  });
  const json = obj(await res.json());
  if (!res.ok || !str(json.access_token)) return null;
  const ttl = num(json.expires_in) ?? 3600;
  ebayToken = { value: str(json.access_token), exp: Date.now() + ttl * 1000 };
  return ebayToken.value;
}

export async function ebayRawListings(query: CardIdentity, notes: string[]): Promise<ValueLink[]> {
  if (!process.env.EBAY_CLIENT_ID?.trim() || !process.env.EBAY_CLIENT_SECRET?.trim()) {
    notes.push("eBay listings are off until EBAY_CLIENT_ID and EBAY_CLIENT_SECRET are set.");
    return [];
  }
  let token: string | null = null;
  try {
    token = await ebayAccessToken();
  } catch {
    token = null;
  }
  if (!token) {
    notes.push("eBay did not issue a token. Check the client id and secret.");
    return [];
  }
  const q = `${sportsQuery(query)} -PSA -BGS -SGC -CGC -graded -slab`;
  const url = new URL("https://api.ebay.com/buy/browse/v1/item_summary/search");
  url.searchParams.set("q", q);
  url.searchParams.set("limit", "20");
  url.searchParams.set("filter", "buyingOptions:{FIXED_PRICE|AUCTION},priceCurrency:USD");
  try {
    const body = obj(
      await getJson(url.toString(), {
        Authorization: `Bearer ${token}`,
        "X-EBAY-C-MARKETPLACE-ID": "EBAY_US",
      }),
    );
    const items = Array.isArray(body.itemSummaries) ? (body.itemSummaries as unknown[]) : [];
    const links: ValueLink[] = [];
    for (const row of items) {
      const item = obj(row);
      const title = str(item.title);
      if (!title || isGradedListingTitle(title)) continue;
      const price = obj(item.price);
      const dollars = num(price.value);
      const href = str(item.itemWebUrl);
      if (dollars == null || dollars <= 0 || !href) continue;
      if (str(price.currency) && str(price.currency) !== "USD") continue;
      links.push({
        source: "eBay",
        label: title.slice(0, 140),
        url: href,
        cents: Math.round(dollars * 100),
        kind: "asking",
      });
    }
    return links;
  } catch {
    notes.push("eBay Browse search did not answer.");
    return [];
  }
}

export async function searchCatalogs(query: CardIdentity): Promise<CatalogSearch> {
  const notes: string[] = [];
  const desks = desksFor(query.category, query.game);
  const tasks: Promise<PricedCandidate[]>[] = [];
  for (const desk of desks) {
    if (desk === "pokemon" && query.language && query.language !== "en") tasks.push(searchDesk("pokemon", query, notes));
    else if (desk === "pokemon") tasks.push(searchPokemon(query, notes));
    else if (desk === "mtg") tasks.push(searchScryfall(query, notes));
    else if (desk === "sports") tasks.push(searchSports(query, notes));
    else tasks.push(searchDesk(desk, query, notes));
  }
  const groups = await Promise.all(tasks);
  const candidates = groups.flat().sort((a, b) => b.score - a.score);
  return { candidates, notes };
}

export function compTtlMs() {
  return COMP_TTL_MS;
}
