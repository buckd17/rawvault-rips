import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FREE_SCANS, PRO_SCANS } from "./limits.ts";
import { cardsInScan, chargeDecision, scansRoom } from "./scan-limits.ts";
import { sourcedRawCents } from "./value-math.ts";

describe("scan limits", () => {
  it("counts every card in a batch or a multi scan", () => {
    assert.equal(cardsInScan(1), 1);
    assert.equal(cardsInScan(3), 3);
    assert.equal(cardsInScan(9), 9);
    assert.equal(cardsInScan(0), 0);
    assert.equal(cardsInScan(-2), 0);
    const batch = chargeDecision({ plan: "free", scansUsed: 0, cards: 3 });
    assert.equal(batch.allow, true);
    assert.equal(batch.consume, 3);
    const page = chargeDecision({ plan: "pro", scansUsed: 90, cards: 9 });
    assert.equal(page.allow, true);
    assert.equal(page.consume, 9);
  });

  it("stops free and pro at the daily cap", () => {
    assert.equal(FREE_SCANS, 8);
    assert.equal(PRO_SCANS, 100);
    const last = chargeDecision({ plan: "free", scansUsed: 7, cards: 1 });
    assert.equal(last.allow, true);
    assert.equal(last.consume, 1);
    const over = chargeDecision({ plan: "free", scansUsed: 6, cards: 3 });
    assert.equal(over.allow, false);
    assert.equal(over.consume, 0);
    const spent = chargeDecision({ plan: "free", scansUsed: 8, cards: 1 });
    assert.equal(spent.allow, false);
    const pro = chargeDecision({ plan: "pro", scansUsed: 99, cards: 2 });
    assert.equal(pro.allow, false);
    assert.equal(scansRoom({ plan: "free", scansUsed: 5 }), 3);
  });

  it("lets the creator bypass the cap without consuming a scan", () => {
    const byName = chargeDecision({ plan: "creator", scansUsed: 2_000_000, cards: 9 });
    assert.equal(byName.allow, true);
    assert.equal(byName.consume, 0);
    const byFlag = chargeDecision({ plan: "pro", creator: true, scansUsed: 5000, cards: 9 });
    assert.equal(byFlag.allow, true);
    assert.equal(byFlag.consume, 0);
    assert.equal(scansRoom({ plan: "pro", creator: true, scansUsed: 5000 }), Number.POSITIVE_INFINITY);
  });
});

describe("sourced price", () => {
  it("does not treat an AI guess as the price", () => {
    assert.equal(
      sourcedRawCents({
        source: "model",
        compCount: 1,
        avg: 2500,
        ladder: { raw: 2500 },
      }),
      null,
    );
    assert.equal(sourcedRawCents({ source: "sourced", compCount: 0, avg: 2500, ladder: { raw: 2500 } }), null);
    assert.equal(sourcedRawCents({ source: "sourced", compCount: 3, avg: 1800, ladder: { raw: 1800 } }), 1800);
  });
});
