import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sellerTransferLegs } from "./seller-transfer.ts";

describe("seller transfer legs", () => {
  it("keeps a card-only payout on the charge", () => {
    assert.deepEqual(sellerTransferLegs(10000, 0, 9000), [{ amountCents: 9000, sourceTransaction: true }]);
  });

  it("splits when the wallet share makes the charge smaller than the seller's 90%", () => {
    assert.deepEqual(sellerTransferLegs(10000, 5000, 9000), [
      { amountCents: 5000, sourceTransaction: true },
      { amountCents: 4000, sourceTransaction: false },
    ]);
  });

  it("stays on the charge when the wallet is small enough that 90% still fits", () => {
    assert.deepEqual(sellerTransferLegs(10000, 500, 9000), [{ amountCents: 9000, sourceTransaction: true }]);
  });

  it("sends a wallet-covered sale from the platform balance", () => {
    assert.deepEqual(sellerTransferLegs(10000, 10000, 9000), [{ amountCents: 9000, sourceTransaction: false }]);
  });

  it("drops a zero seller share", () => {
    assert.deepEqual(sellerTransferLegs(10000, 0, 0), []);
  });
});
