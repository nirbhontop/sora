import { describe, expect, it } from "vitest";
import { SparkPool } from "../src/sparkle";

const burst = { count: 50, speed: 100, life: 0.5, size: 2, tone: 1 };

describe("SparkPool", () => {
  it("never exceeds its cap", () => {
    const p = new SparkPool(64, 1);
    for (let k = 0; k < 10; k++) p.emit(100, 100, burst);
    expect(p.count).toBe(64);
    expect(p.emit(100, 100, burst)).toBe(0);
  });

  it("reaps dead particles and keeps survivors compact", () => {
    const p = new SparkPool(100, 1);
    p.emit(100, 100, burst);
    for (let k = 0; k < 120; k++) p.step(1 / 60, 800, 600);
    expect(p.count).toBe(0);
  });

  it("clamps huge and invalid dt", () => {
    const p = new SparkPool(100, 3);
    p.emit(400, 300, { ...burst, life: 10 });
    const x0 = Array.from(p.x.subarray(0, p.count));
    p.step(Number.NaN, 800, 600);
    p.step(-1, 800, 600);
    expect(Array.from(p.x.subarray(0, p.count))).toEqual(x0);
    p.step(30, 800, 600); // a tab switch: treated as 50 ms
    for (let i = 0; i < p.count; i++) expect(Math.abs(p.x[i] - 400)).toBeLessThan(10);
  });

  it("rejects non-finite positions", () => {
    const p = new SparkPool(10, 1);
    expect(p.emit(Number.NaN, 0, burst)).toBe(0);
    expect(p.count).toBe(0);
  });

  it("is deterministic for a seed", () => {
    const a = new SparkPool(40, 9), b = new SparkPool(40, 9);
    a.emit(10, 10, burst); b.emit(10, 10, burst);
    a.step(0.1, 800, 600); b.step(0.1, 800, 600);
    expect(Array.from(a.vx)).toEqual(Array.from(b.vx));
    b.setSeed(10); b.clear(); b.emit(10, 10, burst);
    a.clear(); a.emit(10, 10, burst);
    expect(Array.from(a.vx)).not.toEqual(Array.from(b.vx));
  });
});
