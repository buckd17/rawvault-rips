import type { Sql } from "@/lib/db";
import {
  recomputePlan,
  setEntitlement,
  userIdForStripeCustomer,
  userIdForStripeSubscription,
} from "@/lib/rawvault/entitlements";
import { stripe, stripeOn } from "@/lib/rawvault/stripe";
import type { ApiFail } from "@/lib/rawvault/types";

export type BillingInterval = "month" | "year";

export type CheckoutResult = { url: string };

/**
 * Pro checkout. Stripe ships today.
 * Google Play Billing (Digital Goods API inside a TWA) can implement the same
 * shape later. Access still has to be written from a verified store
 * notification, never from the client.
 */
export interface PaymentProvider {
  readonly id: "stripe" | "google_play";
  startProCheckout(input: {
    userId: string;
    interval: BillingInterval;
    origin: string;
    email: string | null;
  }): Promise<CheckoutResult>;
  startManage?(input: { userId: string; origin: string }): Promise<CheckoutResult>;
}

const MONTHLY_LOOKUP = "rawvault_pro_monthly";
const YEARLY_LOOKUP = "rawvault_pro_yearly";

function fail(error: string): ApiFail {
  return { ok: false, error };
}

function originOf(raw: string) {
  let origin: URL;
  try {
    origin = new URL(raw);
  } catch {
    return null;
  }
  if (origin.protocol !== "http:" && origin.protocol !== "https:") return null;
  return origin.origin;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

function grants(status: string) {
  return status === "active" || status === "trialing";
}

type Price = { id: string; product?: string | { id?: string } };

async function ensurePrice(interval: BillingInterval): Promise<string> {
  const fromEnv = (interval === "year" ? process.env.STRIPE_PRICE_YEARLY : process.env.STRIPE_PRICE_MONTHLY)?.trim();
  if (fromEnv) return fromEnv;
  const lookup = interval === "year" ? YEARLY_LOOKUP : MONTHLY_LOOKUP;
  const listed = await stripe<{ data?: Price[] }>("GET", "prices", {
    "lookup_keys[]": lookup,
    active: "true",
    limit: "1",
  });
  if (listed.data?.[0]?.id) return listed.data[0].id;
  const siblingKey = interval === "year" ? MONTHLY_LOOKUP : YEARLY_LOOKUP;
  const sibling = await stripe<{ data?: Price[] }>("GET", "prices", {
    "lookup_keys[]": siblingKey,
    active: "true",
    limit: "1",
  });
  let product = productId(sibling.data?.[0]);
  if (!product) {
    const created = await stripe<{ id: string }>("POST", "products", { name: "RawVault Rips Pro" });
    product = created.id;
  }
  const created = await stripe<{ id: string }>("POST", "prices", {
    product,
    currency: "usd",
    unit_amount: interval === "year" ? "7900" : "900",
    "recurring[interval]": interval === "year" ? "year" : "month",
    lookup_key: lookup,
    nickname: interval === "year" ? "RawVault Pro yearly" : "RawVault Pro monthly",
  });
  return created.id;
}

function productId(price: Price | undefined): string {
  if (!price?.product) return "";
  return typeof price.product === "string" ? price.product : price.product.id ?? "";
}

async function stripePost<T>(path: string, params: URLSearchParams, rawSuccess?: string): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("Stripe is not configured.");
  let body = params.toString();
  if (rawSuccess) {
    body += `&success_url=${encodeURIComponent(rawSuccess).replace("%7BCHECKOUT_SESSION_ID%7D", "{CHECKOUT_SESSION_ID}")}`;
  }
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  const json = (await res.json()) as T & { error?: { message?: string } };
  if (!res.ok) throw new Error(json.error?.message || "Stripe request failed.");
  return json;
}

export async function stripeStart(input: {
  userId: string;
  interval: BillingInterval;
  origin: string;
  email: string | null;
}): Promise<CheckoutResult> {
  if (!stripeOn()) throw new Error("Add STRIPE_SECRET_KEY before card checkout.");
  const origin = originOf(input.origin);
  if (!origin) throw new Error("Checkout could not read this site.");
  const price = await ensurePrice(input.interval);
  const params = new URLSearchParams();
  params.set("mode", "subscription");
  params.set("client_reference_id", input.userId);
  params.set("cancel_url", `${origin}/pricing`);
  params.set("metadata[kind]", "pro");
  params.set("metadata[user_id]", input.userId);
  params.set("metadata[interval]", input.interval);
  params.set("subscription_data[metadata][kind]", "pro");
  params.set("subscription_data[metadata][user_id]", input.userId);
  params.set("line_items[0][quantity]", "1");
  params.set("line_items[0][price]", price);
  if (input.email) params.set("customer_email", input.email);
  // Payment method types stay unset so Checkout uses dynamic methods,
  // including Apple Pay and Google Pay when the Stripe account and the device allow them.
  const success = `${origin}/pricing?session_id={CHECKOUT_SESSION_ID}`;
  const session = await stripePost<{ url?: string }>("checkout/sessions", params, success);
  if (!session.url) throw new Error("Stripe did not return a checkout link.");
  return { url: session.url };
}

export const stripePaymentProvider: PaymentProvider = {
  id: "stripe",
  startProCheckout: stripeStart,
  startManage: stripePortal,
};

export async function stripePortal(input: { userId: string; origin: string }): Promise<CheckoutResult> {
  if (!stripeOn()) throw new Error("Stripe is not configured.");
  const origin = originOf(input.origin);
  if (!origin) throw new Error("Checkout could not read this site.");
  const { getSql } = await import("@/lib/db");
  const sql = await getSql();
  const rows = await sql<{ stripe_customer_id: string | null }>`
    select stripe_customer_id from vault_profiles where user_id = ${input.userId}
  `;
  const customer = rows[0]?.stripe_customer_id?.trim();
  if (!customer) throw new Error("No Stripe customer on this account yet.");
  const session = await stripe<{ url: string }>("POST", "billing_portal/sessions", {
    customer,
    return_url: `${origin}/pricing`,
  });
  if (!session.url) throw new Error("Stripe did not return a billing link.");
  return { url: session.url };
}

type StripeSession = {
  id?: string;
  mode?: string;
  status?: string;
  payment_status?: string;
  client_reference_id?: string | null;
  customer?: string | { id?: string } | null;
  subscription?: string | { id?: string; status?: string } | null;
  metadata?: { kind?: string; user_id?: string };
};

type StripeSub = {
  id?: string;
  status?: string;
  customer?: string | { id?: string } | null;
  metadata?: { user_id?: string };
};

type StripeInvoice = {
  customer?: string | { id?: string } | null;
  subscription?: string | { id?: string } | null;
};

function idOf(value: string | { id?: string } | null | undefined): string {
  if (!value) return "";
  return typeof value === "string" ? value : value.id ?? "";
}

export async function applyProCheckout(sql: Sql, session: StripeSession) {
  if (session.metadata?.kind === "pack") return;
  if (session.mode && session.mode !== "subscription" && session.metadata?.kind !== "pro") return;
  const userId = session.metadata?.user_id || session.client_reference_id || "";
  if (!userId) return;
  let status = "";
  let subscriptionId = idOf(session.subscription);
  if (subscriptionId && typeof session.subscription !== "object") {
    const sub = await stripe<StripeSub>("GET", `subscriptions/${subscriptionId}`);
    status = sub.status ?? "";
    subscriptionId = sub.id || subscriptionId;
  } else if (session.subscription && typeof session.subscription === "object") {
    status = session.subscription.status ?? "";
    subscriptionId = session.subscription.id || subscriptionId;
  }
  const paid = session.payment_status === "paid" || session.status === "complete";
  const active = grants(status) || (paid && !status);
  await rememberStripe(sql, userId, idOf(session.customer), subscriptionId);
  await setEntitlement(sql, userId, "stripe", active, subscriptionId || session.id || null);
}

export async function confirmProSession(sql: Sql, userId: string, sessionId: string): Promise<{ ok: true } | ApiFail> {
  if (!stripeOn()) return fail("Stripe is not configured.");
  const session = await stripe<StripeSession>("GET", `checkout/sessions/${sessionId}`, {
    "expand[]": "subscription",
  });
  const owner = session.metadata?.user_id || session.client_reference_id || "";
  if (owner !== userId) return fail("That checkout is not yours.");
  if (session.metadata?.kind === "pack") return fail("That checkout is a pack payment.");
  if (session.mode !== "subscription" && session.metadata?.kind !== "pro") return fail("That checkout is not Pro.");
  const status = typeof session.subscription === "object" ? session.subscription?.status ?? "" : "";
  const paid = session.payment_status === "paid" || session.status === "complete";
  if (!grants(status) && !paid) return fail("Checkout is not paid yet.");
  await applyProCheckout(sql, session);
  const flags = await recomputePlan(sql, userId);
  if (!flags.stripe && !flags.creator && !flags.whop) return fail("Stripe has not marked this subscription active.");
  return { ok: true };
}

async function rememberStripe(sql: Sql, userId: string, customerId: string, subscriptionId: string) {
  await sql`insert into vault_profiles (user_id) values (${userId}) on conflict (user_id) do nothing`;
  if (customerId) {
    await sql`update vault_profiles set stripe_customer_id = ${customerId} where user_id = ${userId}`;
  }
  if (subscriptionId) {
    await sql`update vault_profiles set stripe_subscription_id = ${subscriptionId} where user_id = ${userId}`;
  }
}

async function userForSub(sql: Sql, sub: StripeSub): Promise<string | null> {
  const fromMeta = sub.metadata?.user_id?.trim();
  if (fromMeta) return fromMeta;
  const bySub = await userIdForStripeSubscription(sql, sub.id ?? "");
  if (bySub) return bySub;
  return userIdForStripeCustomer(sql, idOf(sub.customer));
}

export async function applySubscription(sql: Sql, type: string, sub: StripeSub) {
  const userId = await userForSub(sql, sub);
  if (!userId) return;
  const active = type === "customer.subscription.deleted" ? false : grants(sub.status ?? "");
  await rememberStripe(sql, userId, idOf(sub.customer), sub.id ?? "");
  await setEntitlement(sql, userId, "stripe", active, sub.id ?? null);
}

export async function applyInvoiceFailed(sql: Sql, invoice: StripeInvoice) {
  const subscriptionId = idOf(invoice.subscription);
  const userId =
    (await userIdForStripeSubscription(sql, subscriptionId)) ||
    (await userIdForStripeCustomer(sql, idOf(invoice.customer)));
  if (!userId) return;
  await setEntitlement(sql, userId, "stripe", false, subscriptionId || null);
}
