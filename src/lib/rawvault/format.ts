export function money(cents: number | null | undefined): string {
  if (cents == null || Number.isNaN(cents)) return "—";
  const n = cents / 100;
  const digits = Math.abs(n) >= 100 ? 0 : 2;
  return n.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function signedMoney(cents: number): string {
  const core = money(Math.abs(cents));
  if (cents > 0) return `+${core}`;
  if (cents < 0) return `−${core}`;
  return core;
}

export function gradeLabel(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

export function pct(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return "—";
  return `${Math.round(n * 100)}%`;
}

export function dollarsToCents(input: string): number | null {
  const t = input.trim();
  if (!t) return null;
  const n = Number(t.replace(/[$,\s]/g, ""));
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) return null;
  return Math.round(n * 100);
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return "";
  const n = cents / 100;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

export const GRADE_DISCLAIMER = "AI estimate – not a professional grade.";
export const MARKET_DISCLAIMER =
  "Desk value, not a live bid. Open eBay sold and Whatnot before you buy or sell.";

export function errText(e: unknown): string {
  if (e instanceof Error && e.message) return e.message;
  if (typeof e === "string" && e) return e;
  return "Something failed.";
}

export function clip(s: unknown, n: number): string {
  if (typeof s !== "string") return "";
  return s.replace(/\s+/g, " ").trim().slice(0, n);
}
