import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { disputeCloseAction } from "./dispute-outcome.ts";

describe("dispute close", () => {
  it("unfreezes a win and reverses a loss", () => {
    assert.equal(disputeCloseAction("won"), "unfreeze");
    assert.equal(disputeCloseAction("warning_closed"), "unfreeze");
    assert.equal(disputeCloseAction("lost"), "reverse");
    assert.equal(disputeCloseAction("charge_refunded"), "reverse");
    assert.equal(disputeCloseAction("under_review"), "ignore");
  });
});
