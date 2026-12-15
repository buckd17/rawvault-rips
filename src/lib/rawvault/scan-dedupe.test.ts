import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DUPLICATE_COOLDOWN_MS,
  DUPLICATE_DISTANCE,
  dHash,
  hamming,
  rememberSeen,
  shouldScan,
} from "./scan-dedupe.ts";

function gradient(width: number, height: number, dir: "ltr" | "rtl" | "flat"): Uint8Array {
  const luma = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const tone = dir === "flat" ? 40 : dir === "ltr" ? x * 24 : (width - 1 - x) * 24;
      luma[y * width + x] = tone;
    }
  }
  return luma;
}

describe("image hash", () => {
  it("matches the same card and separates a different one", () => {
    const width = 9;
    const height = 8;
    const left = dHash(gradient(width, height, "ltr"), width, height);
    const again = dHash(gradient(width, height, "ltr"), width, height);
    const right = dHash(gradient(width, height, "rtl"), width, height);
    assert.equal(left.length, 16);
    assert.equal(hamming(left, again), 0);
    assert.ok(hamming(left, right) > DUPLICATE_DISTANCE);
  });
});

describe("continuous dedupe", () => {
  const now = 1_000_000;
  const hash = "0123456789abcdef";
  const other = "fedcba9876543210";

  it("scans the first card", () => {
    const decision = shouldScan({ now, hash, recent: [], frameWasEmpty: true });
    assert.equal(decision.scan, true);
    assert.equal(decision.reason, "new");
  });

  it("does not rescan a card that stays in the frame", () => {
    const recent = [{ hash, at: now - 500 }];
    const held = shouldScan({ now, hash, recent, frameWasEmpty: false });
    assert.equal(held.scan, false);
    assert.equal(held.reason, "duplicate");
    const close = `0123456789abcde${(Number.parseInt("f", 16) ^ 1).toString(16)}`;
    assert.ok(hamming(hash, close) <= DUPLICATE_DISTANCE);
    const jitter = shouldScan({ now, hash: close, recent, frameWasEmpty: false });
    assert.equal(jitter.scan, false);
    assert.equal(jitter.reason, "duplicate");
  });

  it("scans a new card immediately, even inside the cooldown", () => {
    const recent = [{ hash, at: now - 400 }];
    const dropped = shouldScan({ now, hash: other, recent, frameWasEmpty: true });
    assert.equal(dropped.scan, true);
    assert.equal(dropped.reason, "new");
    assert.ok(hamming(hash, other) > DUPLICATE_DISTANCE);
  });

  it("waits out the cooldown when the same card leaves and comes back", () => {
    const recent = [{ hash, at: now - 1_000 }];
    const soon = shouldScan({ now, hash, recent, frameWasEmpty: true });
    assert.equal(soon.scan, false);
    assert.equal(soon.reason, "cooldown");
    const later = shouldScan({
      now: now + DUPLICATE_COOLDOWN_MS,
      hash,
      recent,
      frameWasEmpty: true,
    });
    assert.equal(later.scan, true);
  });

  it("lets a rescan bypass the lock and keeps a short memory", () => {
    const forced = shouldScan({
      now,
      hash,
      recent: [{ hash, at: now }],
      frameWasEmpty: false,
      bypass: true,
    });
    assert.equal(forced.scan, true);
    const memory = rememberSeen([{ hash, at: now }], hash, now + 10);
    assert.equal(memory.length, 1);
    assert.equal(memory[0]?.hash, hash);
  });
});
