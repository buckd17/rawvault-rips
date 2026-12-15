import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { alternateMatches, desksFor, parallelsFor, routeGame } from "./scan-categories.ts";
import type { CatalogMatch } from "./types.ts";

function match(id: string, source: CatalogMatch["source"] = "pokemontcg"): CatalogMatch {
  return {
    source,
    sourceLabel: source,
    id,
    name: id,
    setName: "Base",
    year: "1999",
    number: id,
    image: null,
    url: "https://example.com",
    confidence: "high",
  };
}

describe("scan desks", () => {
  it("narrows a chosen category and keeps the legacy fan-out", () => {
    assert.deepEqual(desksFor("pokemon", "basketball"), ["pokemon"]);
    assert.deepEqual(desksFor("sports", "pokemon"), ["sports"]);
    assert.deepEqual(desksFor("mtg", ""), ["mtg"]);
    assert.deepEqual(desksFor("yugioh", ""), ["yugioh"]);
    assert.deepEqual(desksFor("onepiece", ""), ["onepiece"]);
    assert.deepEqual(desksFor("lorcana", ""), ["lorcana"]);
    assert.deepEqual(desksFor("", "pokemon"), ["pokemon", "sports"]);
    assert.deepEqual(desksFor("tcg", "magic"), ["mtg", "sports"]);
    assert.equal(routeGame("sports", "basketball"), "basketball");
    assert.equal(routeGame("mtg", "basketball"), "magic");
  });

  it("offers the detected parallel and the next matches", () => {
    const list = parallelsFor("pokemon", "Gold Star");
    assert.equal(list[0], "Gold Star");
    assert.ok(list.includes("Reverse Holo"));
    const top = match("4");
    const alts = alternateMatches(top, [top, match("5"), match("6"), match("7"), match("8"), match("9")]);
    assert.deepEqual(
      alts.map((row) => row.id),
      ["5", "6", "7", "8"],
    );
  });
});
