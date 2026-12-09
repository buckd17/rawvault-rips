export const CASH_TAG = "buckwild69smdmf";

export function cashAppLabel() {
  return `Cash App $${CASH_TAG}`;
}

export function cashAppUrl(cents: number) {
  const dollars = (Math.max(0, Math.round(cents)) / 100).toFixed(2);
  return `https://cash.app/$${CASH_TAG}/${dollars}`;
}
