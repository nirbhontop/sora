import { describe, expect, it } from "vitest";
import { Harp, MAX_DISP, WIND_PRESETS, type StrikeEvent } from "../src/physics";
import { phrase, tune } from "../src/melody";

function harp(seed = 5) {
  const h = new Harp(13, seed);
  h.layout(800, 600);
  return h;
}
const maxDisp = (h: Harp) => Math.max(...h.strings.flatMap((s) => [...s.cur].map(Math.abs)));
const allFinite = (h: Harp) => h.strings.every((s) => s.cur.every(Number.isFinite) && s.prev.every(Number.isFinite));

describe("physics bounds", () => {
  it("never exceeds the displacement clamp, even in a maxed monsoon with plucks", () => {
    const h = harp();
    h.wind = WIND_PRESETS.monsoon;
    h.intensity = 1;
    const out: StrikeEvent[] = [];
    for (let i = 0; i < 600; i++) {
      if (i % 7 === 0) h.pluck(i % 13, out);
      h.step(1 / 60, out);
    }
    expect(maxDisp(h)).toBeLessThanOrEqual(MAX_DISP);
    expect(allFinite(h)).toBe(true);
  });
  it("ignores NaN, negative and infinite dt", () => {
    const h = harp();
    const before = h.time;
    for (const dt of [NaN, -1, Infinity, -Infinity]) h.step(dt, []);
    expect(h.time).toBe(before);
    expect(allFinite(h)).toBe(true);
  });
  it("caps a tab-switch spike to one small step", () => {
    const h = harp();
    h.step(30, []);
    expect(h.time).toBeLessThanOrEqual(0.05 + 1e-9);
  });
  it("ignores non-finite pointer input", () => {
    const h = harp();
    const out: StrikeEvent[] = [];
    h.cross(NaN, 0, 10, 10, 16, out);
    h.excite(0, NaN, 1, 1);
    expect(out).toEqual([]);
    expect(allFinite(h)).toBe(true);
  });
  it("a still harp settles", () => {
    const h = harp();
    h.wind = WIND_PRESETS.still;
    h.intensity = 0;
    h.ambient = 0;
    h.pluck(3, []);
    for (let i = 0; i < 60 * 20; i++) h.step(1 / 60, []);
    expect(maxDisp(h)).toBeLessThan(0.5);
  });
});

describe("gesture", () => {
  it("a fast crossing plucks, a slow one bows, and cooldown blocks repeats", () => {
    const h = harp();
    h.step(1 / 60, []);
    const s = h.strings[6];
    const out: StrikeEvent[] = [];
    h.cross(s.x - 30, 300, s.x + 30, 300, 16, out);
    expect(out.map((e) => [e.string, e.kind])).toEqual([[6, "pluck"]]);
    h.cross(s.x + 30, 300, s.x - 30, 300, 16, out);
    expect(out).toHaveLength(1);
    const t = h.strings[2];
    h.cross(t.x - 3, 300, t.x + 3, 300, 40, out);
    expect(out[1]?.kind).toBe("bow");
  });
});

describe("determinism", () => {
  it("the same seed produces identical wind, chimes and strings", () => {
    const run = (seed: number) => {
      const h = harp(seed);
      h.wind = WIND_PRESETS.ridge;
      h.intensity = 1;
      const out: StrikeEvent[] = [];
      for (let i = 0; i < 1800; i++) h.step(1 / 60, out);
      return { chimes: out.map((e) => e.string), wind: h.meanWind(), shape: [...h.strings[4].cur] };
    };
    expect(run(11)).toEqual(run(11));
    expect(run(11)).not.toEqual(run(12));
  });
  it("tuning and phrases are pure functions of their seed", () => {
    expect(tune("hirajoshi", 13, 3)).toEqual(tune("hirajoshi", 13, 3));
    expect(tune("hirajoshi", 13, 3).hz).not.toEqual(tune("hirajoshi", 13, 4).hz);
    const p = phrase(2417, 13);
    expect(p).toEqual(phrase(2417, 13));
    expect(p.every((n) => n.index >= 0 && n.index < 13)).toBe(true);
  });
});
