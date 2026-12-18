/** String simulation, wind field and gesture detection. No DOM, no audio. */
import { clamp, safeDt, SALT, stream, valueNoise, type Rng } from "./rng";

export type WindId = "still" | "night" | "ridge" | "monsoon";

export interface WindPreset {
  id: WindId;
  label: string;
  /** Mean speed in m/s at intensity 1. */
  base: number;
  /** Peak extra speed of a gust in m/s. */
  gust: number;
  /** Fraction of fast turbulent fluctuation. */
  turbulence: number;
  /** Seconds between gust fronts. */
  period: number;
  /** Probability that a strong gust front sounds a string. */
  chime: number;
}

export const WIND_PRESETS: Record<WindId, WindPreset> = {
  still: { id: "still", label: "Still", base: 0.5, gust: 0.6, turbulence: 0.1, period: 16, chime: 0 },
  night: { id: "night", label: "Night Breeze", base: 2.2, gust: 2.4, turbulence: 0.2, period: 11, chime: 0.1 },
  ridge: { id: "ridge", label: "Ridge", base: 5, gust: 5, turbulence: 0.35, period: 7, chime: 0.12 },
  monsoon: { id: "monsoon", label: "Monsoon", base: 9, gust: 8, turbulence: 0.7, period: 4.5, chime: 0.14 },
};
export const WIND_IDS = Object.keys(WIND_PRESETS) as WindId[];

export type StrikeKind = "pluck" | "bow" | "wind";

export interface StrikeEvent {
  string: number;
  kind: StrikeKind;
  /** 0..1 */
  strength: number;
  /** 0..1, how perpendicular the crossing was. */
  brightness: number;
  /** 0..1 along the string from the top. */
  position: number;
}

export interface HarpString {
  x: number;
  y0: number;
  y1: number;
  cur: Float32Array;
  prev: Float32Array;
  damping: number;
  /** 0..1 visual activity, decays over time. */
  activity: number;
  lastStrike: number;
  lastGust: number;
}

const POINTS = 32;
const SUBSTEP = 1 / 120;
const TENSION = 0.45; // c² in grid units, must stay < 1
export const MAX_DISP = 42;
export const PLUCK_COOLDOWN = 70;
const BOW_COOLDOWN = 180;
const WIND_COOLDOWN = 1600;
const BOW_SPEED = 0.35; // px/ms below which a crossing bows rather than plucks

export class Harp {
  readonly strings: HarpString[] = [];
  wind: WindPreset = WIND_PRESETS.night;
  intensity = 0.6;
  /** 0..1 ambient motion scale (reduced-motion lowers it). */
  ambient = 1;
  time = 0;
  private seed = 1;
  private rnd: Rng = stream(1, SALT.physics);
  private acc = 0;
  private width = 1;
  private lastChime = -1e9;

  readonly count: number;

  constructor(count: number, seed = 1) {
    this.count = count;
    for (let i = 0; i < count; i++) {
      this.strings.push({
        x: 0, y0: 0, y1: 0,
        cur: new Float32Array(POINTS),
        prev: new Float32Array(POINTS),
        damping: 0.9955 - (i / count) * 0.004,
        activity: 0,
        lastStrike: -1e9,
        lastGust: 0,
      });
    }
    this.setSeed(seed);
  }

  setSeed(seed: number): void {
    this.seed = seed >>> 0;
    this.rnd = stream(this.seed, SALT.physics);
  }

  layout(w: number, h: number): void {
    this.width = w;
    const left = w * 0.22;
    const right = w * 0.86;
    const bottom = h - 60;
    const topHigh = h * 0.12;
    const topLow = h * 0.44;
    const n = this.count;
    for (let i = 0; i < n; i++) {
      const t = n === 1 ? 0 : i / (n - 1);
      const s = this.strings[i];
      s.x = left + (right - left) * t;
      // a gentle curved neck: long bass strings left, short treble right
      s.y0 = topHigh + (topLow - topHigh) * Math.pow(t, 1.25);
      s.y1 = bottom;
    }
  }

  /** Wind speed in m/s at horizontal position x (px) at time t (s). */
  windAt(x: number, t = this.time): number {
    const w = this.wind;
    const I = this.intensity * 1.4;
    const front = t / w.period - (x / Math.max(1, this.width)) * 0.6;
    const g = Math.max(0, (valueNoise(this.seed, front) + 0.25) / 1.25);
    const turb = valueNoise(this.seed + 7, t * 2.3 + x * 0.004) * w.turbulence;
    return Math.max(0, I * (w.base * (1 + turb) + w.gust * g * g));
  }

  /** Advances the simulation; returns wind-sounded strike events. */
  step(dt: number, out: StrikeEvent[]): void {
    // tab switches and dropped frames arrive as huge or invalid deltas: cap them
    this.acc += safeDt(dt);
    const nowMs = this.time * 1000;
    while (this.acc >= SUBSTEP) {
      this.acc -= SUBSTEP;
      this.time += SUBSTEP;
      for (const s of this.strings) this.integrate(s);
    }
    for (let i = 0; i < this.strings.length; i++) {
      const s = this.strings[i];
      s.activity *= Math.exp(-dt * 1.6);
      // aeolian chimes: rising through a gust threshold may sound a string
      const v = this.windAt(s.x);
      const peak = this.intensity * 1.4 * (this.wind.base + this.wind.gust * 0.55);
      const over = v > peak && peak > 1;
      if (over && s.lastGust <= peak && nowMs - s.lastStrike > WIND_COOLDOWN && nowMs - this.lastChime > 420) {
        if (this.rnd() < this.wind.chime) {
          const strength = clamp(0.25 + (v - peak) / Math.max(1, this.wind.gust), 0.2, 0.7);
          this.excite(i, 0.5, strength * 0.5, 1);
          s.lastStrike = nowMs;
          this.lastChime = nowMs;
          out.push({ string: i, kind: "wind", strength, brightness: 0.3, position: 0.5 });
        }
      }
      s.lastGust = v;
    }
  }

  private integrate(s: HarpString): void {
    const { cur, prev } = s;
    const v = this.windAt(s.x);
    const force = 1.1e-4 * v * v * this.ambient;
    const shed = Math.sin(this.time * (31 + v * 2.3) + s.x * 0.05) * 0.0012 * v * this.ambient;
    const sway = Math.sin(this.time * 0.6 + s.x * 0.013) * 0.006 * this.ambient;
    const f = force + shed + sway;
    const n = cur.length;
    let left = cur[0]; // previous-step value of the left neighbour
    for (let k = 1; k < n - 1; k++) {
      const c = cur[k];
      const lap = left - 2 * c + cur[k + 1];
      left = c;
      let next = c + (c - prev[k]) * s.damping + TENSION * lap + f;
      if (next > MAX_DISP) next = MAX_DISP;
      else if (next < -MAX_DISP) next = -MAX_DISP;
      prev[k] = c;
      cur[k] = next;
    }
    // a non-finite value can only come from bad input; recover the string at rest
    if (!Number.isFinite(cur[n >> 1])) { cur.fill(0); prev.fill(0); }
  }

  /** Inject velocity with a triangular profile centred at `pos`. */
  excite(index: number, pos: number, amount: number, dir: number): void {
    const s = this.strings[index];
    if (!s || !Number.isFinite(pos) || !Number.isFinite(amount)) return;
    const n = POINTS - 1;
    const c = clamp(pos, 0.05, 0.95) * n;
    const vel = clamp(amount, 0, 1) * 2.2 * dir;
    for (let k = 1; k < n; k++) {
      const w = k <= c ? k / c : (n - k) / (n - c);
      s.prev[k] = s.cur[k] - vel * w;
    }
    s.activity = Math.min(1, s.activity + 0.35 + amount * 0.65);
  }

  /** Displacement (px) of string `s` at height y. */
  offsetAt(s: HarpString, y: number): number {
    const t = (y - s.y0) / (s.y1 - s.y0);
    if (t <= 0 || t >= 1) return 0;
    const f = t * (POINTS - 1);
    const k = Math.floor(f);
    return s.cur[k] + (s.cur[k + 1] - s.cur[k]) * (f - k);
  }

  /**
   * Test the pointer segment a→b (px) travelled in dtMs against every string.
   */
  cross(ax: number, ay: number, bx: number, by: number, dtMs: number, out: StrikeEvent[]): void {
    const nowMs = this.time * 1000;
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy);
    if (!Number.isFinite(dist) || dist < 0.5) return;
    const speed = dist / Math.max(4, dtMs);
    const brightness = Math.abs(dx) / dist; // 1 = perpendicular to vertical strings
    for (let i = 0; i < this.strings.length; i++) {
      const s = this.strings[i];
      const fa = ax - (s.x + this.offsetAt(s, ay));
      const fb = bx - (s.x + this.offsetAt(s, by));
      if ((fa < 0) === (fb < 0)) continue;
      const u = fa / (fa - fb);
      const y = ay + dy * u;
      if (y <= s.y0 || y >= s.y1) continue;
      const kind: StrikeKind = speed < BOW_SPEED ? "bow" : "pluck";
      const cooldown = kind === "bow" ? BOW_COOLDOWN : PLUCK_COOLDOWN;
      if (nowMs - s.lastStrike < cooldown) continue;
      s.lastStrike = nowMs;
      const strength = kind === "bow"
        ? clamp(0.15 + speed * 0.9, 0.12, 0.45)
        : clamp(0.3 + (speed - BOW_SPEED) * 0.35, 0.3, 1);
      const position = (y - s.y0) / (s.y1 - s.y0);
      this.excite(i, position, kind === "bow" ? strength * 0.35 : strength, dx >= 0 ? 1 : -1);
      out.push({ string: i, kind, strength, brightness, position });
    }
  }

  /** Keyboard / programmatic pluck. */
  pluck(index: number, out: StrikeEvent[]): void {
    const nowMs = this.time * 1000;
    const s = this.strings[index];
    if (!s || nowMs - s.lastStrike < PLUCK_COOLDOWN) return;
    s.lastStrike = nowMs;
    this.excite(index, 0.3, 0.7, 1);
    out.push({ string: index, kind: "pluck", strength: 0.7, brightness: 0.75, position: 0.3 });
  }

  /** Mean wind across the frame, for the readout. */
  meanWind(): number {
    let sum = 0;
    for (const s of this.strings) sum += this.windAt(s.x);
    return sum / this.strings.length;
  }

  /** Normalised gust at x, 0..~1, for particle drift. */
  windNorm(x: number): number {
    const top = Math.max(1, WIND_PRESETS.monsoon.base + WIND_PRESETS.monsoon.gust);
    return this.windAt(x) / top;
  }
}
