import { createHmac, timingSafeEqual } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { getSql, type Sql } from "@/lib/db";
import { authMiddleware } from "@/lib/auth/middleware";
import { setEntitlement } from "@/lib/rawvault/entitlements";
import { emailIsVerified } from "@/lib/rawvault/creator-match";
import { recordSubscription } from "@/lib/rawvault/platform-revenue";
import { whopAmountCents } from "@/lib/rawvault/whop-amount";
import type { ApiFail } from "@/lib/rawvault/types";

export const WHOP_PRODUCT_ID = "prod_1JgKQ33lsQu49";
export const WHOP_PLAN_ID = "plan_xurnMmAsbni9w";
export const WHOP_COMPANY_ID = "biz_4I5EXBctT5rgLS";
export const WHOP_CHECKOUT_URL = "https://whop.com/checkout/plan_xurnMmAsbni9w";

const ACCESS = new Set(["active", "trialing", "past_due", "completed"]);

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
}

export function verifyWhopWebhook(raw: string, headers: Headers) {
  const secret = process.env.WHOP_WEBHOOK_SECRET?.trim();
  if (!secret) throw new Error("Whop webhook secret is not set.");
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signature = headers.get("webhook-signature");
  if (!id || !timestamp || !signature) throw new Error("Missing Whop signature.");
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  if (!Number.isFinite(age) || age > 300) throw new Error("Whop signature is stale.");
  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.${raw}`).digest("base64");
  const sigs = signature
    .split(" ")
    .map((part) => (part.startsWith("v1,") ? part.slice(3) : ""))
    .filter(Boolean);
  const ok = sigs.some((sig) => {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!ok) throw new Error("Whop signature does not match.");
}

type Membership = Record<string, unknown>;

function emailOf(data: Membership): string {
  const user = obj(data.user);
  const member = obj(data.member);
  return (str(data.email) || str(user.email) || str(member.email)).toLowerCase();
}

function whopUserId(data: Membership): string {
  const user = obj(data.user);
  return str(data.user_id) || str(user.id);
}

function productId(data: Membership): string {
  const product = obj(data.product);
  return str(data.product_id) || str(product.id);
}

function planId(data: Membership): string {
  const plan = obj(data.plan);
  return str(data.plan_id) || str(data.variant_id) || str(plan.id);
}

export function isOurWhopProduct(data: Membership): boolean {
  const product = productId(data);
  const plan = planId(data);
  if (product && product !== WHOP_PRODUCT_ID) return false;
  if (!product && plan && plan !== WHOP_PLAN_ID) return false;
  if (!product && !plan) return false;
  return true;
}

/** Current API: membership.activated / membership.deactivated. Older payloads used went_valid / went_invalid. */
export function whopAccessChange(type: string, status: string): boolean | null {
  const name = type.toLowerCase();
  if (name === "membership.activated" || name.endsWith("went_valid") || name.endsWith(".went_valid")) return true;
  if (name === "membership.deactivated" || name.endsWith("went_invalid") || name.endsWith(".went_invalid")) return false;
  if (name === "membership.updated") return ACCESS.has(status);
  return null;
}

async function whopGet(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const key = process.env.WHOP_API_KEY?.trim();
  if (!key) throw new Error("WHOP_API_KEY is not set.");
  const url = new URL(`https://api.whop.com/api/v1/${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(12000),
  });
  const json = (await res.json()) as Record<string, unknown> & { error?: { message?: string } };
  if (!res.ok) throw new Error(json.error?.message || "Whop request failed.");
  return json;
}

async function emailForWhopUser(userId: string): Promise<string> {
  if (!userId) return "";
  const body = await whopGet("members", {
    account_id: WHOP_COMPANY_ID,
    "user_ids[]": userId,
  });
  const rows = Array.isArray(body.data) ? body.data : [];
  for (const row of rows) {
    const member = obj(row);
    const email = str(member.email).toLowerCase();
    if (email) return email;
  }
  return "";
}

export async function upsertWhopGrant(sql: Sql, email: string, whopUser: string, membershipId: string, active: boolean) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  await sql`
    insert into whop_grants (email, whop_user_id, membership_id, active, updated_at)
    values (${normalized}, ${whopUser || null}, ${membershipId || null}, ${active}, now())
    on conflict (email) do update set
      whop_user_id = coalesce(excluded.whop_user_id, whop_grants.whop_user_id),
      membership_id = coalesce(excluded.membership_id, whop_grants.membership_id),
      active = excluded.active,
      updated_at = now()
  `;
  const users = await sql<{ id: string; verified: unknown }>`
    select id, "emailVerified" as verified from "user" where lower(email) = ${normalized}
  `;
  for (const user of users) {
    const turnOn = active && emailIsVerified(user.verified);
    await setEntitlement(sql, user.id, "whop", turnOn, whopUser || membershipId || null);
  }
}

export async function applyStoredWhop(sql: Sql, userId: string, email: string) {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return;
  const rows = await sql<{ active: boolean; whop_user_id: string | null; membership_id: string | null }>`
    select active, whop_user_id, membership_id from whop_grants where email = ${normalized}
  `;
  const row = rows[0];
  if (!row) return;
  const people = await sql<{ verified: unknown }>`
    select "emailVerified" as verified from "user" where id = ${userId}
  `;
  const active = row.active === true || row.active === ("t" as unknown) || String(row.active) === "true";
  const turnOn = active && emailIsVerified(people[0]?.verified);
  await setEntitlement(sql, userId, "whop", turnOn, row.whop_user_id || row.membership_id);
}

export async function handleWhopWebhook(raw: string, headers: Headers) {
  verifyWhopWebhook(raw, headers);
  const event = JSON.parse(raw) as { type?: string; action?: string; data?: Membership };
  const type = event.type || event.action || "";
  const data = event.data ?? {};
  if (!isOurWhopProduct(data)) return;
  const change = whopAccessChange(type, str(data.status));
  if (change == null) return;
  let email = emailOf(data);
  const whopUser = whopUserId(data);
  if (!email && whopUser && process.env.WHOP_API_KEY?.trim()) email = await emailForWhopUser(whopUser);
  if (!email) throw new Error("Whop event had no email to match.");
  const active = change === true && (str(data.status) ? ACCESS.has(str(data.status)) : true);
  const sql = await getSql();
  await upsertWhopGrant(sql, email, whopUser, str(data.id), type.toLowerCase().includes("invalid") || type === "membership.deactivated" ? false : active);
  const name = type.toLowerCase();
  const payment = obj(data.payment);
  const ref = str(payment.id) || str(data.id);
  const cents = whopAmountCents(data);
  if (cents > 0 && ref && (name.includes("payment") || name.includes("activated") || name.endsWith("went_valid"))) {
    await recordSubscription(sql, "subscription_whop", ref, cents);
  }
}

type MemberHit = { email: string; userId: string; membershipId: string; active: boolean };

export async function lookupWhopByEmail(email: string): Promise<MemberHit | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const members = await whopGet("members", {
    account_id: WHOP_COMPANY_ID,
    query: normalized,
    product_ids: WHOP_PRODUCT_ID,
  });
  const rows = Array.isArray(members.data) ? members.data : [];
  let userId = "";
  for (const row of rows) {
    const member = obj(row);
    const memberEmail = str(member.email).toLowerCase();
    if (memberEmail !== normalized) continue;
    userId = str(member.user_id) || str(obj(member.user).id);
    if (userId) break;
  }
  if (!userId) return null;
  const memberships = await whopGet("memberships", {
    account_id: WHOP_COMPANY_ID,
    user_id: userId,
    product_id: WHOP_PRODUCT_ID,
  });
  const list = Array.isArray(memberships.data) ? memberships.data : [];
  let membershipId = "";
  let active = false;
  for (const row of list) {
    const membership = obj(row);
    if (!isOurWhopProduct(membership) && productId(membership) && productId(membership) !== WHOP_PRODUCT_ID) continue;
    membershipId = str(membership.id) || membershipId;
    if (ACCESS.has(str(membership.status))) active = true;
  }
  return { email: normalized, userId, membershipId, active };
}

export const linkWhop = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<{ ok: true; active: boolean } | ApiFail> => {
    if (!process.env.WHOP_API_KEY?.trim()) return fail("Whop linking needs WHOP_API_KEY.");
    const sql = await getSql();
    const users = await sql<{ email: string | null; verified: unknown }>`
      select email, "emailVerified" as verified from "user" where id = ${context.userId}
    `;
    const email = users[0]?.email?.trim().toLowerCase() ?? "";
    if (!email) return fail("This account has no email to match against Whop.");
    if (!emailIsVerified(users[0]?.verified)) return fail("Verify your email before Whop can turn on Pro.");
    try {
      const hit = await lookupWhopByEmail(email);
      if (!hit) return fail("No RawVault membership on Whop for this account's email.");
      await upsertWhopGrant(sql, email, hit.userId, hit.membershipId, hit.active);
      if (!hit.active) return fail("That Whop membership is not active.");
      return { ok: true, active: true };
    } catch (error) {
      return fail(error instanceof Error ? error.message : "Whop lookup failed.");
    }
  });
