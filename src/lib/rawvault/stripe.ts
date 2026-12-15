import { createHmac, timingSafeEqual } from "node:crypto";

type StripeError = { error?: { message?: string } };

export function stripeOn() {
  return Boolean(process.env.STRIPE_SECRET_KEY?.trim());
}

export async function stripe<T>(
  method: "GET" | "POST",
  path: string,
  params?: Record<string, string>,
  extra?: { idempotencyKey?: string },
): Promise<T> {
  const key = process.env.STRIPE_SECRET_KEY?.trim();
  if (!key) throw new Error("Stripe is not configured.");
  const url = new URL(`https://api.stripe.com/v1/${path}`);
  if (method === "GET" && params) {
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  }
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
      ...(extra?.idempotencyKey ? { "Idempotency-Key": extra.idempotencyKey } : {}),
    },
    body: method === "POST" ? new URLSearchParams(params ?? {}) : undefined,
  });
  const json = (await res.json()) as T & StripeError;
  if (!res.ok) throw new Error(json.error?.message || "Stripe request failed.");
  return json;
}

export function verifyStripe(raw: string, header: string | null) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) throw new Error("Stripe webhook secret is not set.");
  if (!header) throw new Error("Missing Stripe signature.");
  const parts = Object.fromEntries(
    header.split(",").map((piece) => {
      const [k, v] = piece.split("=");
      return [k, v];
    }),
  );
  const stamp = parts.t;
  const signatures = header
    .split(",")
    .filter((piece) => piece.startsWith("v1="))
    .map((piece) => piece.slice(3));
  if (!stamp || signatures.length === 0) throw new Error("Bad Stripe signature.");
  const age = Math.abs(Date.now() / 1000 - Number(stamp));
  if (!Number.isFinite(age) || age > 600) throw new Error("Stripe signature is stale.");
  const expected = createHmac("sha256", secret).update(`${stamp}.${raw}`).digest("hex");
  const ok = signatures.some((sig) => {
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  });
  if (!ok) throw new Error("Stripe signature does not match.");
}
