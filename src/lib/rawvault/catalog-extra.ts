import type { Desk } from "@/lib/rawvault/scan-categories";
import { tcgdexLang } from "@/lib/rawvault/scan-categories";
import type { CatalogMatch, ValueLink } from "@/lib/rawvault/types";
import type { CardIdentity } from "@/lib/rawvault/value-math";
import { acceptMatch, matchConfidence, normNumber, normParallel } from "@/lib/rawvault/value-math";

type Loose = Record<string, unknown>;

export type DeskCandidate = {
  match: CatalogMatch;
  links: ValueLink[];
  accepted: boolean;
  score: number;
};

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
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "RawVaultRips/1.0", ...headers },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function rank(query: CardIdentity, draft: Omit<CatalogMatch, "confidence">, links: ValueLink[], bonus = 0): DeskCandidate {
  const judged = matchConfidence(query, draft);
  return {
    match: { ...draft, confidence: judged.confidence },
    links,
    accepted: acceptMatch(judged.confidence, judged.numberMatched),
    score: judged.score + bonus,
  };
}

function parallelBonus(queryParallel: string, label: string): number {
  const wanted = normParallel(queryParallel);
  const printed = normParallel(label);
  const fancy = /parallel|alternate|manga|wanted|foil|holo|secret|starlight|enchanted/i.test(label);
  if (!wanted) return fancy ? -0.08 : 0.04;
  if (!printed) return 0;
  if (wanted === printed || printed.includes(wanted) || wanted.includes(printed)) return 0.16;
  return -0.06;
}

function dollars(v: unknown): number | null {
  const n = num(v);
  if (n == null || n <= 0) return null;
  return n;
}

export async function searchDesk(desk: Desk, query: CardIdentity, notes: string[]): Promise<DeskCandidate[]> {
  if (desk === "yugioh") return searchYgo(query, notes);
  if (desk === "onepiece") return searchOnePiece(query, notes);
  if (desk === "lorcana") return searchLorcana(query, notes);
  if (desk === "pokemon") return searchTcgdex(query, notes);
  return [];
}

export async function priceDesk(match: CatalogMatch, parallel: string): Promise<ValueLink[] | null> {
  if (match.source === "ygoprodeck") return priceYgo(match, parallel);
  if (match.source === "optcg") return priceOnePiece(match, parallel);
  if (match.source === "lorcast") return priceLorcana(match, parallel);
  if (match.source === "tcgdex") return priceTcgdex(match, parallel);
  return null;
}

async function searchYgo(query: CardIdentity, notes: string[]): Promise<DeskCandidate[]> {
  if (!query.player) return [];
  const url = new URL("https://db.ygoprodeck.com/api/v7/cardinfo.php");
  url.searchParams.set("fname", query.player);
  url.searchParams.set("num", "8");
  url.searchParams.set("offset", "0");
  let body: unknown;
  try {
    body = await getJson(url.toString());
  } catch {
    notes.push("YGOPRODeck did not answer.");
    return [];
  }
  const data = Array.isArray(obj(body).data) ? (obj(body).data as unknown[]) : [];
  return data.slice(0, 8).map((row) => {
    const card = obj(row);
    const name = str(card.name) || query.player;
    const id = str(card.id);
    const priced = ygoCents(card, query.parallel);
    const page = str(card.ygoprodeck_url) || `https://ygoprodeck.com/card/?search=${encodeURIComponent(id || name)}`;
    const links: ValueLink[] = [];
    if (priced) {
      links.push({
        source: "YGOPRODeck",
        label: priced.label,
        url: page,
        cents: priced.cents,
        kind: "market",
      });
    }
    const set = firstSet(card, query.parallel);
    return rank(
      query,
      {
        source: "ygoprodeck",
        sourceLabel: "YGOPRODeck",
        id: id || name,
        name,
        setName: str(set.set_name) || query.setName,
        year: "",
        number: str(set.set_code) || query.number,
        image: ygoImage(card),
        url: page,
      },
      links,
      parallelBonus(query.parallel, str(set.set_rarity)),
    );
  });
}

function firstSet(card: Loose, parallel: string): Loose {
  const sets = Array.isArray(card.card_sets) ? (card.card_sets as unknown[]) : [];
  const wanted = normParallel(parallel);
  if (wanted) {
    for (const row of sets) {
      const set = obj(row);
      if (parallelBonus(parallel, str(set.set_rarity)) > 0) return set;
    }
  }
  return obj(sets[0]);
}

function ygoImage(card: Loose): string | null {
  const images = Array.isArray(card.card_images) ? obj(card.card_images[0]) : obj(card.card_images);
  return str(images.image_url_small) || str(images.image_url) || null;
}

function ygoCents(card: Loose, parallel: string): { cents: number; label: string } | null {
  const set = firstSet(card, parallel);
  const setDollars = dollars(set.set_price);
  if (setDollars && str(set.set_rarity)) {
    return { cents: Math.round(setDollars * 100), label: `${str(set.set_rarity)} ungraded` };
  }
  const prices = obj(Array.isArray(card.card_prices) ? card.card_prices[0] : card.card_prices);
  const market = dollars(prices.tcgplayer_price);
  if (!market) return null;
  return { cents: Math.round(market * 100), label: "TCGplayer ungraded" };
}

async function priceYgo(match: CatalogMatch, parallel: string): Promise<ValueLink[]> {
  if (!match.id) return [];
  try {
    const url = new URL("https://db.ygoprodeck.com/api/v7/cardinfo.php");
    url.searchParams.set("id", match.id);
    const body = obj(await getJson(url.toString()));
    const card = obj((Array.isArray(body.data) ? body.data[0] : null) ?? body);
    const priced = ygoCents(card, parallel);
    if (!priced) return [];
    return [
      {
        source: "YGOPRODeck",
        label: priced.label,
        url: str(card.ygoprodeck_url) || match.url,
        cents: priced.cents,
        kind: "market",
      },
    ];
  } catch {
    return [];
  }
}

async function searchOnePiece(query: CardIdentity, notes: string[]): Promise<DeskCandidate[]> {
  const code = query.number.match(/[A-Za-z]{2,}\d{2}-\d{3}/)?.[0];
  const url = code
    ? `https://optcgapi.com/api/sets/card/${encodeURIComponent(code)}/`
    : `https://optcgapi.com/api/sets/filtered/?card_name=${encodeURIComponent(query.player)}`;
  let body: unknown;
  try {
    body = await getJson(url);
  } catch {
    notes.push("OPTCG did not answer.");
    return [];
  }
  const rows = Array.isArray(body) ? body : [];
  const wantedNumber = normNumber(query.number);
  const filtered = rows.filter((row) => {
    const card = obj(row);
    if (!wantedNumber) return true;
    const id = normNumber(str(card.card_set_id) || str(card.card_image_id));
    return id.endsWith(wantedNumber) || normNumber(str(card.card_name)).includes(wantedNumber);
  });
  return filtered.slice(0, 24).map((row) => {
    const card = obj(row);
    const name = str(card.card_name) || query.player;
    const setId = str(card.card_set_id) || str(card.card_image_id);
    const imageId = str(card.card_image_id) || setId;
    const market = dollars(card.market_price);
    const page = onePieceUrl(setId, name);
    const links: ValueLink[] = [];
    if (market) {
      links.push({
        source: "OPTCG",
        label: "OPTCG market (ungraded)",
        url: page,
        cents: Math.round(market * 100),
        kind: "market",
      });
    }
    return rank(
      query,
      {
        source: "optcg",
        sourceLabel: "OPTCG",
        id: `${imageId}::${name}`,
        name,
        setName: str(card.set_name),
        year: str(card.date_scraped).slice(0, 4),
        number: setId,
        image: str(card.card_image) || null,
        url: page,
      },
      links,
      parallelBonus(query.parallel, name),
    );
  });
}

function onePieceUrl(setId: string, name: string): string {
  const q = [setId, name].filter(Boolean).join(" ");
  return `https://www.tcgplayer.com/search/one-piece-card-game/product?q=${encodeURIComponent(q)}`;
}

async function priceOnePiece(match: CatalogMatch, parallel: string): Promise<ValueLink[]> {
  const setId = match.id.split("::")[0] ?? "";
  if (!setId) return [];
  try {
    const rows = await getJson(`https://optcgapi.com/api/sets/card/${encodeURIComponent(setId)}/`);
    const list = Array.isArray(rows) ? rows : [];
    const card = obj(list.find((row) => `${str(obj(row).card_image_id) || setId}::${str(obj(row).card_name)}` === match.id) ?? list[0]);
    const market = dollars(card.market_price);
    if (!market) return [];
    const name = str(card.card_name) || match.name;
    if (parallel && parallelBonus(parallel, name) < 0 && list.length > 1) {
      const better = list
        .map((row) => obj(row))
        .find((row) => parallelBonus(parallel, str(row.card_name)) > 0 && dollars(row.market_price));
      if (better && dollars(better.market_price)) {
        return [
          {
            source: "OPTCG",
            label: "OPTCG market (ungraded)",
            url: onePieceUrl(str(better.card_set_id) || setId, str(better.card_name)),
            cents: Math.round((dollars(better.market_price) ?? 0) * 100),
            kind: "market",
          },
        ];
      }
    }
    return [
      {
        source: "OPTCG",
        label: "OPTCG market (ungraded)",
        url: onePieceUrl(setId, name),
        cents: Math.round(market * 100),
        kind: "market",
      },
    ];
  } catch {
    return [];
  }
}

async function searchLorcana(query: CardIdentity, notes: string[]): Promise<DeskCandidate[]> {
  if (!query.player && !query.number) return [];
  const q = [query.player, query.number, query.setName].filter(Boolean).join(" ");
  const url = new URL("https://api.lorcast.com/v0/cards/search");
  url.searchParams.set("q", q);
  url.searchParams.set("unique", "prints");
  let body: unknown;
  try {
    body = await getJson(url.toString());
  } catch {
    notes.push("Lorcast did not answer.");
    return [];
  }
  const results = Array.isArray(obj(body).results) ? (obj(body).results as unknown[]) : [];
  return results.slice(0, 8).map((row) => {
    const card = obj(row);
    const set = obj(card.set);
    const prices = obj(card.prices);
    const picked = lorcanaPrice(prices, query.parallel);
    const tcgId = str(card.tcgplayer_id) || (num(card.tcgplayer_id) != null ? String(num(card.tcgplayer_id)) : "");
    const page = tcgId
      ? `https://www.tcgplayer.com/product/${tcgId}`
      : `https://lorcast.com/cards/${encodeURIComponent(str(card.id))}`;
    const links: ValueLink[] = [];
    if (picked) {
      links.push({
        source: "Lorcast",
        label: picked.foil ? "Lorcast foil USD (ungraded)" : "Lorcast nonfoil USD (ungraded)",
        url: page,
        cents: picked.cents,
        kind: "market",
      });
    }
    const images = obj(obj(card.image_uris).digital);
    return rank(
      query,
      {
        source: "lorcast",
        sourceLabel: "Lorcast",
        id: str(card.id),
        name: str(card.name) || query.player,
        setName: str(set.name),
        year: str(card.released_at).slice(0, 4),
        number: str(card.collector_number),
        image: str(images.small) || str(images.normal) || null,
        url: page,
      },
      links,
      parallelBonus(query.parallel, str(card.rarity) || str(card.version)),
    );
  });
}

function lorcanaPrice(prices: Loose, parallel: string): { cents: number; foil: boolean } | null {
  const foil = /foil|enchanted|epic|iconic/i.test(parallel);
  const preferred = dollars(foil ? prices.usd_foil : prices.usd);
  const fallback = dollars(foil ? prices.usd : prices.usd_foil);
  const value = preferred ?? fallback;
  if (value == null) return null;
  return { cents: Math.round(value * 100), foil: preferred != null ? foil : !foil };
}

async function priceLorcana(match: CatalogMatch, parallel: string): Promise<ValueLink[]> {
  if (!match.id) return [];
  try {
    const card = obj(await getJson(`https://api.lorcast.com/v0/cards/${encodeURIComponent(match.id)}`));
    const picked = lorcanaPrice(obj(card.prices), parallel);
    if (!picked) return [];
    return [
      {
        source: "Lorcast",
        label: picked.foil ? "Lorcast foil USD (ungraded)" : "Lorcast nonfoil USD (ungraded)",
        url: match.url,
        cents: picked.cents,
        kind: "market",
      },
    ];
  } catch {
    return [];
  }
}

async function searchTcgdex(query: CardIdentity, notes: string[]): Promise<DeskCandidate[]> {
  if (!query.player) return [];
  const lang = tcgdexLang(query.language);
  const url = `https://api.tcgdex.net/v2/${lang}/cards?name=${encodeURIComponent(query.player)}`;
  let body: unknown;
  try {
    body = await getJson(url);
  } catch {
    notes.push("TCGdex did not answer.");
    return [];
  }
  const briefs = (Array.isArray(body) ? body : []).slice(0, 6);
  if (briefs.length === 0) {
    notes.push("TCGdex had no card under that printed name.");
    return [];
  }
  const details = await Promise.all(
    briefs.map(async (row) => {
      const id = str(obj(row).id);
      if (!id) return null;
      try {
        return obj(await getJson(`https://api.tcgdex.net/v2/${lang}/cards/${encodeURIComponent(id)}`));
      } catch {
        return null;
      }
    }),
  );
  return details.filter((row): row is Loose => row != null).map((card) => {
    const set = obj(card.set);
    const priced = tcgdexCents(card, query.parallel);
    const id = str(card.id);
    const name = str(card.name) || query.player;
    const number = str(card.localId);
    const page = `https://www.tcgplayer.com/search/pokemon/product?q=${encodeURIComponent(`${name} ${number}`)}`;
    const links: ValueLink[] = [];
    if (priced) {
      links.push({ source: "TCGdex", label: priced.label, url: page, cents: priced.cents, kind: "market" });
    }
    const image = str(card.image);
    return rank(
      query,
      {
        source: "tcgdex",
        sourceLabel: "TCGdex",
        id: `${lang}:${id}`,
        name,
        setName: str(set.name),
        year: "",
        number,
        image: image ? `${image}/low.webp` : null,
        url: page,
      },
      links,
    );
  });
}

function tcgdexCents(card: Loose, parallel: string): { cents: number; label: string } | null {
  const tcg = obj(obj(card.pricing).tcgplayer);
  const p = parallel.toLowerCase();
  const order = p.includes("reverse")
    ? ["reverse-holofoil", "reverseHolofoil", "holofoil", "normal"]
    : p.includes("holo") || p.includes("foil")
      ? ["holofoil", "reverse-holofoil", "normal"]
      : ["normal", "holofoil", "reverse-holofoil"];
  for (const key of order) {
    const row = obj(tcg[key]);
    const market = dollars(row.marketPrice) ?? dollars(row.midPrice);
    if (market) return { cents: Math.round(market * 100), label: `TCGplayer ${key} (ungraded)` };
  }
  return null;
}

async function priceTcgdex(match: CatalogMatch, parallel: string): Promise<ValueLink[]> {
  const [lang, id] = match.id.split(":");
  if (!lang || !id) return [];
  try {
    const card = obj(await getJson(`https://api.tcgdex.net/v2/${lang}/cards/${encodeURIComponent(id)}`));
    const priced = tcgdexCents(card, parallel);
    if (!priced) return [];
    return [{ source: "TCGdex", label: priced.label, url: match.url, cents: priced.cents, kind: "market" }];
  } catch {
    return [];
  }
}
