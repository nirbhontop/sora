/**
 * Wind made visible: streamline particles advected through a seeded,
 * divergence-free (curl) field plus the harp's live wind. Trails persist on
 * their own canvas and fade with destination-out, so each frame costs one
 * stroked path regardless of trail length.
 */
import { safeDt, SALT, stream, type Rng } from "./rng";

export interface FlowTheme {
  /** "r,g,b" strings */
  colors: string[];
  alpha: number;
  fade: number;
  width: number;
}

export interface WindSource {
  windAt(x: number): number;
}

interface Wave { kx: number; ky: number; w: number; a: number; ph: number; }

export class FlowField {
  private ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private n = 0;
  private x = new Float32Array(0);
  private y = new Float32Array(0);
  private vx = new Float32Array(0);
  private vy = new Float32Array(0);
  private age = new Float32Array(0);
  private life = new Float32Array(0);
  private band = new Uint8Array(0);
  private waves: Wave[] = [];
  private rnd: Rng = stream(1, SALT.flow);
  private stir = { x: -1e4, y: -1e4, dx: 0, dy: 0, t: 0 };
  private t = 0;
  /** 0..1 global opacity used for the intro fade. */
  presence = 0;
  density = 1;
  calm = false;

  constructor(private canvas: HTMLCanvasElement, private wind: WindSource, private theme: FlowTheme, private perArea = 1 / 1500) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
  }

  setSeed(seed: number): void {
    const r = stream(seed, SALT.flow);
    this.rnd = stream(seed, SALT.flow + 1);
    this.waves = [];
    for (let i = 0; i < 4; i++) {
      const s = 0.0016 * (1 + i * 1.35);
      const ang = r() * Math.PI * 2;
      this.waves.push({ kx: Math.cos(ang) * s, ky: Math.sin(ang) * s, w: 0.12 + r() * 0.25, a: 34 / (1 + i * 0.9), ph: r() * 6.28 });
    }
  }

  resize(w: number, h: number, dprCap: number): void {
    this.w = Math.max(1, w);
    this.h = Math.max(1, h);
    this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.allocate();
  }

  private allocate(): void {
    const target = Math.round(Math.min(2600, this.w * this.h * this.perArea) * this.density * (this.calm ? 0.35 : 1));
    this.n = Math.max(40, target);
    const n = this.n;
    this.x = new Float32Array(n); this.y = new Float32Array(n);
    this.vx = new Float32Array(n); this.vy = new Float32Array(n);
    this.age = new Float32Array(n); this.life = new Float32Array(n);
    this.band = new Uint8Array(n);
    for (let i = 0; i < n; i++) this.spawn(i, true);
  }

  /** Lower particle count when frames run long. */
  degrade(): boolean {
    if (this.density <= 0.3) return false;
    this.density *= 0.7;
    this.allocate();
    return true;
  }

  private spawn(i: number, anywhere: boolean): void {
    this.x[i] = anywhere ? this.rnd() * this.w : -10 - this.rnd() * 40;
    this.y[i] = this.rnd() * this.h;
    this.vx[i] = 0;
    this.vy[i] = 0;
    this.age[i] = anywhere ? this.rnd() * 4 : 0;
    this.life[i] = 3 + this.rnd() * 6;
    this.band[i] = Math.floor(this.rnd() * this.theme.colors.length);
  }

  /** Pointer motion in local px; particles nearby are swept along. */
  disturb(x: number, y: number, dx: number, dy: number): void {
    this.stir = { x, y, dx, dy, t: 1 };
  }

  step(rawDt: number): void {
    const dt = safeDt(rawDt);
    if (dt === 0) return;
    const ctx = this.ctx;
    this.t += dt;
    const motion = this.calm ? 0.25 : 1;
    const { waves, x, y, vx, vy, age, life } = this;
    const st = this.stir;
    st.t *= Math.exp(-dt * 3);
    const stirR2 = 130 * 130;

    for (let i = 0; i < this.n; i++) {
      // curl of Σ a·sin(k·p + ωt): v = (∂ψ/∂y, −∂ψ/∂x)
      let cx = 0, cy = 0;
      for (const wv of waves) {
        const c = Math.cos(wv.kx * x[i] + wv.ky * y[i] + wv.w * this.t + wv.ph) * wv.a;
        cx += c * wv.ky * 650;
        cy -= c * wv.kx * 650;
      }
      const wind = this.wind.windAt(x[i]);
      let tx = 22 + wind * 22 + cx;
      let ty = cy;
      if (st.t > 0.02) {
        const ddx = x[i] - st.x, ddy = y[i] - st.y;
        const d2 = ddx * ddx + ddy * ddy;
        if (d2 < stirR2) {
          const f = (1 - d2 / stirR2) * st.t * 60;
          tx += st.dx * f;
          ty += st.dy * f;
        }
      }
      // ease velocity toward the field for silky motion
      const k = 1 - Math.exp(-dt * 2.2);
      vx[i] += (tx - vx[i]) * k;
      vy[i] += (ty - vy[i]) * k;
      x[i] += vx[i] * dt * motion;
      y[i] += vy[i] * dt * motion;
      age[i] += dt;
      if (x[i] > this.w + 20 || y[i] < -30 || y[i] > this.h + 30 || x[i] < -60 || age[i] > life[i]) {
        this.spawn(i, age[i] > life[i]);
      }
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = "destination-out";
    ctx.fillStyle = `rgba(0,0,0,${this.calm ? 0.25 : this.theme.fade})`;
    ctx.fillRect(0, 0, this.w, this.h);
    ctx.globalCompositeOperation = "source-over";
    ctx.lineWidth = this.theme.width;
    ctx.lineCap = "round";

    const colors = this.theme.colors;
    for (let b = 0; b < colors.length; b++) {
      ctx.strokeStyle = `rgba(${colors[b]},${(this.theme.alpha * this.presence).toFixed(3)})`;
      ctx.beginPath();
      for (let i = 0; i < this.n; i++) {
        if (this.band[i] !== b || age[i] < 0.05) continue;
        // fade in and out over a particle's life by skipping its ends
        const lifeT = age[i] / life[i];
        if (lifeT < 0.04 || lifeT > 0.96) continue;
        // a velocity streak: long when fast, a point when still
        ctx.moveTo(x[i] - vx[i] * 0.16, y[i] - vy[i] * 0.16);
        ctx.lineTo(x[i], y[i]);
      }
      ctx.stroke();
    }
  }

  clear(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }
}
