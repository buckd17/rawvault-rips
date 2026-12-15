import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { cardQuery } from "@/lib/rawvault/affiliates";
import { confirmProSession, stripePortal, stripeStart } from "@/lib/rawvault/billing";
import { grantCreator } from "@/lib/rawvault/creator";
import { recomputePlan } from "@/lib/rawvault/entitlements";
import { clip } from "@/lib/rawvault/format";
import { caps } from "@/lib/rawvault/limits";
import { deskFields, isScanCategory, isScanLanguage, visionHint } from "@/lib/rawvault/scan-categories";
import { chargeDecision } from "@/lib/rawvault/scan-limits";
import { visibleLock } from "@/lib/rawvault/deal-math";
import { extractJson, parseAi, VISION_PROMPT, type AiRead } from "@/lib/rawvault/parse-ai";
import { resolveCard } from "@/lib/rawvault/resolve-card";
import { applyStoredWhop } from "@/lib/rawvault/whop";
import type {
  AlertRow,
  ApiFail,
  DeskData,
  Holding,
  IdentityBlob,
  MarketView,
  PlanInfo,
  ScanView,
  Subgrade,
  Totals,
  VaultList,
  VaultTile,
} from "@/lib/rawvault/types";
import { isRawCondition, looksLikeSlab } from "@/lib/rawvault/value-math";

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
  const sourced = market?.source === "sourced" && (market.compCount ?? 0) > 0;
  const raw = sourced ? (market?.avg ?? market?.ladder.raw ?? 0) : 0;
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
  const people = await sql<{ email: string | null }>`select email from "user" where id = ${userId}`;
  if (people[0]?.email) await applyStoredWhop(sql, userId, people[0].email);
  const flags = await recomputePlan(sql, userId);
  await sql`insert into vault_profiles (user_id) values (${userId}) on conflict (user_id) do nothing`;
  await sql`update vault_profiles set scans_today = 0, scans_day = current_date where user_id = ${userId} and scans_day <> current_date`;
  const rows = await sql<Profile>`select plan, billing, scans_today from vault_profiles where user_id = ${userId}`;
  return rows[0] ?? { plan: flags.plan, billing: flags.billing, scans_today: 0 };
}

async function vaultCount(sql: Sql, userId: string): Promise<number> {
  const rows = await sql<{ n: number }>`select count(*)::int as n from vault_cards where user_id = ${userId}`;
  return n(rows[0]?.n);
}

async function loadPlan(sql: Sql, userId: string): Promise<PlanInfo> {
  const profile = await ensureProfile(sql, userId);
  const flags = await recomputePlan(sql, userId);
  const cap = caps(profile.plan);
  return {
    plan: cap.plan,
    billing: flags.billing || profile.billing || "none",
    sources: { stripe: flags.stripe, whop: flags.whop, creator: flags.creator },
    scansUsed: n(profile.scans_today),
    scanCap: cap.scanCap,
    vaultCount: await vaultCount(sql, userId),
    vaultCap: cap.vaultCap,
    pro: cap.pro,
  };
}

async function chargeScan(
  sql: Sql,
  userId: string,
  cap: number,
  decision: { allow: boolean; consume: number },
): Promise<number | null> {
  if (!decision.allow) return null;
  if (decision.consume === 0) return 0;
  const rows = await sql<{ scans_today: number }>`
    update vault_profiles
    set scans_today = scans_today + ${decision.consume}
    where user_id = ${userId} and scans_today + ${decision.consume} <= ${cap}
    returning scans_today
  `;
  return rows[0] ? n(rows[0].scans_today) : null;
}

async function refundScan(sql: Sql, userId: string, count = 1) {
  if (count <= 0) return;
  await sql`update vault_profiles set scans_today = greatest(0, scans_today - ${count}) where user_id = ${userId}`;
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
        temperature: 0,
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

function emptyIdentity(status: IdentityBlob["status"]): IdentityBlob {
  return { status, catalog: null, candidates: [], providerNotes: [], aiEstimate: null };
}

function readIdentity(v: unknown): IdentityBlob {
  const row = asJson<IdentityBlob>(v);
  if (!row) return emptyIdentity("unread");
  return {
    status: row.status ?? "unread",
    catalog: row.catalog ?? null,
    candidates: Array.isArray(row.candidates) ? row.candidates : [],
    providerNotes: Array.isArray(row.providerNotes) ? row.providerNotes : [],
    aiEstimate: row.aiEstimate ?? null,
    confirmed: row.confirmed === true,
    language: typeof row.language === "string" ? row.language : undefined,
  };
}

function identityQuery(read: AiRead) {
  return {
    game: read.sport || read.category,
    year: read.year,
    setName: read.setName,
    player: read.player,
    number: read.cardNumber,
    parallel: read.parallel,
    category: read.category,
  };
}

function toScanView(row: Record<string, unknown>, pro: boolean): ScanView {
  const player = String(row.player ?? "");
  const setName = String(row.set_name ?? "");
  const year = String(row.year ?? "");
  const cardNumber = String(row.card_number ?? "");
  const parallel = String(row.parallel ?? "");
  const market = presentMarket(asJson<MarketView>(row.market), pro);
  const identity = readIdentity(row.identity);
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
    identityStatus: identity.status,
    catalog: identity.catalog,
    candidates: identity.candidates,
    providerNotes: identity.providerNotes,
    aiEstimate: identity.aiEstimate,
    slab: Boolean(row.slab) || identity.status === "slab",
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

function parseScanInput(input: unknown): { front: string; back: string | null; category: string; language: string } {
  const row =
    input && typeof input === "object" ? (input as { front?: unknown; back?: unknown; category?: unknown; language?: unknown }) : {};
  if (typeof row.front !== "string" || !row.front) throw new Error("A front photo is required.");
  assertImage(row.front, "Front");
  const category = typeof row.category === "string" && isScanCategory(row.category) ? row.category : "";
  const language = typeof row.language === "string" && isScanLanguage(row.language) ? row.language : "en";
  if (row.back == null || row.back === "") return { front: row.front, back: null, category, language };
  if (typeof row.back !== "string") throw new Error("Back photo was unreadable.");
  assertImage(row.back, "Back");
  return { front: row.front, back: row.back, category, language };
}

export const scanCard = createServerFn({ method: "POST" })
  .validator(parseScanInput)
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; id: string; scan: ScanView } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    const decision = chargeDecision({
      plan: plan.plan,
      creator: plan.sources.creator,
      scansUsed: plan.scansUsed,
      cards: 1,
    });
    const charged = await chargeScan(sql, context.userId, plan.scanCap, decision);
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
        { type: "text", text: data.category ? `${VISION_PROMPT}\n${visionHint(data.category, data.language)}` : VISION_PROMPT },
        { type: "image_url", image_url: { url: data.front, detail: "high" } },
      ];
      if (data.back) {
        content.push({ type: "image_url", image_url: { url: data.back, detail: "high" } });
      }
      const text = await callModel(content, 1400);
      const read = parseAi(extractJson(text));
      const slab = read.slab || looksLikeSlab(`${read.variant} ${read.summary} ${read.parallel}`);
      const aiEstimate =
        !slab && read.market && read.market.ladder.raw > 0
          ? { cents: read.market.ladder.raw, note: "AI estimate (unsourced). Hidden unless you open it." }
          : null;
      const desk = deskFields(data.category, read);
      let identity = emptyIdentity(slab ? "slab" : "unverified");
      let market: MarketView | null = null;
      let marketSource: string | null = null;
      if (!slab && read.identified) {
        const resolved = await resolveCard(sql, {
          ...identityQuery({ ...read, category: desk.category, sport: desk.sport }),
          category: data.category,
          language: data.language,
        });
        identity = {
          status: resolved.status,
          catalog: resolved.catalog,
          candidates: resolved.candidates,
          providerNotes: resolved.providerNotes,
          aiEstimate,
          language: data.language,
        };
        market = resolved.market;
        marketSource = resolved.market ? "sourced" : null;
      } else {
        identity = { ...identity, aiEstimate, language: data.language };
      }
      const id = crypto.randomUUID();
      await sql`
        insert into scans (
          id, user_id, front_image, back_image, identified, category, sport, player, set_name,
          year, card_number, parallel, variant, rookie, confidence, subgrades, psa_estimate,
          raw_score, psa10_prob, psa9_prob, psa8_prob, defect_notes, summary, market, market_source,
          identity, slab
        ) values (
          ${id}, ${context.userId}, ${data.front}, ${data.back}, ${read.identified && !slab},
          ${desk.category}, ${desk.sport}, ${read.player}, ${read.setName}, ${read.year},
          ${read.cardNumber}, ${read.parallel}, ${read.variant}, ${read.rookie},
          ${read.confidence}, ${JSON.stringify(read.subgrades)}::jsonb, ${read.psaEstimate},
          ${read.rawScore}, ${read.psa10}, ${read.psa9}, ${read.psa8},
          ${JSON.stringify(read.defectNotes)}::jsonb, ${read.summary},
          ${market ? JSON.stringify(market) : null}::jsonb, ${marketSource},
          ${JSON.stringify(identity)}::jsonb, ${slab}
        )
      `;
      const stored = await sql<Record<string, unknown>>`
        select * from scans where id = ${id} and user_id = ${context.userId}
      `;
      const row = stored[0];
      if (!row) throw new Error("The read did not save.");
      return { ok: true, id, scan: toScanView(row, plan.pro) };
    } catch (error) {
      await refundScan(sql, context.userId, decision.consume);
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
    const row = input && typeof input === "object" ? (input as { scanId?: unknown; purchase?: unknown; condition?: unknown }) : {};
    const scanId = typeof row.scanId === "string" ? row.scanId : "";
    if (!isId(scanId)) throw new Error("Missing read.");
    const purchase = typeof row.purchase === "string" ? row.purchase : "";
    const condition = isRawCondition(String(row.condition ?? "")) ? String(row.condition) : "raw";
    return { scanId, purchase, condition };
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
    const prices = pricePair(market, data.condition, null);
    const id = crypto.randomUUID();
    const player = String(scan.player ?? "");
    const setName = String(scan.set_name ?? "");
    const year = String(scan.year ?? "");
    const cardNumber = String(scan.card_number ?? "");
    await sql`
      insert into vault_cards (
        id, user_id, scan_id, title, player, set_name, year, card_number, parallel, category, sport,
        image, condition, qty, purchase_cents, raw_cents, active_cents, market, market_source, notes,
        psa_estimate, psa10_prob, psa9_prob, psa8_prob, summary, identity, slab
      ) values (
        ${id}, ${context.userId}, ${data.scanId},
        ${buildTitle({ year, setName, player, cardNumber })},
        ${player}, ${setName}, ${year}, ${cardNumber}, ${String(scan.parallel ?? "")},
        ${String(scan.category ?? "")}, ${String(scan.sport ?? "")}, ${safeImage(scan.front_image)},
        ${data.condition}, ${1}, ${purchase}, ${prices.raw}, ${prices.active},
        ${market ? JSON.stringify(market) : null}::jsonb, ${scan.market_source ?? null}, ${""},
        ${nOrNull(scan.psa_estimate)}, ${nOrNull(scan.psa10_prob)}, ${nOrNull(scan.psa9_prob)},
        ${nOrNull(scan.psa8_prob)}, ${clip(scan.summary, 500)},
        ${scan.identity == null ? null : JSON.stringify(asJson(scan.identity) ?? scan.identity)}::jsonb,
        ${Boolean(scan.slab)}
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
    const identity: IdentityBlob = {
      status: "unverified",
      catalog: null,
      candidates: [],
      providerNotes: ["Added by hand. Verify to match a catalog and a sold raw price."],
      aiEstimate: null,
      confirmed: false,
    };
    const id = crypto.randomUUID();
    await sql`
      insert into vault_cards (
        id, user_id, title, player, set_name, year, card_number, parallel, category, sport, image,
        condition, qty, purchase_cents, manual_cents, raw_cents, active_cents, market, market_source, notes,
        identity, slab
      ) values (
        ${id}, ${context.userId},
        ${buildTitle(data)},
        ${data.player}, ${data.setName}, ${data.year}, ${data.cardNumber}, ${data.parallel},
        ${data.category}, ${data.sport}, ${data.image}, ${"raw"}, ${1}, ${purchase}, ${null},
        ${0}, ${0}, ${null}::jsonb,
        ${null}, ${"Unverified. Needs a catalog match and a sold raw price before it can be packed or listed."}, ${JSON.stringify(identity)}::jsonb, ${false}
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
      lock_reason: string | null;
      lock_label: string | null;
      lock_ref: string | null;
    }>`
      select v.id, v.title, v.player, v.year, v.set_name, v.card_number, v.category, v.image, v.qty, v.condition,
             v.purchase_cents, v.raw_cents, v.active_cents, l.reason as lock_reason, l.label as lock_label, l.ref_id as lock_ref
      from vault_cards v
      left join card_locks l on l.vault_card_id = v.id
      where v.user_id = ${context.userId}
        and (${data.category} = '' or category = ${data.category})
        and (
          ${data.q} = '' or v.title ilike ${like} or v.set_name ilike ${like}
          or v.year ilike ${like} or v.card_number ilike ${like} or v.player ilike ${like}
        )
      order by
        case when ${data.sort} = 'value'
          then (case when ${plan.pro} then v.active_cents else v.raw_cents end)
          else 0 end desc,
        v.created_at desc
      limit 24 offset ${data.offset}
    `;
    const cards: VaultTile[] = rows.map((row) => {
      const value = plan.pro ? n(row.active_cents) : n(row.raw_cents);
      const qty = Math.max(1, n(row.qty));
      const rawReason = String(row.lock_reason ?? "");
      const reason: "pack" | "listing" | "shipment" | null =
        rawReason === "pack" || rawReason === "listing" || rawReason === "shipment" ? rawReason : null;
      const lock = reason
        ? {
            reason,
            label:
              row.lock_label ||
              (reason === "listing" ? "Listed for sale" : reason === "shipment" ? "Awaiting shipment" : "In pack"),
            refId: row.lock_ref ?? "",
          }
        : null;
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
        lock: visibleLock(context.userId, context.userId, lock),
      };
    });
    return { plan, totals: summarize(slim, plan.pro), cards, total: n(totalRows[0]?.n) };
  });

function toHolding(row: Record<string, unknown>, pro: boolean): Holding {
  const market = presentMarket(asJson<MarketView>(row.market), pro);
  const identity = readIdentity(row.identity);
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
    identityStatus: identity.status,
    catalog: identity.catalog,
    candidates: identity.candidates,
    providerNotes: identity.providerNotes,
    aiEstimate: identity.aiEstimate,
    slab: Boolean(row.slab) || identity.status === "slab",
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
  const condition = isRawCondition(String(row.condition)) ? String(row.condition) : "raw";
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
  .handler(async ({ context, data: id }): Promise<{ ok: true; mode: "sourced" | "none" } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<Record<string, unknown>>`
      select * from vault_cards where id = ${id} and user_id = ${context.userId}
    `;
    const card = rows[0];
    if (!card) return fail("That card is not in your vault.", "missing");
    if (card.slab) return fail("RawVault prices raw cards. This photo looks like a slab.");
    const resolved = await resolveCard(
      sql,
      {
        game: String(card.sport ?? card.category ?? ""),
        year: String(card.year ?? ""),
        setName: String(card.set_name ?? ""),
        player: String(card.player ?? ""),
        number: String(card.card_number ?? ""),
        parallel: String(card.parallel ?? ""),
        category: String(card.category ?? ""),
      },
      { force: true },
    );
    const identity: IdentityBlob = {
      status: resolved.status,
      catalog: resolved.catalog,
      candidates: resolved.candidates,
      providerNotes: resolved.providerNotes,
      aiEstimate: readIdentity(card.identity).aiEstimate,
    };
    const prices = pricePair(resolved.market, String(card.condition ?? "raw"), nOrNull(card.manual_cents));
    await sql`
      update vault_cards set
        market = ${resolved.market ? JSON.stringify(resolved.market) : null}::jsonb,
        market_source = ${resolved.market ? "sourced" : null},
        identity = ${JSON.stringify(identity)}::jsonb,
        raw_cents = ${prices.raw},
        active_cents = ${prices.active},
        updated_at = now()
      where id = ${id} and user_id = ${context.userId}
    `;
    return { ok: true, mode: resolved.market ? "sourced" : "none" };
  });

export const repriceScan = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as { scanId?: unknown; parallel?: unknown }) : {};
    const scanId = typeof row.scanId === "string" ? row.scanId : "";
    if (!isId(scanId)) throw new Error("Missing read.");
    return { scanId, parallel: clip(row.parallel, 80) };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true; scan: ScanView } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<Record<string, unknown>>`
      select * from scans where id = ${data.scanId} and user_id = ${context.userId}
    `;
    const scan = rows[0];
    if (!scan) return fail("That read is not on this desk.", "missing");
    const identity = readIdentity(scan.identity);
    const storedCategory = String(scan.category ?? "");
    const sport = String(scan.sport ?? "");
    const routeCategory = storedCategory === "tcg" ? (sport === "magic" ? "mtg" : sport) : "sports";
    const resolved = await resolveCard(
      sql,
      {
        game: sport || storedCategory,
        year: String(scan.year ?? ""),
        setName: String(scan.set_name ?? ""),
        player: String(scan.player ?? ""),
        number: String(scan.card_number ?? ""),
        parallel: data.parallel,
        category: routeCategory,
        language: identity.language ?? "en",
      },
      { force: true, pinned: identity.catalog ?? undefined },
    );
    const next: IdentityBlob = {
      status: identity.catalog ? "matched" : resolved.status,
      catalog: identity.catalog ?? resolved.catalog,
      candidates: identity.candidates.length ? identity.candidates : resolved.candidates,
      providerNotes: resolved.providerNotes,
      aiEstimate: identity.aiEstimate,
      confirmed: identity.confirmed,
      language: identity.language,
    };
    await sql`
      update scans set
        parallel = ${data.parallel},
        identity = ${JSON.stringify(next)}::jsonb,
        market = ${resolved.market ? JSON.stringify(resolved.market) : null}::jsonb,
        market_source = ${resolved.market ? "sourced" : null}
      where id = ${data.scanId} and user_id = ${context.userId}
    `;
    const plan = await loadPlan(sql, context.userId);
    const updated = await sql<Record<string, unknown>>`
      select * from scans where id = ${data.scanId} and user_id = ${context.userId}
    `;
    const row = updated[0];
    if (!row) return fail("That read is not on this desk.", "missing");
    return { ok: true, scan: toScanView(row, plan.pro) };
  });

export const confirmCatalog = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const row = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
    const scanId = typeof row.scanId === "string" ? row.scanId : "";
    const source = typeof row.source === "string" ? row.source : "";
    const catalogId = typeof row.catalogId === "string" ? row.catalogId : "";
    if (!isId(scanId) || !source || !catalogId) throw new Error("Missing catalog choice.");
    return { scanId, source, catalogId };
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<Record<string, unknown>>`
      select * from scans where id = ${data.scanId} and user_id = ${context.userId}
    `;
    const scan = rows[0];
    if (!scan) return fail("That read is not on this desk.", "missing");
    const identity = readIdentity(scan.identity);
    const pinned = identity.candidates.find((candidate) => candidate.source === data.source && candidate.id === data.catalogId);
    if (!pinned) return fail("That candidate is not on this read.");
    const resolved = await resolveCard(
      sql,
      {
        game: String(scan.sport ?? scan.category ?? ""),
        year: String(scan.year ?? ""),
        setName: String(scan.set_name ?? ""),
        player: String(scan.player ?? ""),
        number: String(scan.card_number ?? ""),
        parallel: String(scan.parallel ?? ""),
        category: String(scan.category ?? ""),
      },
      { force: true, pinned },
    );
    const next: IdentityBlob = {
      status: "matched",
      catalog: pinned,
      candidates: identity.candidates,
      providerNotes: resolved.providerNotes,
      aiEstimate: identity.aiEstimate,
      confirmed: pinned.confidence !== "low" && (resolved.market?.compCount ?? 0) > 0,
    };
    await sql`
      update scans set
        identified = true,
        slab = false,
        identity = ${JSON.stringify(next)}::jsonb,
        market = ${resolved.market ? JSON.stringify(resolved.market) : null}::jsonb,
        market_source = ${resolved.market ? "sourced" : null}
      where id = ${data.scanId} and user_id = ${context.userId}
    `;
    return { ok: true };
  });

export const verifyCard = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!isId(id)) throw new Error("Missing card.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: cardId }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    const rows = await sql<Record<string, unknown>>`
      select * from vault_cards where id = ${cardId} and user_id = ${context.userId}
    `;
    const card = rows[0];
    if (!card) return fail("That card is not in your vault.", "missing");
    const resolved = await resolveCard(
      sql,
      {
        game: String(card.sport ?? card.category ?? ""),
        year: String(card.year ?? ""),
        setName: String(card.set_name ?? ""),
        player: String(card.player ?? ""),
        number: String(card.card_number ?? ""),
        parallel: String(card.parallel ?? ""),
        category: String(card.category ?? ""),
      },
      { force: true },
    );
    const sold = (resolved.market?.compCount ?? 0) > 0 && resolved.catalog != null && resolved.catalog.confidence !== "low";
    const identity: IdentityBlob = {
      status: resolved.status,
      catalog: resolved.catalog,
      candidates: resolved.candidates,
      providerNotes: resolved.providerNotes,
      aiEstimate: null,
      confirmed: sold,
    };
    const prices = pricePair(sold ? resolved.market : null, "raw", null);
    await sql`
      update vault_cards set
        market = ${sold && resolved.market ? JSON.stringify(resolved.market) : null}::jsonb,
        market_source = ${sold ? "sourced" : null},
        identity = ${JSON.stringify(identity)}::jsonb,
        raw_cents = ${sold ? prices.raw : 0},
        active_cents = ${sold ? prices.active : 0},
        notes = ${sold ? "Verified." : "Needs verified price to pack"},
        updated_at = now()
      where id = ${cardId} and user_id = ${context.userId}
    `;
    if (!sold) return fail("Needs verified price to pack");
    return { ok: true };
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
  .handler(async ({ context, data }): Promise<{ ok: true; mode: "stripe" | "creator"; url?: string } | ApiFail> => {
    const sql = await getSql();
    const plan = await loadPlan(sql, context.userId);
    if (plan.sources.creator) return { ok: true, mode: "creator" };
    const people = await sql<{ email: string | null }>`select email from "user" where id = ${context.userId}`;
    try {
      const started = await stripeStart({
        userId: context.userId,
        interval: data.interval,
        origin: data.origin,
        email: people[0]?.email ?? null,
      });
      return { ok: true, mode: "stripe", url: started.url };
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Stripe checkout failed.", "stripe");
    }
  });

export const confirmCheckout = createServerFn({ method: "POST" })
  .validator((input: unknown) => {
    const id = typeof input === "string" ? input : "";
    if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw new Error("Missing checkout session.");
    return id;
  })
  .middleware([authMiddleware])
  .handler(async ({ context, data: sessionId }): Promise<{ ok: true } | ApiFail> => {
    const sql = await getSql();
    try {
      return await confirmProSession(sql, context.userId, sessionId);
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Could not confirm that checkout.", "stripe");
    }
  });

export const openBillingPortal = createServerFn({ method: "POST" })
  .validator((input: unknown) => (typeof input === "string" ? input : ""))
  .middleware([authMiddleware])
  .handler(async ({ context, data: origin }): Promise<{ ok: true; url: string } | ApiFail> => {
    try {
      const session = await stripePortal({ userId: context.userId, origin });
      return { ok: true, url: session.url };
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Billing portal failed.", "stripe");
    }
  });
