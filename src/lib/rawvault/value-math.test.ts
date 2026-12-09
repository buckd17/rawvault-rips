import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  acceptMatch,
  isGradedListingTitle,
  keepMask,
  matchConfidence,
  normParallel,
  normalizeIdentity,
  summarizeCents,
} from "./value-math.ts";

describe("normalizeIdentity", () => {
  it("ignores grade, punctuation, accents, and base parallel", () => {
    const a = normalizeIdentity({
      game: "Basketball",
      year: "2018-19",
      setName: "Prizm",
      player: "Luka Dončić",
      number: "#280",
      parallel: "Base",
    });
    const b = normalizeIdentity({
      game: "basketball",
      year: "Released 2018",
      setName: "Prizm!",
      player: "luka doncic",
      number: "0280",
      parallel: "",
    });
    assert.equal(a, b);
    assert.equal(a, "basketball|2018|prizm|lukadoncic|280|");
  });

  it("keeps a real parallel and does not fold condition into the key", () => {
    const silver = normalizeIdentity({
      game: "basketball",
      year: "2018",
      setName: "Prizm",
      player: "Luka Doncic",
      number: "280",
      parallel: "Silver",
    });
    const base = normalizeIdentity({
      game: "basketball",
      year: "2018",
      setName: "Prizm",
      player: "Luka Doncic",
      number: "280",
      parallel: "raw",
    });
    assert.notEqual(silver, base);
    assert.equal(normParallel("Unlimited"), "");
  });
});

describe("match confidence", () => {
  const query = {
    game: "pokemon",
    year: "1999",
    setName: "Base Set",
    player: "Charizard",
    number: "4",
    parallel: "",
  };

  it("accepts a high match when number, name, and set agree", () => {
    const hit = matchConfidence(query, {
      name: "Charizard",
      setName: "Base Set",
      number: "4",
      year: "1999",
    });
    assert.equal(hit.confidence, "high");
    assert.equal(hit.numberMatched, true);
    assert.equal(acceptMatch(hit.confidence, hit.numberMatched), true);
  });

  it("does not accept a name-only low match", () => {
    const hit = matchConfidence(query, {
      name: "Charizard",
      setName: "Evolutions",
      number: "11",
      year: "2016",
    });
    assert.equal(hit.confidence, "low");
    assert.equal(acceptMatch(hit.confidence, hit.numberMatched), false);
  });
});

describe("graded listing filter", () => {
  it("drops slabs and grade marks", () => {
    for (const title of [
      "2018 Prizm Luka Doncic PSA 10",
      "Charizard BGS 9.5",
      "SGC 10 rookie",
      "CGC 9",
      "Beckett graded",
      "card in a slab",
      "Gem Mint 10",
    ]) {
      assert.equal(isGradedListingTitle(title), true, title);
    }
  });

  it("keeps raw titles that merely contain a card number", () => {
    for (const title of [
      "2018 Prizm Luka Doncic #280 raw",
      "1999 Pokemon Base Set Charizard 4/102",
      "Topps Chrome #10",
      "2020 Select Justin Herbert #44",
    ]) {
      assert.equal(isGradedListingTitle(title), false, title);
    }
  });
});

describe("comp aggregation", () => {
  it("drops a far outlier with 1.5 IQR once there are four prices", () => {
    const cents = [1000, 1200, 1100, 1300, 50000];
    const band = summarizeCents(cents);
    assert.ok(band);
    assert.equal(band?.dropped, 1);
    assert.equal(band?.count, 4);
    assert.equal(band?.high, 1300);
    assert.equal(band?.low, 1000);
    assert.equal(band?.avg, 1150);
  });

  it("keeps a short list instead of inventing a clamp", () => {
    const band = summarizeCents([400, 900]);
    assert.equal(band?.dropped, 0);
    assert.equal(band?.count, 2);
    assert.equal(band?.low, 400);
    assert.equal(band?.high, 900);
  });

  it("ignores zero and non-finite prices", () => {
    const mask = keepMask([0, Number.NaN, -5, 2500]);
    assert.deepEqual(mask, [false, false, false, true]);
    assert.equal(summarizeCents([0, Number.NaN]), null);
  });

  it("keeps a tight cluster when the IQR is zero", () => {
    const band = summarizeCents([800, 800, 800, 800]);
    assert.equal(band?.dropped, 0);
    assert.equal(band?.avg, 800);
  });
});
