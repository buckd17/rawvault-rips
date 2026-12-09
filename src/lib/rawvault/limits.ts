export const FREE_SCANS = 8;
export const PRO_SCANS = 100;
export const FREE_VAULT = 50;
export const PRO_VAULT = 2000;
export const FREE_PACKS = 3;
export const PRO_PACKS = 40;
export const MONTHLY_CENTS = 900;
export const YEARLY_CENTS = 7900;

export type PlanName = "free" | "pro";

export function caps(plan: string) {
  const creator = plan === "creator";
  const pro = plan === "pro" || creator;
  return {
    pro,
    creator,
    plan: (pro ? "pro" : "free") as PlanName,
    scanCap: creator ? 1_000_000 : pro ? PRO_SCANS : FREE_SCANS,
    vaultCap: creator ? 1_000_000 : pro ? PRO_VAULT : FREE_VAULT,
  };
}

export function packCap(plan: string) {
  if (plan === "creator") return 1_000_000;
  if (plan === "pro") return PRO_PACKS;
  return FREE_PACKS;
}
