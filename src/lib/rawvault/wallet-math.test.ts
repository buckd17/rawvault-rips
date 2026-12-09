import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cashAvailable } from "./wallet-math.ts";

describe("wallet cash", () => {
  it("lets a deposit on hold be spent and blocks a dispute freeze", () => {
    const held = cashAvailable(5000, 5000, 0);
    assert.equal(held.spendableCents, 5000);
    assert.equal(held.withdrawableCents, 0);
    const frozen = cashAvailable(5000, 0, 2000);
    assert.equal(frozen.spendableCents, 3000);
    assert.equal(frozen.withdrawableCents, 3000);
  });
});
