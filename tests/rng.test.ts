import { describe, expect, it } from "vitest";
import { MAX_SEED, freshSeed, mulberry32, safeDt, stream, valueNoise } from "../src/rng";

const take = (r: () => number, n: number) => Array.from({ length: n }, r);

describe("rng", () => {
  it("same seed gives the same sequence", () => {
    expect(take(mulberry32(42), 50)).toEqual(take(mulberry32(42), 50));
  });
  it("different seeds diverge", () => {
    expect(take(mulberry32(1), 5)).not.toEqual(take(mulberry32(2), 5));
  });
  it("values stay in [0, 1)", () => {
    for (const v of take(mulberry32(7), 10_000)) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it("salted streams are independent of each other", () => {
    expect(take(stream(9, 1), 5)).not.toEqual(take(stream(9, 2), 5));
    expect(take(stream(9, 1), 5)).toEqual(take(stream(9, 1), 5));
  });
  it("value noise is pure and bounded", () => {
    for (let x = -50; x < 50; x += 0.37) {
      const v = valueNoise(3, x);
      expect(v).toBe(valueNoise(3, x));
      expect(Math.abs(v)).toBeLessThanOrEqual(1);
    }
  });
  it("freshSeed stays within the shareable range", () => {
    for (let i = 0; i < 100; i++) {
      const s = freshSeed();
      expect(Number.isInteger(s) && s >= 0 && s <= MAX_SEED).toBe(true);
    }
  });
  it("safeDt rejects NaN, negatives and spikes", () => {
    expect(safeDt(NaN)).toBe(0);
    expect(safeDt(-1)).toBe(0);
    expect(safeDt(Infinity)).toBe(0);
    expect(safeDt(5)).toBe(0.05);
    expect(safeDt(0.016)).toBe(0.016);
  });
});
