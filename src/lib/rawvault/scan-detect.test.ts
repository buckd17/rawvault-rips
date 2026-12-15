import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  applyH,
  binderCells,
  cardPresent,
  coverMap,
  homography,
  meanAbsDiff,
  nextSteady,
  quadFromLuma,
  warpRgba,
  type Quad,
} from "./scan-detect.ts";

function paint(width: number, height: number, fill: (x: number, y: number) => number): Uint8Array {
  const luma = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) luma[y * width + x] = fill(x, y);
  }
  return luma;
}

describe("stillness", () => {
  it("counts steady frames and resets when the frame moves", () => {
    const still = new Uint8Array([10, 20, 30, 40]);
    assert.equal(meanAbsDiff(still, still), 0);
    const moved = new Uint8Array([80, 90, 100, 110]);
    assert.ok(meanAbsDiff(still, moved) > 8);
    assert.equal(nextSteady(3, 2), 4);
    assert.equal(nextSteady(3, 40), 0);
  });
});

describe("card in the guide", () => {
  it("rejects a flat frame and accepts a card that fills it", () => {
    const flat = paint(40, 56, () => 30);
    assert.equal(cardPresent(flat, 40, 56), false);
    assert.equal(quadFromLuma(flat, 40, 56), null);
    const card = paint(40, 56, (x, y) => {
      const inside = x >= 4 && x <= 35 && y >= 4 && y <= 51;
      if (!inside) return 8;
      return (x + y) % 2 === 0 ? 30 : 220;
    });
    assert.equal(cardPresent(card, 40, 56), true);
    const quad = quadFromLuma(card, 40, 56);
    assert.ok(quad);
    assert.ok(quad[0].x < 10 && quad[1].x > 28);
  });
});

describe("perspective", () => {
  it("maps a quad back onto a straight card", () => {
    const quad: Quad = [
      { x: 0, y: 0 },
      { x: 10, y: 1 },
      { x: 9, y: 11 },
      { x: 1, y: 10 },
    ];
    const h = homography(quad, quad);
    assert.ok(h);
    const mid = applyH(h ?? [], 5, 5);
    assert.ok(Math.abs(mid.x - 5) < 0.05);
    assert.ok(Math.abs(mid.y - 5) < 0.05);
    const rgba = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 0, 255,
    ]);
    const corners: Quad = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 1, y: 1 },
      { x: 0, y: 1 },
    ];
    const warped = warpRgba(rgba, 2, 2, corners, 2, 2);
    assert.ok(warped);
    assert.equal(warped?.[0], 255);
    assert.equal(warped?.[5], 255);
    assert.equal(warped?.[10], 255);
  });
});

describe("cover map", () => {
  it("converts a guide on a covered video into video pixels", () => {
    const mapped = coverMap(1000, 1000, 500, 1000, { x: 0, y: 0, w: 500, h: 1000 });
    assert.ok(Math.abs(mapped.x - 250) < 0.01);
    assert.ok(Math.abs(mapped.y) < 0.01);
    assert.ok(Math.abs(mapped.w - 500) < 0.01);
    assert.ok(Math.abs(mapped.h - 1000) < 0.01);
  });
});

describe("binder split", () => {
  it("splits two cards on a gutter and ignores a blank page", () => {
    const width = 120;
    const height = 80;
    const page = paint(width, height, (x, y) => {
      const left = x >= 4 && x <= 50 && y >= 4 && y <= 74;
      const right = x >= 70 && x <= 116 && y >= 4 && y <= 74;
      if (!left && !right) return 0;
      return (x + y) % 2 === 0 ? 40 : 200;
    });
    const cells = binderCells(page, width, height);
    assert.equal(cells.length, 2);
    assert.ok(cells[0].x < cells[1].x);
    const blank = paint(width, height, () => 12);
    assert.equal(binderCells(blank, width, height).length, 0);
  });
});
