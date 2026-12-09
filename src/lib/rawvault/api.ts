import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { cardQuery } from "@/lib/rawvault/affiliates";
import { bookToMarket, matchBook, type CardQuery } from "@/lib/rawvault/comps-book";
import { cashAppUrl } from "@/lib/rawvault/cashapp";
import { grantCreator } from "@/lib/rawvault/creator";
import { clip } from "@/lib/rawvault/format";
import { caps, MONTHLY_CENTS, YEARLY_CENTS } from "@/lib/rawvault/limits";
import { extractJson, parseAi, VISION_PROMPT, type AiRead } from "@/lib/rawvault/parse-ai";
import type {
  AlertRow,
  ApiFail,
  DeskData,
  Holding,
  MarketView,
  PlanInfo,
  ScanView,
  Subgrade,
  Totals,
  VaultList,
  VaultTile,
} from "@/lib/rawvault/types";

type Profile = {
  plan: string;
  billing: string;
  scans_today: number;
};

type SlimRow = {
  qty: number;
  purchase_cents: number | null;
  raw_cents: number;
  active_cents: number;
};

function asJson<T>(v: unknown): T | null {
  if (v == null) return null;
  if (typeof v === "string") {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

function stamp(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  return typeof v === "string" ? v : "";
}

function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function nOrNull(v: unknown): number | null {
  if (v == null || v === "") return null;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : null;
}

function safeImage(v: unknown): string | null {
  return typeof v === "string" && v.startsWith("data:image/") ? v : null;
}

function assertImage(data: string, label: string) {
  if (
    !data.startsWith("data:image/jpeg") &&
    !data.startsWith("data:image/png") &&
    !data.startsWith("data:image/webp")
  ) {
    throw new Error(`${label} must be a JPEG, PNG, or WebP.`);
  }
  if (data.length > 1_600_000) throw new Error(`${label} is too large.`);
}

function isId(id: string): boolean {
  return /^[a-zA-Z0-9-]{8,80}$/.test(id);
}

function buildTitle(parts: { year: string; setName: string; player: string; cardNumber: string }): string {
  const num = parts.cardNumber ? `#${parts.cardNumber.replace(/^#/, "")}` : "";
  return [parts.year, parts.setName, parts.player, num].filter(Boolean).join(" ") || "Unread card";
}

function pricePair(market: MarketView | null, _condition: string, manual: number | null) {
  const raw = market?.ladder.raw ?? 0;
  if (manual != null) return { raw, active: manual };
  return { raw, active: raw };
}

function presentMarket(market: MarketView | null, _pro: boolean): MarketView | null {
  return market;
}

function summarize(rows: SlimRow[], pro: boolean): Totals {
  let cards = 0;
  let copies = 0;
  let valueCents = 0;
  let costCents = 0;
  let costValue = 0;
  let withCost = false;
  for (const row of rows) {
    cards += 1;
    const qty = Math.max(1, n(row.qty));
    copies += qty;
    const unit = pro ? n(row.active_cents) : n(row.raw_cents);
    valueCents += unit * qty;
    if (row.purchase_cents != null) {
      withCost = true;
      costCents += n(row.purchase_cents) * qty;
      costValue += unit * qty;
    }
  }
  return {
    cards,
    copies,
    valueCents,
    costCents: withCost ? costCents : null,
    plCents: withCost ? costValue - costCents : null,
  };
}

async function ensureProfile(sql: Sql, userId: string): Promise<Profile> {
  await grantCreator(sql, userId);
  await sql`insert into vault_profiles (user_id) values (${userId}) on conflict (user_id) do nothing`;
  await sql`update vault_profiles set scans_today = 0, scans_day = current_date where user_id = ${userId} and scans_day <> current_date`;
  const rows = await sql<Profile>`select plan, billing, scans_today from vault_profiles where user_id = ${userId}`;
  return rows[0] ?? { plan: "free", billing: "none", scans_today: 0 };
}

async function vaultCount(sql: Sql, userId: string): Promise<number> {
  const rows = await sql<{ n: number }>`select count(*)::int as n from vault_cards where user_id = ${userId}`;
  return n(rows[0]?.n);
}

async function loadPlan(sql: Sql, userId: string): Promise<PlanInfo> {
  const profile = await ensureProfile(sql, userId);
  const cap = caps(profile.plan);
  return {
    plan: cap.plan,
    billing: profile.billing || "none",
    scansUsed: n(profile.scans_today),
    scanCap: cap.scanCap,
    vaultCount: await vaultCount(sql, userId),
    vaultCap: cap.vaultCap,
    pro: cap.pro,
  };
}

async function chargeScan(sql: Sql, userId: string, cap: number): Promise<number | null> {
  const rows = await sql<{ scans_today: number }>`
    update vault_profiles
    set scans_today = scans_today + 1
    where user_id = ${userId} and scans_today < ${cap}
    returning scans_today
  `;
  return rows[0] ? n(rows[0].scans_today) : null;
}

async function refundScan(sql: Sql, userId: string) {
  await sql`update vault_profiles set scans_today = greatest(0, scans_today - 1) where user_id = ${userId}`;
}

function fail(error: string, code?: string): ApiFail {
  return { ok: false, error, code };
}

async function callModel(content: unknown, maxTokens: number): Promise<string> {
  const apiKey = process.env.XAI_API_KEY;
  if (!apiKey) throw new Error("The vision desk is offline in this environment.");
  let lastStatus = 0;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: AbortSignal.timeout(55000),
      body: JSON.stringify({
        model: "grok-4.5",
        temperature: 0.2,
        max_tokens: maxTokens,
        messages: [
          { role: "system", content: "You return only JSON. No markdown." },
          { role: "user", content },
        ],
      }),
    });
    lastStatus = res.status;
    if (res.ok) {
      const body = (await res.json()) as {
        choices?: { message?: { content?: string } }[];
      };
      const text = body.choices?.[0]?.message?.content ?? "";
      if (!text) throw new Error("The vision desk returned an empty read.");
      return text;
    }
    if (res.status !== 429 && res.status < 500) break;
  }
  throw new Error(`The vision desk failed (${lastStatus}). Try the photo again.`);
}

function applyBook(read: AiRead): { market: MarketView | null; source: string | null } {
  const query: CardQuery = {
    player: read.player,
    setName: read.setName,
    year: read.year,
    cardNumber: read.cardNumber,
    parallel: read.parallel,
    variant: read.variant,
  };
  const hit = matchBook(query);
  if (hit) return { market: bookToMarket(hit), source: "book" };
  if (read.market) return { market: read.market, source: "model" };
  return { market: null, source: null };
}

function toScanView(row: Record<string, unknown>, pro: boolean): ScanView {
  const player = String(row.player ?? "");
  const setName = String(row.set_name ?? "");
  const year = String(row.year ?? "");
  const cardNumber = String(row.card_number ?? "");
  const parallel = String(row.parallel ?? "");
  const market = presentMarket(asJson<MarketView>(row.market), pro);
  const subgrades = (asJson<Subgrade[]>(row.subgrades) ?? []).map((s) => ({
    key: clip(s.key, 24),
    label: clip(s.label, 24),
    score: n(s.score),
    note: pro ? clip(s.note, 180) : "",
  }));
  const defects = (asJson<string[]>(row.defect_notes) ?? []).map((d) => clip(d, 180)).filter(Boolean);
  const summary = clip(row.summary, pro ? 500 : 180);
  return {
    id: String(row.id),
    createdAt: stamp(row.created_at),
    identified: Boolean(row.identified),
    title: buildTitle({ year, setName, player, cardNumber }),
    player,
    setName,
    year,
    cardNumber,
    parallel,
    variant: String(row.variant ?? ""),
    category: String(row.category ?? ""),
    sport: String(row.sport ?? ""),
    rookie: Boolean(row.rookie),
    confidence: nOrNull(row.confidence),
    psaEstimate: nOrNull(row.psa_estimate),
    rawScore: nOrNull(row.raw_score),
    psa10: pro ? nOrNull(row.psa10_prob) : null,
    psa9: pro ? nOrNull(row.psa9_prob) : null,
    psa8: pro ? nOrNull(row.psa8_prob) : null,
    subgrades,
    defectNotes: pro ? defects : defects.slice(0, 1),
    summary,
    market,
    frontImage: safeImage(row.front_image),
    backImage: safeImage(row.back_image),
    locked: !pro,
    inVault: Boolean(row.in_vault),
    query: cardQuery({ year, setName, player, cardNumber, parallel }),
  };
}

export const getPlan = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<PlanInfo> => {
    const sql = await getSql();
    return loadPlan(sql, context.userId);
  });

export const getDesk = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<DeskData> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const slim = await sql<SlimRow>`
      select qty, purchase_cents, raw_cents, active_cents
      from vault_cards where user_id = ${context.userId}
    `;
    const recent = await sql<{
      id: string;
      player: string;
      set_name: string;
      year: string;
      card_number: string;
      created_at: unknown;
      psa_estimate: number | null;
      identified: boolean;
    }>`
      select id, player, set_name, year, card_number, created_at, psa_estimate, identified
      from scans where user_id = ${context.userId}
      order by created_at desc limit 8
    `;
    const hitRows = await sql<{
      id: string;
      title: string;
      active_cents: number;
      alert_above_cents: number | null;
      alert_below_cents: number | null;
    }>`
      select id, title, active_cents, alert_above_cents, alert_below_cents
      from vault_cards
      where user_id = ${context.userId}
        and (
          (alert_above_cents is not null and active_cents >= alert_above_cents)
          or (alert_below_cents is not null and active_cents <= alert_below_cents)
        )
      order by updated_at desc
      limit 8
    `;
    return {
      plan,
      totals: summarize(slim, plan.pro),
      recent: recent.map((row) => ({
        id: row.id,
        title: buildTitle({
          year: row.year ?? "",
          setName: row.set_name ?? "",
          player: row.player ?? "",
          cardNumber: row.card_number ?? "",
        }),
        createdAt: stamp(row.created_at),
        psaEstimate: nOrNull(row.psa_estimate),
        identified: Boolean(row.identified),
      })),
      hits: hitRows.map((row) => {
        const above = row.alert_above_cents != null && n(row.active_cents) >= n(row.alert_above_cents);
        return {
          id: row.id,
          title: row.title,
          kind: above ? ("above" as const) : ("below" as const),
          valueCents: n(row.active_cents),
          targetCents: above ? n(row.alert_above_cents) : n(row.alert_below_cents),
        };
      }),
    };
  });

function parseScanInput(input: unknown): { front: string; back: string | null } {
  const row = input && typeof input === "object" ? (input as { front?: unknown; back?: unknown }) : {};
  if (typeof row.front !== "string" || !row.front) throw new Error("A front photo is required.");
  assertImage(row.front, "Front");
  if (row.back == null || row.back === "") return { front: row.front, back: null };
  if (typeof row.back !== "string") throw new Error("Back photo was unreadable.");
  assertImage(row.back, "Back");
  return { front: row.front, back: row.back };
}

export const scanCard = createServerFn({ method: "POST" })
  .validator(parseScanInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const charged = await chargeScan(sql, context.userId, plan.scanCap);
    if (charged == null) {
      return fail(
        plan.pro
          ? "Fair-use cap for today is spent. The desk resets overnight."
          : "Today's free scans are spent. Pro lifts the cap.",
        "quota",
      );
    }
    try {
      const content: unknown[] = [
        { type: "text", text: VISION_PROMPT },
        { type: "image_url", image_url: { url: data.front, detail: "high" } },
      ];
      if (data.back) {
        content.push({ type: "image_url", image_url: { url: data.back, detail: "high" } });
      }
      const text = await callModel(content, 1400);
      const read = parseAi(extractJson(text));
      const priced = applyBook(read);
      const id = crypto.randomUUID();
      await sql`
        insert into scans (
          id, user_id, front_image, back_image, identified, category, sport, player, set_name,
          year, card_number, parallel, variant, rookie, confidence, subgrades, psa_estimate,
          raw_score, psa10_prob, psa9_prob, psa8_prob, defect_notes, summary, market, market_source
        ) values (
          ${id}, ${context.userId}, ${data.front}, ${data.back}, ${read.identified},
          ${read.category}, ${read.sport}, ${read.player}, ${read.setName}, ${read.year},
          ${read.cardNumber}, ${read.parallel}, ${read.variant}, ${read.rookie},
          ${read.confidence}, ${JSON.stringify(read.subgrades)}::jsonb, ${read.psaEstimate},
          ${read.rawScore}, ${read.psa10}, ${read.psa9}, ${read.psa8},
          ${JSON.stringify(read.defectNotes)}::jsonb, ${read.summary},
          ${priced.market ? JSON.stringify(priced.market) : null}::jsonb, ${priced.source}
        )
      `;
      return { ok: true, id };
    } catch (error) {
      await refundScan(sql, context.userId);
      const message = error instanceof Error ? error.message : "The read failed.";
      return fail(message, "ai");
    }
  });

export const getScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!isId(id)) throw new Error("Missing read.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; scan: ScanView; plan: PlanInfo } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const rows = await sql<Record<string, unknown>>`
      select * from scans where id = ${id} and user_id = ${context.userId}
    `;
    const row = rows[0];
    if (!row) return fail("That read is not on this desk.", "missing");
    return { ok: true, scan: toScanView(row, plan.pro), plan };
  });

export const saveScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as { scanId?: unknown; purchase?: unknown }) : {};
    const scanId = typeof row.scanId === "string" ? row.scanId : "";
    if (!isId(scanId)) throw new Error("Missing read.");
    const purchase = typeof row.purchase === "string" ? row.purchase : "";
    return { scanId, purchase };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const existing = await sql<{ id: string }>`
      select id from vault_cards where user_id = ${context.userId} and scan_id = ${data.scanId} limit 1
    `;
    if (existing[0]) return { ok: true, id: existing[0].id };
    if (plan.vaultCount >= plan.vaultCap) {
      return fail(
        plan.pro ? "The vault is at the fair-use entry cap." : "The free vault holds 50 entries. Pro removes the cap.",
        "vault",
      );
    }
    const rows = await sql<Record<string, unknown>>`
      select * from scans where id = ${data.scanId} and user_id = ${context.userId}
    `;
    const scan = rows[0];
    if (!scan) return fail("That read is not on this desk.", "missing");
    const purchase = parseDollars(data.purchase);
    if (data.purchase.trim() && purchase == null) return fail("Purchase price is not a number.");
    const market = asJson<MarketView>(scan.market);
    const prices = pricePair(market, "raw", null);
    const id = crypto.randomUUID();
    const player = String(scan.player ?? "");
    const setName = String(scan.set_name ?? "");
    const year = String(scan.year ?? "");
    const cardNumber = String(scan.card_number ?? "");
    await sql`
      insert into vault_cards (
        id, user_id, scan_id, title, player, set_name, year, card_number, parallel, category, sport,
        image, condition, qty, purchase_cents, raw_cents, active_cents, market, market_source, notes,
        psa_estimate, psa10_prob, psa9_prob, psa8_prob, summary
      ) values (
        ${id}, ${context.userId}, ${data.scanId},
        ${buildTitle({ year, setName, player, cardNumber })},
        ${player}, ${setName}, ${year}, ${cardNumber}, ${String(scan.parallel ?? "")},
        ${String(scan.category ?? "")}, ${String(scan.sport ?? "")}, ${safeImage(scan.front_image)},
        ${"raw"}, ${1}, ${purchase}, ${prices.raw}, ${prices.active},
        ${market ? JSON.stringify(market) : null}::jsonb, ${scan.market_source ?? null}, ${""},
        ${nOrNull(scan.psa_estimate)}, ${nOrNull(scan.psa10_prob)}, ${nOrNull(scan.psa9_prob)},
        ${nOrNull(scan.psa8_prob)}, ${clip(scan.summary, 500)}
      )
    `;
    await sql`update scans set in_vault = true where id = ${data.scanId} and user_id = ${context.userId}`;
    return { ok: true, id };
  });

function parseDollars(input: string): number | null {
  const t = input.trim();
  if (!t) return null;
  const value = Number(t.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
  return Math.round(value * 100);
}

function parseManual(input: unknown): { player: string; setName: string; year: string; cardNumber: string; parallel: string; category: string; sport: string; purchase: string; manual: string; image: string | null } {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const str = (key: string, max: number) => clip(row[key], max);
  const image = typeof row.image === "string" && row.image ? row.image : null;
  if (image) assertImage(image, "Photo");
  const category = str("category", 16) === "tcg" ? "tcg" : "sports";
  return {
    player: str("player", 80),
    setName: str("setName", 80),
    year: str("year", 12),
    cardNumber: str("cardNumber", 24),
    parallel: str("parallel", 80),
    category,
    sport: str("sport", 32),
    purchase: str("purchase", 20),
    manual: str("manual", 20),
    image,
  };
}

export const addManual = createServerFn({ method: "POST" })
  .validator(parseManual)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string } | ApiFail> => {
    if (!data.player && !data.setName) return fail("Name the player or the set.");
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    if (plan.vaultCount >= plan.vaultCap) {
      return fail(
        plan.pro ? "The vault is at the fair-use entry cap." : "The free vault holds 50 entries. Pro removes the cap.",
        "vault",
      );
    }
    const purchase = parseDollars(data.purchase);
    const manual = parseDollars(data.manual);
    if (data.purchase.trim() && purchase == null) return fail("Purchase price is not a number.");
    if (data.manual.trim() && manual == null) return fail("Manual value is not a number.");
    const hit = matchBook({
      player: data.player,
      setName: data.setName,
      year: data.year,
      cardNumber: data.cardNumber,
      parallel: data.parallel,
      variant: "",
    });
    const market = hit ? bookToMarket(hit) : null;
    const prices = pricePair(market, "raw", manual);
    const id = crypto.randomUUID();
    await sql`
      insert into vault_cards (
        id, user_id, title, player, set_name, year, card_number, parallel, category, sport, image,
        condition, qty, purchase_cents, manual_cents, raw_cents, active_cents, market, market_source, notes
      ) values (
        ${id}, ${context.userId},
        ${buildTitle(data)},
        ${data.player}, ${data.setName}, ${data.year}, ${data.cardNumber}, ${data.parallel},
        ${data.category}, ${data.sport}, ${data.image}, ${"raw"}, ${1}, ${purchase}, ${manual},
        ${prices.raw}, ${prices.active}, ${market ? JSON.stringify(market) : null}::jsonb,
        ${market ? "book" : null}, ${""}
      )
    `;
    return { ok: true, id };
  });

function parseList(input: unknown): { q: string; category: string; sort: string; offset: number } {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const category = row.category === "sports" || row.category === "tcg" ? row.category : "";
  const sort = row.sort === "value" ? "value" : "new";
  const offset = Math.min(5000, Math.max(0, Math.floor(n(row.offset))));
  return { q: clip(row.q, 80), category, sort, offset };
}

export const listVault = createServerFn({ method: "POST" })
  .validator(parseList)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<VaultList> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const like = `%${data.q.replace(/[%_]/g, "")}%`;
    const slim = await sql<SlimRow>`
      select qty, purchase_cents, raw_cents, active_cents
      from vault_cards where user_id = ${context.userId}
    `;
    const totalRows = await sql<{ n: number }>`
      select count(*)::int as n from vault_cards
      where user_id = ${context.userId}
        and (${data.category} = '' or category = ${data.category})
        and (
          ${data.q} = '' or title ilike ${like} or set_name ilike ${like}
          or year ilike ${like} or card_number ilike ${like} or player ilike ${like}
        )
    `;
    const rows = await sql<{
      id: string;
      title: string;
      player: string;
      year: string;
      set_name: string;
      card_number: string;
      category: string;
      image: string | null;
      qty: number;
      condition: string;
      purchase_cents: number | null;
      raw_cents: number;
      active_cents: number;
    }>`
      select id, title, player, year, set_name, card_number, category, image, qty, condition,
             purchase_cents, raw_cents, active_cents
      from vault_cards
      where user_id = ${context.userId}
        and (${data.category} = '' or category = ${data.category})
        and (
          ${data.q} = '' or title ilike ${like} or set_name ilike ${like}
          or year ilike ${like} or card_number ilike ${like} or player ilike ${like}
        )
      order by
        case when ${data.sort} = 'value'
          then (case when ${plan.pro} then active_cents else raw_cents end)
          else 0 end desc,
        created_at desc
      limit 24 offset ${data.offset}
    `;
    const cards: VaultTile[] = rows.map((row) => {
      const value = plan.pro ? n(row.active_cents) : n(row.raw_cents);
      const qty = Math.max(1, n(row.qty));
      return {
        id: row.id,
        title: row.title,
        player: row.player ?? "",
        year: row.year ?? "",
        setName: row.set_name ?? "",
        cardNumber: row.card_number ?? "",
        category: row.category ?? "",
        image: safeImage(row.image),
        valueCents: value,
        qty,
        condition: row.condition ?? "raw",
        plCents: row.purchase_cents == null ? null : (value - n(row.purchase_cents)) * qty,
      };
    });
    return { plan, totals: summarize(slim, plan.pro), cards, total: n(totalRows[0]?.n) };
  });

function toHolding(row: Record<string, unknown>, pro: boolean): Holding {
  const market = presentMarket(asJson<MarketView>(row.market), pro);
  const value = pro ? n(row.active_cents) : n(row.raw_cents);
  const player = String(row.player ?? "");
  const setName = String(row.set_name ?? "");
  const year = String(row.year ?? "");
  const cardNumber = String(row.card_number ?? "");
  const parallel = String(row.parallel ?? "");
  return {
    id: String(row.id),
    title: String(row.title ?? ""),
    player,
    setName,
    year,
    cardNumber,
    parallel,
    category: String(row.category ?? ""),
    sport: String(row.sport ?? ""),
    image: safeImage(row.image),
    condition: String(row.condition ?? "raw"),
    qty: Math.max(1, n(row.qty)),
    purchaseCents: nOrNull(row.purchase_cents),
    manualCents: nOrNull(row.manual_cents),
    valueCents: value,
    notes: String(row.notes ?? ""),
    alertAbove: pro ? nOrNull(row.alert_above_cents) : null,
    alertBelow: pro ? nOrNull(row.alert_below_cents) : null,
    market,
    marketSource: row.market_source == null ? null : String(row.market_source),
    psaEstimate: nOrNull(row.psa_estimate),
    psa10: pro ? nOrNull(row.psa10_prob) : null,
    psa9: pro ? nOrNull(row.psa9_prob) : null,
    psa8: pro ? nOrNull(row.psa8_prob) : null,
    summary: pro ? clip(row.summary, 500) : clip(row.summary, 180),
    pro,
    query: cardQuery({ year, setName, player, cardNumber, parallel }),
    scanId: row.scan_id == null ? null : String(row.scan_id),
  };
}

export const getHolding = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!isId(id)) throw new Error("Missing card.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; card: Holding } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const rows = await sql<Record<string, unknown>>`
      select * from vault_cards where id = ${id} and user_id = ${context.userId}
    `;
    if (!rows[0]) return fail("That card is not in your vault.", "missing");
    return { ok: true, card: toHolding(rows[0], plan.pro) };
  });

function parseUpdate(input: unknown) {
  const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const id = typeof row.id === "string" ? row.id : "";
  if (!isId(id)) throw new Error("Missing card.");
  const condition = ["raw", "lp", "mp", "hp", "dmg"].includes(String(row.condition)) ? String(row.condition) : "raw";
  return {
    id,
    title: clip(row.title, 120),
    condition,
    qty: Math.min(99, Math.max(1, Math.floor(n(row.qty) || 1))),
    purchase: clip(row.purchase, 20),
    manual: clip(row.manual, 20),
    notes: clip(row.notes, 500),
    alertAbove: clip(row.alertAbove, 20),
    alertBelow: clip(row.alertBelow, 20),
  };
}

export const updateHolding = createServerFn({ method: "POST" })
  .validator(parseUpdate)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true } | ApiFail> => {
    if (!data.title) return fail("A card needs a title.");
    const purchase = parseDollars(data.purchase);
    const manual = parseDollars(data.manual);
    if (data.purchase.trim() && purchase == null) return fail("Purchase price is not a number.");
    if (data.manual.trim() && manual == null) return fail("Manual value is not a number.");
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const rows = await sql<Record<string, unknown>>`
      select condition, market, alert_above_cents, alert_below_cents
      from vault_cards where id = ${data.id} and user_id = ${context.userId}
    `;
    const current = rows[0];
    if (!current) return fail("That card is not in your vault.", "missing");
    let condition = data.condition;
    let alertAbove = parseDollars(data.alertAbove);
    let alertBelow = parseDollars(data.alertBelow);
    if (data.alertAbove.trim() && alertAbove == null) return fail("Alert price is not a number.");
    if (data.alertBelow.trim() && alertBelow == null) return fail("Alert price is not a number.");
    if (!plan.pro) {
      condition = String(current.condition ?? "raw");
      alertAbove = nOrNull(current.alert_above_cents);
      alertBelow = nOrNull(current.alert_below_cents);
    }
    const market = asJson<MarketView>(current.market);
    const prices = pricePair(market, condition, manual);
    await sql`
      update vault_cards set
        title = ${data.title},
        condition = ${condition},
        qty = ${data.qty},
        purchase_cents = ${purchase},
        manual_cents = ${manual},
        notes = ${data.notes},
        alert_above_cents = ${alertAbove},
        alert_below_cents = ${alertBelow},
        raw_cents = ${prices.raw},
        active_cents = ${prices.active},
        updated_at = now()
      where id = ${data.id} and user_id = ${context.userId}
    `;
    return { ok: true };
  });

export const deleteHolding = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!isId(id)) throw new Error("Missing card.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const locked = await sql<{ id: string }>`
      select pc.id from pack_cards pc
      join packs p on p.id = pc.pack_id
      where pc.vault_card_id = ${id}
        and p.maker_id = ${context.userId}
        and p.status in ('open', 'held')
      limit 1
    `;
    if (locked[0]) return fail("That card is sealed in a pack. Pull the pack before you delete it.");
    const rows = await sql<{ scan_id: string | null }>`
      delete from vault_cards where id = ${id} and user_id = ${context.userId} returning scan_id
    `;
    if (!rows[0]) return fail("That card is not in your vault.", "missing");
    if (rows[0].scan_id) {
      await sql`update scans set in_vault = false where id = ${rows[0].scan_id} and user_id = ${context.userId}`;
    }
    return { ok: true };
  });

export const listAlerts = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; pro: boolean; alerts: AlertRow[] } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    if (!plan.pro) return fail("Price alerts are a Pro tool.", "pro");
    const rows = await sql<{
      id: string;
      title: string;
      active_cents: number;
      alert_above_cents: number | null;
      alert_below_cents: number | null;
    }>`
      select id, title, active_cents, alert_above_cents, alert_below_cents
      from vault_cards
      where user_id = ${context.userId}
        and (alert_above_cents is not null or alert_below_cents is not null)
      order by updated_at desc
    `;
    const alerts: AlertRow[] = rows.map((row) => {
      const value = n(row.active_cents);
      const above = nOrNull(row.alert_above_cents);
      const below = nOrNull(row.alert_below_cents);
      const state = above != null && value >= above ? "above" : below != null && value <= below ? "below" : "armed";
      return { id: row.id, title: row.title, valueCents: value, above, below, state };
    });
    return { ok: true, pro: true, alerts };
  });

export const repriceHolding = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!isId(id)) throw new Error("Missing card.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true; mode: "book" | "model" } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const rows = await sql<Record<string, unknown>>`
      select * from vault_cards where id = ${id} and user_id = ${context.userId}
    `;
    const card = rows[0];
    if (!card) return fail("That card is not in your vault.", "missing");
    const hit = matchBook({
      player: String(card.player ?? ""),
      setName: String(card.set_name ?? ""),
      year: String(card.year ?? ""),
      cardNumber: String(card.card_number ?? ""),
      parallel: String(card.parallel ?? ""),
      variant: "",
    });
    if (hit || card.market_source === "book") {
      const market = hit ? bookToMarket(hit) : asJson<MarketView>(card.market);
      if (market && hit) {
        const prices = pricePair(market, String(card.condition ?? "raw"), nOrNull(card.manual_cents));
        await sql`
          update vault_cards set market = ${JSON.stringify(market)}::jsonb, market_source = 'book',
            raw_cents = ${prices.raw}, active_cents = ${prices.active}, updated_at = now()
          where id = ${id} and user_id = ${context.userId}
        `;
      }
      return { ok: true, mode: "book" };
    }
    if (!plan.pro) return fail("Model repricing is a Pro tool.", "pro");
    const charged = await chargeScan(sql, context.userId, plan.scanCap);
    if (charged == null) return fail("No scans left today for a reprice.", "quota");
    try {
      const title = String(card.title ?? "");
      const text = await callModel(
        `Estimate a conservative USD market band for this exact trading card: ${title}. Parallel: ${String(card.parallel ?? "base")}. Return ONLY JSON with rawMedian, rawAvg, rawLow, rawHigh, history (8 numbers, oldest first), asOfNote. Do not invent specific sold listings or grades.`,
        700,
      );
      const parsed = extractJson(text);
      const bag = parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
      const marketBody = "rawMedian" in bag || "raw" in bag ? bag : (bag.market ?? bag);
      const read = parseAi({ identified: true, player: card.player, market: marketBody });
      if (!read.market) {
        await refundScan(sql, context.userId);
        return fail("The model did not return a usable band.", "ai");
      }
      const prices = pricePair(read.market, String(card.condition ?? "raw"), nOrNull(card.manual_cents));
      await sql`
        update vault_cards set market = ${JSON.stringify(read.market)}::jsonb, market_source = 'model',
          raw_cents = ${prices.raw}, active_cents = ${prices.active}, updated_at = now()
        where id = ${id} and user_id = ${context.userId}
      `;
      return { ok: true, mode: "model" };
    } catch (error) {
      await refundScan(sql, context.userId);
      return fail(error instanceof Error ? error.message : "Reprice failed.", "ai");
    }
  });

function csvCell(value: string | number | null): string {
  const s = value == null ? "" : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const exportVault = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; csv: string } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    if (!plan.pro) return fail("CSV export is a Pro tool.", "pro");
    const rows = await sql<Record<string, unknown>>`
      select title, year, set_name, card_number, parallel, category, qty, condition,
             purchase_cents, raw_cents, active_cents, notes
      from vault_cards where user_id = ${context.userId} order by created_at desc
    `;
    const header = [
      "title",
      "year",
      "set",
      "number",
      "parallel",
      "category",
      "qty",
      "condition",
      "purchase_usd",
      "raw_usd",
      "active_usd",
      "notes",
    ];
    const lines = [header.join(",")];
    for (const row of rows) {
      const usd = (cents: unknown) => (cents == null ? "" : (n(cents) / 100).toFixed(2));
      lines.push(
        [
          csvCell(String(row.title ?? "")),
          csvCell(String(row.year ?? "")),
          csvCell(String(row.set_name ?? "")),
          csvCell(String(row.card_number ?? "")),
          csvCell(String(row.parallel ?? "")),
          csvCell(String(row.category ?? "")),
          csvCell(n(row.qty)),
          csvCell(String(row.condition ?? "")),
          csvCell(usd(row.purchase_cents)),
          csvCell(usd(row.raw_cents)),
          csvCell(usd(row.active_cents)),
          csvCell(String(row.notes ?? "")),
        ].join(","),
      );
    }
    return { ok: true, csv: lines.join("\n") };
  });

function parseCheckout(input: unknown): { interval: "month" | "year"; origin: string } {
  const row = input && typeof input === "object" ? (input as { interval?: unknown; origin?: unknown }) : {};
  const interval = row.interval === "year" ? "year" : "month";
  const origin = typeof row.origin === "string" ? row.origin : "";
  return { interval, origin };
}

export const startCheckout = createServerFn({ method: "POST" })
  .validator(parseCheckout)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; mode: "preview" | "stripe"; url?: string } | ApiFail> => {
    const sql = await getSql();
    await ensureProfile(sql, context.userId);
    if (await grantCreator(sql, context.userId)) return { ok: true, mode: "preview" };
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return fail("Pro is paid in the app. It settles to Cash App.", "cashapp");
    const price =
      data.interval === "year" ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY;
    const cents = data.interval === "year" ? YEARLY_CENTS : MONTHLY_CENTS;
    let origin: URL;
    try {
      origin = new URL(data.origin);
    } catch {
      return fail("Checkout could not read this site.", "stripe");
    }
    if (origin.protocol !== "http:" && origin.protocol !== "https:") {
      return fail("Checkout could not read this site.", "stripe");
    }
    const base = origin.origin;
    const success = `${base}/pricing?session_id={CHECKOUT_SESSION_ID}`;
    const body = new URLSearchParams();
    body.set("mode", "subscription");
    body.set("cancel_url", `${base}/pricing`);
    body.set("client_reference_id", context.userId);
    body.set("metadata[kind]", "pro");
    body.set("metadata[user_id]", context.userId);
    body.set("line_items[0][quantity]", "1");
    if (price) {
      body.set("line_items[0][price]", price);
    } else {
      body.set("line_items[0][price_data][currency]", "usd");
      body.set("line_items[0][price_data][unit_amount]", String(cents));
      body.set("line_items[0][price_data][recurring][interval]", data.interval === "year" ? "year" : "month");
      body.set("line_items[0][price_data][product_data][name]", "RawVault Rips Pro");
    }
    const payload = `${body.toString()}&success_url=${encodeURIComponent(success).replace("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}")}`;
    const res = await fetch("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: payload,
    });
    const json = (await res.json()) as { url?: string; error?: { message?: string } };
    if (!res.ok || !json.url) {
      return fail(clip(json.error?.message, 180) || "Stripe checkout failed.", "stripe");
    }
    return { ok: true, mode: "stripe", url: json.url };
  });

export const confirmCheckout = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new Error("Missing checkout session.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: sessionId }): Promise<{ ok: true } | ApiFail> => {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) return fail("Stripe is not connected.", "stripe");
    const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const json = (await res.json()) as {
      client_reference_id?: string;
      payment_status?: string;
      status?: string;
    };
    if (!res.ok) return fail("Could not confirm that checkout.", "stripe");
    if (json.client_reference_id !== context.userId) return fail("That checkout is not yours.", "stripe");
    if (json.payment_status !== "paid" && json.status !== "complete") {
      return fail("Checkout is not paid yet.", "stripe");
    }
    const sql = await getSql();
    await ensureProfile(sql, context.userId);
    await sql`update vault_profiles set plan = 'pro', billing = 'stripe' where user_id = ${context.userId}`;
    return { ok: true };
  });

export const openHouseCharge = createServerFn({ method: "POST" })
  .validator(parseCheckout)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string; amountCents: number; settleUrl: string } | ApiFail> => {
    const sql = await getSql();
    await ensureProfile(sql, context.userId);
    const amountCents = data.interval === "year" ? YEARLY_CENTS : MONTHLY_CENTS;
    const id = crypto.randomUUID();
    const kind = data.interval === "year" ? "pro_year" : "pro_month";
    await sql`
      insert into house_payments (id, user_id, kind, ref_id, amount_cents, status)
      values (${id}, ${context.userId}, ${kind}, ${null}, ${amountCents}, 'due')
    `;
    return { ok: true, id, amountCents, settleUrl: cashAppUrl(amountCents) };
  });

export const markHouseChargeSent = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (id.length < 8) throw new Error("Missing charge.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: id }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<{ id: string }>`
      update house_payments set status = 'sent'
      where id = ${id} and user_id = ${context.userId} and status = 'due' and kind in ('pro_month', 'pro_year')
      returning id
    `;
    if (!rows[0]) return fail("That Pro charge is not open.");
    await ensureProfile(sql, context.userId);
    await sql`update vault_profiles set plan = 'pro', billing = 'cashapp' where user_id = ${context.userId}`;
    return { ok: true };
  });
