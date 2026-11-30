import assert from "node:assert/strict";
import test from "node:test";
import { barTotal, plateBreakdown, roundToPlate } from "../lib/plates";

test("breaks down an exact bar load into per-side plates", () => {
  assert.deepEqual(plateBreakdown(225, 45, [45, 25, 10, 5, 2.5]), {
    loads: [{ plate: 45, count: 2 }],
    loadedPerSide: 90,
    achieved: 225,
    short: 0,
  });
});

test("reports the closest achievable load when available plates fall short", () => {
  assert.deepEqual(plateBreakdown(205, 45, [45, 25]), {
    loads: [
      { plate: 45, count: 1 },
      { plate: 25, count: 1 },
    ],
    loadedPerSide: 70,
    achieved: 185,
    short: 20,
  });
});

test("computes totals and rounds planned loads like a plate rack", () => {
  assert.equal(barTotal({ 45: 2, 10: 1, 2.5: 1 }, 45, [45, 25, 10, 5, 2.5]), 250);
  assert.equal(roundToPlate(232), 230);
  assert.equal(roundToPlate(233), 235);
});
