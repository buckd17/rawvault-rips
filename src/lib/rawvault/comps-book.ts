import type { MarketView } from "@/lib/rawvault/types";

export const BOOK_AS_OF = "December 2026";
export const HISTORY_LABELS = ["May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type BookCard = {
  id: string;
  player: string;
  setName: string;
  year: string;
  cardNumber: string;
  category: "sports" | "tcg";
  sport: string;
  /** If the read mentions any of these, do not use this band. */
  reject: string[];
  /** If set, the read must mention one of these. */
  requireAny: string[];
  ladder: { raw: number; psa8: number; psa9: number; psa10: number };
  low: number;
  high: number;
  avg: number;
  history: number[];
  note: string;
};

export type CardQuery = {
  player: string;
  setName: string;
  year: string;
  cardNumber: string;
  parallel: string;
  variant: string;
};

const STOP = new Set(["the", "of", "and", "card", "jr", "sr", "ii", "iii", "iv"]);

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function tokens(s: string): string[] {
  return norm(s)
    .split(" ")
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function yearOf(s: string): string {
  const m = s.match(/19\d{2}|20\d{2}/);
  return m ? m[0] : "";
}

function numKey(s: string): string {
  const raw = s.toLowerCase().replace(/#/g, "").trim();
  const head = raw.split(/[/\s]/)[0] ?? "";
  return head.replace(/^0+(?=\d)/, "");
}

function path(values: number[]): { label: string; value: number }[] {
  return HISTORY_LABELS.map((label, i) => ({
    label,
    value: values[i] ?? values[values.length - 1] ?? 0,
  }));
}

export function bookToMarket(card: BookCard): MarketView {
  return {
    source: "book",
    note: `${card.note} Desk book snapshot, ${BOOK_AS_OF}. Aggregated public-sale band, not a live 20-sale tape.`,
    ladder: { ...card.ladder },
    low: card.low,
    high: card.high,
    avg: card.avg,
    history: path(card.history),
  };
}

export const BOOK: BookCard[] = [
  {
    id: "jordan-86-fleer",
    player: "Michael Jordan",
    setName: "Fleer",
    year: "1986",
    cardNumber: "57",
    category: "sports",
    sport: "basketball",
    reject: ["sticker", "auto", "autograph"],
    requireAny: [],
    ladder: { raw: 28000, psa8: 90000, psa9: 320000, psa10: 1850000 },
    low: 15000,
    high: 50000,
    avg: 30000,
    history: [22000, 23000, 24000, 25000, 26000, 27000, 27500, 28000],
    note: "1986-87 Fleer base RC #57.",
  },
  {
    id: "griffey-89-ud",
    player: "Ken Griffey Jr",
    setName: "Upper Deck",
    year: "1989",
    cardNumber: "1",
    category: "sports",
    sport: "baseball",
    reject: ["auto", "autograph", "tiffany"],
    requireAny: [],
    ladder: { raw: 1800, psa8: 4000, psa9: 9000, psa10: 18000 },
    low: 800,
    high: 3500,
    avg: 2000,
    history: [1500, 1550, 1600, 1650, 1700, 1750, 1780, 1800],
    note: "1989 Upper Deck #1 base.",
  },
  {
    id: "jeter-93-sp",
    player: "Derek Jeter",
    setName: "SP",
    year: "1993",
    cardNumber: "279",
    category: "sports",
    sport: "baseball",
    reject: ["auto", "autograph"],
    requireAny: [],
    ladder: { raw: 8000, psa8: 25000, psa9: 80000, psa10: 250000 },
    low: 4000,
    high: 15000,
    avg: 9000,
    history: [7000, 7200, 7400, 7500, 7600, 7800, 7900, 8000],
    note: "1993 SP foil #279.",
  },
  {
    id: "trout-11-update",
    player: "Mike Trout",
    setName: "Topps Update",
    year: "2011",
    cardNumber: "US175",
    category: "sports",
    sport: "baseball",
    reject: ["auto", "cognac", "platinum", "diamond"],
    requireAny: [],
    ladder: { raw: 25000, psa8: 80000, psa9: 180000, psa10: 450000 },
    low: 12000,
    high: 40000,
    avg: 27000,
    history: [22000, 23000, 23500, 24000, 24500, 24800, 25000, 25000],
    note: "2011 Topps Update #US175 base.",
  },
  {
    id: "ohtani-18-update",
    player: "Shohei Ohtani",
    setName: "Topps Update",
    year: "2018",
    cardNumber: "US1",
    category: "sports",
    sport: "baseball",
    reject: ["auto", "autograph", "gold", "rainbow"],
    requireAny: [],
    ladder: { raw: 3000, psa8: 8000, psa9: 20000, psa10: 55000 },
    low: 1500,
    high: 6000,
    avg: 3400,
    history: [2600, 2700, 2800, 2800, 2900, 2900, 3000, 3000],
    note: "2018 Topps Update #US1 base.",
  },
  {
    id: "lebron-03-chrome",
    player: "LeBron James",
    setName: "Topps Chrome",
    year: "2003",
    cardNumber: "111",
    category: "sports",
    sport: "basketball",
    reject: ["refractor", "xfractor", "gold", "super", "auto", "black"],
    requireAny: [],
    ladder: { raw: 40000, psa8: 120000, psa9: 280000, psa10: 650000 },
    low: 20000,
    high: 70000,
    avg: 45000,
    history: [36000, 37000, 38000, 38000, 39000, 39500, 40000, 40000],
    note: "2003 Topps Chrome base #111, not the refractor.",
  },
  {
    id: "luka-18-prizm",
    player: "Luka Doncic",
    setName: "Prizm",
    year: "2018",
    cardNumber: "280",
    category: "sports",
    sport: "basketball",
    reject: ["silver", "gold", "ice", "choice", "mojo", "red", "blue", "green", "hyper", "tiger", "ruby"],
    requireAny: [],
    ladder: { raw: 4800, psa8: 7500, psa9: 14000, psa10: 42000 },
    low: 3000,
    high: 8000,
    avg: 5200,
    history: [4200, 4300, 4400, 4500, 4600, 4700, 4750, 4800],
    note: "2018 Panini Prizm base #280, not Silver.",
  },
  {
    id: "mahomes-17-prizm",
    player: "Patrick Mahomes",
    setName: "Prizm",
    year: "2017",
    cardNumber: "269",
    category: "sports",
    sport: "football",
    reject: ["silver", "gold", "disco", "choice", "auto", "premium"],
    requireAny: [],
    ladder: { raw: 8000, psa8: 18000, psa9: 40000, psa10: 150000 },
    low: 4000,
    high: 14000,
    avg: 9000,
    history: [7000, 7200, 7400, 7500, 7600, 7800, 7900, 8000],
    note: "2017 Panini Prizm base #269.",
  },
  {
    id: "wemby-23-prizm",
    player: "Victor Wembanyama",
    setName: "Prizm",
    year: "2023",
    cardNumber: "136",
    category: "sports",
    sport: "basketball",
    reject: ["silver", "ice", "gold", "disco", "choice", "manga"],
    requireAny: [],
    ladder: { raw: 2500, psa8: 5000, psa9: 9000, psa10: 22000 },
    low: 1200,
    high: 4500,
    avg: 2800,
    history: [4000, 3600, 3400, 3200, 3000, 2800, 2600, 2500],
    note: "2023 Prizm base. Rookie prices still move.",
  },
  {
    id: "bedard-23-yg",
    player: "Connor Bedard",
    setName: "Young Guns",
    year: "2023",
    cardNumber: "451",
    category: "sports",
    sport: "hockey",
    reject: ["canvas", "exclusive", "french", "clear", "deluxe", "aceto"],
    requireAny: [],
    ladder: { raw: 2000, psa8: 4000, psa9: 8000, psa10: 18000 },
    low: 1000,
    high: 3500,
    avg: 2200,
    history: [3500, 3200, 2800, 2600, 2400, 2200, 2100, 2000],
    note: "2023-24 Upper Deck Young Guns base, not Canvas or Exclusive.",
  },
  {
    id: "messi-04-mega",
    player: "Lionel Messi",
    setName: "Mega Cracks",
    year: "2004",
    cardNumber: "71",
    category: "sports",
    sport: "soccer",
    reject: ["auto", "barca"],
    requireAny: [],
    ladder: { raw: 15000, psa8: 40000, psa9: 90000, psa10: 250000 },
    low: 7000,
    high: 28000,
    avg: 17000,
    history: [13000, 13500, 14000, 14200, 14500, 14800, 15000, 15000],
    note: "2004 Panini Mega Cracks #71. Confirm the exact issue before you slab.",
  },
  {
    id: "charizard-base-4",
    player: "Charizard",
    setName: "Base Set",
    year: "1999",
    cardNumber: "4",
    category: "tcg",
    sport: "pokemon",
    reject: ["shadowless", "1st", "first edition", "celebrations", "shiny", "japanese"],
    requireAny: [],
    ladder: { raw: 45000, psa8: 120000, psa9: 280000, psa10: 1500000 },
    low: 20000,
    high: 80000,
    avg: 50000,
    history: [40000, 41000, 42000, 43000, 44000, 44500, 45000, 45000],
    note: "Base Set unlimited holo 4/102. Not shadowless. Not 1st edition.",
  },
  {
    id: "charizard-151",
    player: "Charizard",
    setName: "151",
    year: "2023",
    cardNumber: "199",
    category: "tcg",
    sport: "pokemon",
    reject: ["japanese", "chinese", "promo"],
    requireAny: ["151"],
    ladder: { raw: 12000, psa8: 18000, psa9: 28000, psa10: 55000 },
    low: 7000,
    high: 18000,
    avg: 13000,
    history: [18000, 16000, 15000, 14000, 13500, 13000, 12500, 12000],
    note: "Pokémon 151 Charizard ex special illustration rare, English assumption.",
  },
  {
    id: "blue-eyes-lob",
    player: "Blue-Eyes White Dragon",
    setName: "Legend of Blue Eyes",
    year: "2002",
    cardNumber: "LOB-001",
    category: "tcg",
    sport: "yugioh",
    reject: ["1st", "first edition", "sdk", "dds"],
    requireAny: [],
    ladder: { raw: 15000, psa8: 28000, psa9: 40000, psa10: 120000 },
    low: 6000,
    high: 25000,
    avg: 16000,
    history: [14000, 14200, 14500, 14600, 14800, 14900, 15000, 15000],
    note: "LOB-001 unlimited. 1st edition is a different band and is excluded.",
  },
  {
    id: "black-lotus",
    player: "Black Lotus",
    setName: "Unlimited",
    year: "1993",
    cardNumber: "",
    category: "tcg",
    sport: "magic",
    reject: ["alpha", "beta", "collector", "summer"],
    requireAny: ["unlimited"],
    ladder: { raw: 1800000, psa8: 3500000, psa9: 5500000, psa10: 12000000 },
    low: 1200000,
    high: 2800000,
    avg: 2000000,
    history: [1600000, 1650000, 1700000, 1720000, 1750000, 1780000, 1800000, 1800000],
    note: "Unlimited Black Lotus only. Alpha and Beta are not this band.",
  },
  {
    id: "luffy-op01",
    player: "Monkey D. Luffy",
    setName: "Romance Dawn",
    year: "2022",
    cardNumber: "OP01-003",
    category: "tcg",
    sport: "onepiece",
    reject: ["alt", "alternate", "manga", "wanted", "serial", "leader alt"],
    requireAny: [],
    ladder: { raw: 4000, psa8: 7000, psa9: 12000, psa10: 28000 },
    low: 2000,
    high: 7000,
    avg: 4500,
    history: [6000, 5500, 5000, 4800, 4500, 4300, 4100, 4000],
    note: "OP01-003 base leader. Not the manga rare or alt art.",
  },
  {
    id: "elsa-enchanted",
    player: "Elsa",
    setName: "The First Chapter",
    year: "2023",
    cardNumber: "204",
    category: "tcg",
    sport: "lorcana",
    reject: ["cold", "steel", "common"],
    requireAny: ["enchanted"],
    ladder: { raw: 28000, psa8: 40000, psa9: 65000, psa10: 90000 },
    low: 16000,
    high: 45000,
    avg: 30000,
    history: [35000, 33000, 32000, 31000, 30000, 29000, 28500, 28000],
    note: "Enchanted Elsa, The First Chapter. A common Elsa is not this band.",
  },
];

export function matchBook(query: CardQuery): BookCard | null {
  const blob = norm(
    `${query.player} ${query.setName} ${query.year} ${query.cardNumber} ${query.parallel} ${query.variant}`,
  );
  if (!blob) return null;

  let best: { card: BookCard; score: number } | null = null;
  for (const card of BOOK) {
    if (card.reject.some((word) => blob.includes(norm(word)))) continue;
    if (card.requireAny.length > 0 && !card.requireAny.some((word) => blob.includes(norm(word)))) {
      continue;
    }
    const must = tokens(card.player).filter((t) => t.length >= 4);
    if (must.length === 0 || !must.every((t) => blob.includes(t))) continue;

    let score = 0.4;
    const yq = yearOf(query.year);
    const yc = yearOf(card.year);
    if (yq && yc) {
      if (yq !== yc) continue;
      score += 0.25;
    }
    const nq = numKey(query.cardNumber);
    const nc = numKey(card.cardNumber);
    if (nq && nc) {
      if (nq !== nc) continue;
      score += 0.25;
    }
    const setTokens = tokens(card.setName).filter((t) => t.length > 2);
    if (setTokens.some((t) => blob.includes(t))) score += 0.15;
    if (!best || score > best.score) best = { card, score };
  }
  return best && best.score >= 0.75 ? best.card : null;
}
