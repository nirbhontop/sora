import { describe, expect, it } from "vitest";
import { DEFAULTS, createStore, fromHash, initialState, reduce, toHash } from "../src/state";

describe("state transitions", () => {
  it("starts muted and unpaused", () => {
    expect(DEFAULTS.muted).toBe(true);
    expect(DEFAULTS.paused).toBe(false);
  });
  it("clamps and sanitises numbers", () => {
    expect(reduce(DEFAULTS, { type: "intensity", value: 4 }).intensity).toBe(1);
    expect(reduce(DEFAULTS, { type: "volume", value: -2 }).volume).toBe(0);
    expect(reduce(DEFAULTS, { type: "intensity", value: NaN }).intensity).toBe(DEFAULTS.intensity);
    expect(reduce(DEFAULTS, { type: "seed", seed: 12.9 }).seed).toBe(12);
    expect(reduce(DEFAULTS, { type: "seed", seed: 1e12 }).seed).toBe(999999);
  });
  it("rejects unknown modes and presets", () => {
    // @ts-expect-error invalid on purpose
    expect(reduce(DEFAULTS, { type: "scale", scale: "dorian" })).toBe(DEFAULTS);
    // @ts-expect-error invalid on purpose
    expect(reduce(DEFAULTS, { type: "wind", wind: "tornado" })).toBe(DEFAULTS);
  });
  it("returns the same object when nothing changes", () => {
    expect(reduce(DEFAULTS, { type: "scale", scale: DEFAULTS.scale })).toBe(DEFAULTS);
  });
  it("cannot unmute while paused", () => {
    const paused = reduce(DEFAULTS, { type: "pause", paused: true });
    expect(reduce(paused, { type: "mute", muted: false }).muted).toBe(true);
    const resumed = reduce(paused, { type: "pause", paused: false });
    expect(reduce(resumed, { type: "mute", muted: false }).muted).toBe(false);
  });
  it("reset restores defaults and mutes, but keeps the pause state", () => {
    let s = reduce(DEFAULTS, { type: "mute", muted: false });
    s = reduce(s, { type: "scale", scale: "lydian" });
    s = reduce(s, { type: "pause", paused: true });
    const r = reduce(s, { type: "reset" });
    expect(r.muted).toBe(true);
    expect(r.scale).toBe(DEFAULTS.scale);
    expect(r.paused).toBe(true);
  });
  it("loading a patch never changes sound or pause", () => {
    const s = reduce(DEFAULTS, { type: "load", patch: { muted: false, paused: true, scale: "hirajoshi" } });
    expect(s.muted).toBe(true);
    expect(s.paused).toBe(false);
    expect(s.scale).toBe("hirajoshi");
  });
  it("store notifies only with the changed keys", () => {
    const store = createStore();
    const seen: string[][] = [];
    store.subscribe((_, changed) => seen.push([...changed]));
    store.dispatch({ type: "wind", wind: "ridge" });
    store.dispatch({ type: "wind", wind: "ridge" });
    expect(seen).toEqual([["wind"]]);
  });
});

describe("hash", () => {
  it("round-trips shareable fields", () => {
    const s = reduce(reduce(DEFAULTS, { type: "scale", scale: "lydian" }), { type: "seed", seed: 42 });
    expect(initialState(toHash(s))).toEqual(s);
  });
  it("never serialises sound or pause", () => {
    expect(toHash(DEFAULTS)).not.toMatch(/mute|pause/);
  });
  it("ignores junk and clamps ranges", () => {
    expect(fromHash("#mode=bogus&wind=&gust=abc")).toEqual({});
    expect(initialState("#gust=9&vol=-3&seed=-5")).toMatchObject({ intensity: 1, volume: 0, seed: 0 });
  });
});
