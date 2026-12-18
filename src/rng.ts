/**
 * The single source of randomness. Everything that varies is derived from a
 * seed through these functions; the only entropy enters via `freshSeed()`,
 * called when a person explicitly asks for a new seed.
 */

export type Rng = () => number;

/** Mulberry32: tiny, fast, good enough for art. Returns floats in [0, 1). */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Independent stream for a named subsystem, so adding draws in one never shifts another. */
export function stream(seed: number, salt: number): Rng {
  return mulberry32((seed ^ Math.imul(salt, 0x9e3779b1)) >>> 0);
}

export const SALT = {
  physics: 0xa11ce,
  melody: 0x51f15e,
  flow: 0xf10e,
  sparks: 0x5ba2c,
  audio: 0xa0d10,
  ui: 0x0b1e5,
} as const;

function hash(seed: number, i: number): number {
  let h = (seed ^ Math.imul(i, 0x27d4eb2d)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 1D value noise in [-1, 1]. Pure function of (seed, x). */
export function valueNoise(seed: number, x: number): number {
  const i = Math.floor(x);
  const f = x - i;
  const u = f * f * (3 - 2 * f);
  const a = hash(seed, i) * 2 - 1;
  const b = hash(seed, i + 1) * 2 - 1;
  return a + (b - a) * u;
}

export const MAX_SEED = 999999;

/** The one deliberate entropy source: a new seed on user request. */
export function freshSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % (MAX_SEED + 1);
}

export const clamp = (v: number, lo: number, hi: number): number =>
  v < lo ? lo : v > hi ? hi : v;

/** Sanitises a frame delta: non-finite or negative becomes 0, spikes are capped. */
export function safeDt(dt: number, max = 0.05): number {
  return Number.isFinite(dt) && dt > 0 ? Math.min(dt, max) : 0;
}
