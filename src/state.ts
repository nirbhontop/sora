/**
 * Typed application state, pure transitions and hash serialisation.
 *
 * Invariants (all enforced by `reduce`, covered by tests):
 *  - numeric fields are always finite and clamped to their range;
 *  - `muted` starts true, and `reset` and links can never switch sound on;
 *  - while `paused`, sound cannot be switched on (there is no gesture to unlock it);
 *  - the hash carries only shareable fields (never muted/paused).
 */
import { SCALES, type ScaleId } from "./melody";
import { WIND_PRESETS, type WindId } from "./physics";
import { MAX_SEED } from "./rng";

export interface SoraState {
  muted: boolean;
  paused: boolean;
  volume: number;
  scale: ScaleId;
  wind: WindId;
  intensity: number;
  seed: number;
}

export type Action =
  | { type: "scale"; scale: ScaleId }
  | { type: "wind"; wind: WindId }
  | { type: "intensity"; value: number }
  | { type: "volume"; value: number }
  | { type: "seed"; seed: number }
  | { type: "mute"; muted: boolean }
  | { type: "pause"; paused: boolean }
  | { type: "load"; patch: Partial<SoraState> }
  | { type: "reset" };

export const DEFAULTS: Readonly<SoraState> = Object.freeze({
  muted: true,
  paused: false,
  volume: 0.7,
  scale: "pentatonic",
  wind: "night",
  intensity: 0.55,
  seed: 2417,
});

const unit = (v: number, fallback: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback);
const seedOf = (v: number, fallback: number) =>
  Number.isFinite(v) ? Math.min(MAX_SEED, Math.max(0, Math.floor(v))) : fallback;

/** Pure transition. Returns the same object when nothing changes. */
export function reduce(s: Readonly<SoraState>, a: Action): Readonly<SoraState> {
  let next: SoraState;
  switch (a.type) {
    case "scale":
      next = a.scale in SCALES ? { ...s, scale: a.scale } : s; break;
    case "wind":
      next = a.wind in WIND_PRESETS ? { ...s, wind: a.wind } : s; break;
    case "intensity":
      next = { ...s, intensity: unit(a.value, s.intensity) }; break;
    case "volume":
      next = { ...s, volume: unit(a.value, s.volume) }; break;
    case "seed":
      next = { ...s, seed: seedOf(a.seed, s.seed) }; break;
    case "mute":
      next = !a.muted && s.paused ? s : { ...s, muted: a.muted }; break;
    case "pause":
      next = { ...s, paused: a.paused }; break;
    case "load": {
      // shareable fields only; sound and pause state never come from a link
      const p = a.patch;
      let t: Readonly<SoraState> = s;
      if (p.scale !== undefined) t = reduce(t, { type: "scale", scale: p.scale });
      if (p.wind !== undefined) t = reduce(t, { type: "wind", wind: p.wind });
      if (p.intensity !== undefined) t = reduce(t, { type: "intensity", value: p.intensity });
      if (p.volume !== undefined) t = reduce(t, { type: "volume", value: p.volume });
      if (p.seed !== undefined) t = reduce(t, { type: "seed", seed: p.seed });
      return t;
    }
    case "reset":
      next = { ...DEFAULTS, paused: s.paused }; break;
  }
  return shallowEqual(s, next) ? s : next;
}

function shallowEqual(a: Readonly<SoraState>, b: Readonly<SoraState>): boolean {
  for (const k of Object.keys(a) as (keyof SoraState)[]) if (a[k] !== b[k]) return false;
  return true;
}

type Listener = (s: Readonly<SoraState>, changed: ReadonlySet<keyof SoraState>) => void;

export interface Store {
  get(): Readonly<SoraState>;
  dispatch(a: Action): void;
  subscribe(fn: Listener): () => void;
}

export function createStore(initial: Readonly<SoraState> = DEFAULTS): Store {
  let state = initial;
  const listeners = new Set<Listener>();
  return {
    get: () => state,
    dispatch(a) {
      const next = reduce(state, a);
      if (next === state) return;
      const changed = new Set<keyof SoraState>();
      for (const k of Object.keys(next) as (keyof SoraState)[]) if (next[k] !== state[k]) changed.add(k);
      state = next;
      for (const fn of listeners) fn(state, changed);
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
  };
}

const num = (v: string | null): number | undefined => {
  if (v === null || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};

/** Parse "#mode=lydian&wind=ridge&gust=0.70&seed=123&vol=0.60". Unknown values are dropped. */
export function fromHash(hash: string): Partial<SoraState> {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const out: Partial<SoraState> = {};
  const mode = p.get("mode");
  if (mode && mode in SCALES) out.scale = mode as ScaleId;
  const wind = p.get("wind");
  if (wind && wind in WIND_PRESETS) out.wind = wind as WindId;
  const gust = num(p.get("gust"));
  if (gust !== undefined) out.intensity = gust;
  const vol = num(p.get("vol"));
  if (vol !== undefined) out.volume = vol;
  const seed = num(p.get("seed"));
  if (seed !== undefined) out.seed = seed;
  return out;
}

export function toHash(s: Readonly<SoraState>): string {
  const p = new URLSearchParams({
    mode: s.scale,
    wind: s.wind,
    gust: s.intensity.toFixed(2),
    seed: String(s.seed),
    vol: s.volume.toFixed(2),
  });
  return `#${p.toString()}`;
}

/** The state a page load starts from: defaults, then whatever the link may set. */
export function initialState(hash: string): Readonly<SoraState> {
  return reduce(DEFAULTS, { type: "load", patch: fromHash(hash) });
}
