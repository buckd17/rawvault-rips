/** Leave blank until an eBay Partner Network campaign id exists. */
export const EBAY_CAMPID = "";

export function cardQuery(parts: {
  year?: string;
  setName?: string;
  player?: string;
  cardNumber?: string;
  parallel?: string;
}): string {
  return [parts.year, parts.setName, parts.player, parts.cardNumber ? `#${parts.cardNumber}` : "", parts.parallel]
    .map((p) => (p ?? "").trim())
    .filter(Boolean)
    .join(" ");
}

export function ebaySoldUrl(query: string): string {
  const url = new URL("https://www.ebay.com/sch/i.html");
  url.searchParams.set("_nkw", query);
  url.searchParams.set("LH_Sold", "1");
  url.searchParams.set("LH_Complete", "1");
  url.searchParams.set("_sop", "13");
  if (EBAY_CAMPID) url.searchParams.set("campid", EBAY_CAMPID);
  return url.toString();
}

export function ebayActiveUrl(query: string): string {
  const url = new URL("https://www.ebay.com/sch/i.html");
  url.searchParams.set("_nkw", query);
  url.searchParams.set("LH_BIN", "1");
  url.searchParams.set("_sop", "15");
  if (EBAY_CAMPID) url.searchParams.set("campid", EBAY_CAMPID);
  return url.toString();
}

export function whatnotUrl(query: string): string {
  const url = new URL("https://www.whatnot.com/search");
  url.searchParams.set("query", query);
  return url.toString();
}

export function ebayListUrl(): string {
  const url = new URL("https://www.ebay.com/sl/sell");
  url.searchParams.set("utm_source", "rawvault");
  if (EBAY_CAMPID) url.searchParams.set("campid", EBAY_CAMPID);
  return url.toString();
}

export const PSA_SUBMIT_URL = "https://www.psacard.com/submit?utm_source=rawvault";
export const PSA_POP_URL = "https://www.psacard.com/pop?utm_source=rawvault";
export const BECKETT_URL = "https://www.beckett.com/grading?utm_source=rawvault";
