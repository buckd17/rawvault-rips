import type { CatalogMatch } from "./types.ts";
import { catalogFamily } from "./value-math.ts";

export const SCAN_CATEGORIES = [
  { id: "sports", label: "Sports", language: false },
  { id: "pokemon", label: "Pokemon", language: true },
  { id: "mtg", label: "MTG", language: true },
  { id: "yugioh", label: "Yu-Gi-Oh", language: true },
  { id: "onepiece", label: "One Piece", language: true },
  { id: "lorcana", label: "Lorcana", language: true },
  { id: "other", label: "Other TCG", language: true },
] as const;

export type ScanCategoryId = (typeof SCAN_CATEGORIES)[number]["id"];

export const SCAN_LANGUAGES = [
  { id: "en", label: "EN" },
  { id: "ja", label: "JP" },
  { id: "zh", label: "CN" },
  { id: "ko", label: "KR" },
] as const;

export type ScanLanguageId = (typeof SCAN_LANGUAGES)[number]["id"];

export type Desk = "sports" | "pokemon" | "mtg" | "yugioh" | "onepiece" | "lorcana";

const CATEGORY_IDS = new Set<string>(SCAN_CATEGORIES.map((row) => row.id));
const LANGUAGE_IDS = new Set<string>(SCAN_LANGUAGES.map((row) => row.id));

export function isScanCategory(value: string): value is ScanCategoryId {
  return CATEGORY_IDS.has(value);
}

export function isScanLanguage(value: string): value is ScanLanguageId {
  return LANGUAGE_IDS.has(value);
}

export function categoryLabel(id: string): string {
  return SCAN_CATEGORIES.find((row) => row.id === id)?.label ?? "Sports";
}

export function languageLabel(id: string): string {
  return SCAN_LANGUAGES.find((row) => row.id === id)?.label ?? "EN";
}

/** Which catalogs to query. A chosen desk does not fan out. Legacy rows still do. */
export function desksFor(category: string | undefined, game: string): Desk[] {
  const cat = (category ?? "").trim().toLowerCase();
  if (cat === "pokemon") return ["pokemon"];
  if (cat === "mtg" || cat === "magic") return ["mtg"];
  if (cat === "yugioh" || cat === "yu-gi-oh" || cat === "ygo") return ["yugioh"];
  if (cat === "onepiece" || cat === "one-piece" || cat === "one piece") return ["onepiece"];
  if (cat === "lorcana") return ["lorcana"];
  if (cat === "sports") return ["sports"];
  if (cat === "other") return ["pokemon", "mtg", "yugioh", "onepiece", "lorcana", "sports"];
  const family = catalogFamily(game, cat);
  if (family === "pokemon") return ["pokemon", "sports"];
  if (family === "magic") return ["mtg", "sports"];
  if (cat === "tcg") return ["pokemon", "mtg", "yugioh", "onepiece", "lorcana"];
  return ["sports"];
}

/** Cache key game. Sports keeps the sport name so old keys still hit. */
export function routeGame(category: string | undefined, game: string): string {
  const desks = desksFor(category, game);
  if (desks.length === 1) {
    if (desks[0] === "sports") return game || "cards";
    if (desks[0] === "mtg") return "magic";
    return desks[0];
  }
  const family = catalogFamily(game, category ?? "");
  return family === "cards" ? game || "cards" : family;
}

export function deskFields(
  category: string,
  read: { category: string; sport: string },
): { category: string; sport: string } {
  if (!category) {
    return { category: read.category === "tcg" ? "tcg" : "sports", sport: read.sport };
  }
  if (category === "sports") return { category: "sports", sport: read.sport || "sports" };
  if (category === "mtg") return { category: "tcg", sport: "magic" };
  if (category === "other") return { category: "tcg", sport: read.sport || "other" };
  return { category: "tcg", sport: category };
}

export function visionHint(category: string, language: string): string {
  const lang = SCAN_LANGUAGES.find((row) => row.id === language);
  const spoken =
    language === "ja" ? "Japanese" : language === "zh" ? "Chinese" : language === "ko" ? "Korean" : "English";
  return `The collector set the desk to ${categoryLabel(category)} and the printed language to ${lang?.label ?? "EN"} (${spoken}). Identify that game. Read the printed language. Put the card name in player. Put the printed parallel or rarity in parallel. Market numbers stay an unsourced guess and are not the price.`;
}

const PARALLELS: Record<ScanCategoryId, string[]> = {
  sports: ["Base", "Silver", "Gold", "Refractor", "Prizm", "Mojo", "Wave", "Holo", "Optic", "Cracked Ice"],
  pokemon: ["Base", "Holo", "Reverse Holo", "Full Art", "Alt Art", "Illustration Rare"],
  mtg: ["Nonfoil", "Foil", "Etched", "Borderless", "Extended Art", "Showcase"],
  yugioh: ["Common", "Rare", "Super Rare", "Ultra Rare", "Secret Rare", "Starlight"],
  onepiece: ["Base", "Parallel", "Alternate Art", "Special", "Manga", "Wanted"],
  lorcana: ["Base", "Foil", "Enchanted", "Epic", "Iconic"],
  other: ["Base", "Foil", "Holo", "Alternate Art"],
};

export function parallelsFor(category: string, current: string): string[] {
  const id = isScanCategory(category) ? category : category === "magic" ? "mtg" : "other";
  const list = PARALLELS[id] ?? PARALLELS.other;
  const trimmed = current.trim();
  if (!trimmed) return list;
  if (list.some((row) => row.toLowerCase() === trimmed.toLowerCase())) return list;
  return [trimmed, ...list];
}

/** Close matches under the top hit: the 2nd through 5th catalog rows. */
export function alternateMatches(catalog: CatalogMatch | null, candidates: CatalogMatch[]): CatalogMatch[] {
  const rest = catalog
    ? candidates.filter((row) => row.source !== catalog.source || row.id !== catalog.id)
    : candidates.slice(1);
  return rest.slice(0, 4);
}

export function scryfallLang(language: string | undefined): string | null {
  if (!language) return null;
  if (language === "zh") return "zhs";
  if (language === "en" || language === "ja" || language === "ko") return language;
  return null;
}

export function tcgdexLang(language: string | undefined): string {
  if (language === "ja") return "ja";
  if (language === "zh") return "zh-cn";
  if (language === "ko") return "ko";
  return "en";
}
