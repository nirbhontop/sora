/**
 * UI particle layer: small motes that answer the pointer, control hovers and
 * sounded notes. A fixed-size typed-array pool (no per-frame allocation), a
 * hard cap, seeded randomness and clamped dt. The simulation (`SparkPool`) has
 * no DOM dependency so it can be tested; `SparkLayer` draws it on one canvas.
 */
import { clamp, safeDt, SALT, stream, type Rng } from "./rng";
import { createLoop } from "./loop";

export const SPARK_CAP = 220;

export interface Burst {
  count: number;
  /** px/s */
  speed: number;
  /** seconds */
  life: number;
  /** px */
  size: number;
  /** 0 = ink, 1 = accent, 2 = sky */
  tone: number;
  /** radians; omit for a full ring */
  angle?: number;
  spread?: number;
}

export class SparkPool {
  readonly cap: number;
  readonly x: Float32Array; readonly y: Float32Array;
  readonly vx: Float32Array; readonly vy: Float32Array;
  readonly age: Float32Array; readonly life: Float32Array;
  readonly size: Float32Array; readonly tone: Uint8Array;
  /** Live particles occupy [0, count); dead ones are swap-removed. */
  count = 0;
  private rng: Rng;

  constructor(cap = SPARK_CAP, seed = 1) {
    this.cap = Math.max(0, Math.floor(cap));
    const f = () => new Float32Array(this.cap);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f();
    this.age = f(); this.life = f(); this.size = f();
    this.tone = new Uint8Array(this.cap);
    this.rng = stream(seed, SALT.ui);
  }

  setSeed(seed: number): void { this.rng = stream(seed, SALT.ui); }

  emit(px: number, py: number, b: Burst): number {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return 0;
    const n = Math.min(Math.max(0, Math.floor(b.count)), this.cap - this.count);
    const r = this.rng;
    for (let k = 0; k < n; k++) {
      const i = this.count++;
      const a = b.angle === undefined
        ? r() * Math.PI * 2
        : b.angle + (r() - 0.5) * (b.spread ?? 1);
      const s = b.speed * (0.35 + r() * 0.65);
      this.x[i] = px; this.y[i] = py;
      this.vx[i] = Math.cos(a) * s; this.vy[i] = Math.sin(a) * s;
      this.age[i] = 0;
      this.life[i] = Math.max(0.05, b.life * (0.6 + r() * 0.4));
      this.size[i] = b.size * (0.5 + r() * 0.5);
      this.tone[i] = b.tone;
    }
    return n;
  }

  step(rawDt: number, w: number, h: number): void {
    const dt = safeDt(rawDt);
    if (!dt) return;
    const drag = Math.exp(-3.2 * dt);
    let i = 0;
    while (i < this.count) {
      const age = this.age[i] + dt;
      const out = this.x[i] < -40 || this.y[i] < -40 || this.x[i] > w + 40 || this.y[i] > h + 40;
      if (age >= this.life[i] || out || !Number.isFinite(this.x[i] + this.y[i])) {
        this.kill(i);
        continue; // the swapped-in particle now sits at i
      }
      this.age[i] = age;
      this.vx[i] *= drag;
      this.vy[i] = this.vy[i] * drag - 14 * dt; // a slight lift, like warm air
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      i++;
    }
  }

  clear(): void { this.count = 0; }

  private kill(i: number): void {
    const j = --this.count;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j];
    this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.age[i] = this.age[j]; this.life[i] = this.life[j];
    this.size[i] = this.size[j]; this.tone[i] = this.tone[j];
  }
}

const TONES = ["#111618", "#1f5a73", "#7fa7b7"];

export class SparkLayer {
  readonly pool: SparkPool;
  enabled = true;
  private ctx: CanvasRenderingContext2D;
  private w = 0; private h = 0;
  private loop = createLoop((dt) => this.frame(dt));

  constructor(private canvas: HTMLCanvasElement, cap: number, seed: number) {
    this.pool = new SparkPool(cap, seed);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2d context unavailable");
    this.ctx = ctx;
  }

  resize(): void {
    const dpr = clamp(window.devicePixelRatio || 1, 1, 2);
    this.w = innerWidth; this.h = innerHeight;
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /** Emits in viewport coordinates and wakes the loop; it sleeps again when empty. */
  emit(x: number, y: number, b: Burst): void {
    if (!this.enabled) return;
    if (this.pool.emit(x, y, b) > 0) this.loop.start();
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) { this.pool.clear(); this.loop.stop(); this.ctx.clearRect(0, 0, this.w, this.h); }
  }

  dispose(): void { this.setEnabled(false); }

  private frame(dt: number): void {
    const p = this.pool;
    p.step(dt, this.w, this.h);
    const c = this.ctx;
    c.clearRect(0, 0, this.w, this.h);
    for (let i = 0; i < p.count; i++) {
      const t = p.age[i] / p.life[i];
      const a = (1 - t) * (1 - t) * 0.85;
      const r = p.size[i] * (1 - t * 0.5);
      c.globalAlpha = a;
      c.fillStyle = TONES[p.tone[i]] ?? TONES[0];
      c.beginPath();
      c.arc(p.x[i], p.y[i], r, 0, Math.PI * 2);
      c.fill();
    }
    c.globalAlpha = 1;
    if (p.count === 0) { this.loop.stop(); c.clearRect(0, 0, this.w, this.h); }
  }
}
