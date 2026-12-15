export type Subgrade = {
  key: string;
  label: string;
  score: number;
  note: string;
};

export type MarketView = {
  source: "book" | "model" | "sourced";
  note: string;
  ladder: {
    raw: number;
    psa8: number | null;
    psa9: number | null;
    psa10: number | null;
  };
  low: number | null;
  high: number | null;
  avg: number | null;
  history: { label: string; value: number }[];
  compCount?: number;
  fetchedAt?: string | null;
  links?: ValueLink[];
};

export type ValueLink = {
  source: string;
  label: string;
  url: string;
  cents: number | null;
  kind: "listing" | "loose" | "market" | "search" | "sold" | "asking";
};

export type CatalogMatch = {
  source: "pokemontcg" | "scryfall" | "sportscardspro" | "ygoprodeck" | "optcg" | "lorcast" | "tcgdex";
  sourceLabel: string;
  id: string;
  name: string;
  setName: string;
  year: string;
  number: string;
  image: string | null;
  url: string;
  confidence: "high" | "medium" | "low";
};

export type AiEstimate = {
  cents: number;
  note: string;
};

export type IdentityStatus = "matched" | "unverified" | "slab" | "unread";

export type IdentityBlob = {
  status: IdentityStatus;
  catalog: CatalogMatch | null;
  candidates: CatalogMatch[];
  providerNotes: string[];
  aiEstimate: AiEstimate | null;
  confirmed?: boolean;
  language?: string;
};

export type ScanView = {
  id: string;
  createdAt: string;
  identified: boolean;
  title: string;
  player: string;
  setName: string;
  year: string;
  cardNumber: string;
  parallel: string;
  variant: string;
  category: string;
  sport: string;
  rookie: boolean;
  confidence: number | null;
  psaEstimate: number | null;
  rawScore: number | null;
  psa10: number | null;
  psa9: number | null;
  psa8: number | null;
  subgrades: Subgrade[];
  defectNotes: string[];
  summary: string;
  market: MarketView | null;
  identityStatus: IdentityStatus;
  catalog: CatalogMatch | null;
  candidates: CatalogMatch[];
  providerNotes: string[];
  aiEstimate: AiEstimate | null;
  slab: boolean;
  frontImage: string | null;
  backImage: string | null;
  locked: boolean;
  inVault: boolean;
  query: string;
};

export type PlanInfo = {
  plan: "free" | "pro";
  billing: string;
  sources: { stripe: boolean; whop: boolean; creator: boolean };
  scansUsed: number;
  scanCap: number;
  vaultCount: number;
  vaultCap: number;
  pro: boolean;
};

export type Totals = {
  cards: number;
  copies: number;
  valueCents: number;
  costCents: number | null;
  plCents: number | null;
};

export type DeskData = {
  plan: PlanInfo;
  totals: Totals;
  recent: {
    id: string;
    title: string;
    createdAt: string;
    psaEstimate: number | null;
    identified: boolean;
  }[];
  hits: {
    id: string;
    title: string;
    kind: "above" | "below";
    valueCents: number;
    targetCents: number;
  }[];
};

export type VaultTile = {
  id: string;
  title: string;
  player: string;
  year: string;
  setName: string;
  cardNumber: string;
  category: string;
  image: string | null;
  valueCents: number;
  qty: number;
  condition: string;
  plCents: number | null;
  lock: { reason: "pack" | "listing" | "shipment"; label: string; refId: string } | null;
};

export type VaultList = {
  plan: PlanInfo;
  totals: Totals;
  cards: VaultTile[];
  total: number;
};

export type Holding = {
  id: string;
  title: string;
  player: string;
  setName: string;
  year: string;
  cardNumber: string;
  parallel: string;
  category: string;
  sport: string;
  image: string | null;
  condition: string;
  qty: number;
  purchaseCents: number | null;
  manualCents: number | null;
  valueCents: number;
  notes: string;
  alertAbove: number | null;
  alertBelow: number | null;
  market: MarketView | null;
  marketSource: string | null;
  identityStatus: IdentityStatus;
  catalog: CatalogMatch | null;
  candidates: CatalogMatch[];
  providerNotes: string[];
  aiEstimate: AiEstimate | null;
  slab: boolean;
  psaEstimate: number | null;
  psa10: number | null;
  psa9: number | null;
  psa8: number | null;
  summary: string;
  pro: boolean;
  query: string;
  scanId: string | null;
};

export type AlertRow = {
  id: string;
  title: string;
  valueCents: number;
  above: number | null;
  below: number | null;
  state: "armed" | "above" | "below";
};

export type ApiFail = { ok: false; error: string; code?: string };
export type ApiOk<T> = { ok: true } & T;
