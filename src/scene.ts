/**
 * The sculpture. Draws the harp as a shaded object, its strings, and the
 * short-lived light of each strike: sparks, travelling rings, glow, and the
 * ribbon left by the hand. Reads physics state; never mutates it.
 */
import type { Harp, StrikeEvent } from "./physics";
import { safeDt, SALT, stream, type Rng } from "./rng";

const INK = "33,41,44";
const ACCENT = "47,98,120";
const SKY = "127,167,183";

interface Ring { x: number; y: number; r: number; life: number; speed: number; }
interface Trail { x: number; y: number; t: number; }

const MAX_SPARKS = 700;
const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);

export class Scene {
  private ctx: CanvasRenderingContext2D;
  private w = 1;
  private h = 1;
  private dpr = 1;
  private rings: Ring[] = [];
  private trail: Trail[] = [];
  // sparks in typed arrays: x, y, vx, vy, life, size
  private sx = new Float32Array(MAX_SPARKS);
  private sy = new Float32Array(MAX_SPARKS);
  private svx = new Float32Array(MAX_SPARKS);
  private svy = new Float32Array(MAX_SPARKS);
  private sl = new Float32Array(MAX_SPARKS);
  private ss = new Float32Array(MAX_SPARKS);
  private sc = new Uint8Array(MAX_SPARKS);
  private sparkHead = 0;
  private labels: string[] = [];
  private clock = 0;
  private rnd: Rng = stream(1, SALT.sparks);
  focus = -1;
  reducedMotion = false;
  /** Seconds since the intro began. */
  intro = 0;

  constructor(private canvas: HTMLCanvasElement, private harp: Harp) {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("2D canvas unavailable");
    this.ctx = ctx;
  }

  setLabels(names: string[]): void { this.labels = names; }

  setSeed(seed: number): void { this.rnd = stream(seed, SALT.sparks); }

  resize(w: number, h: number, dprCap: number): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
    this.w = w;
    this.h = h;
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
  }

  pointer(x: number, y: number): void {
    this.trail.push({ x, y, t: this.clock });
    if (this.trail.length > 40) this.trail.shift();
  }

  strike(e: StrikeEvent): void {
    const s = this.harp.strings[e.string];
    const len = s.y1 - s.y0;
    const y = s.y0 + len * e.position;
    const x = s.x + this.harp.offsetAt(s, y);
    const n = Math.round((e.kind === "pluck" ? 14 : 6) + e.strength * (e.kind === "pluck" ? 34 : 10));
    for (let i = 0; i < n; i++) {
      const j = this.sparkHead;
      this.sparkHead = (j + 1) % MAX_SPARKS;
      const along = (this.rnd() - 0.5) * len * (e.kind === "wind" ? 0.9 : 0.35);
      const side = this.rnd() < 0.5 ? -1 : 1;
      const sp = (20 + this.rnd() * 120) * (0.4 + e.strength);
      this.sx[j] = x;
      this.sy[j] = Math.min(s.y1, Math.max(s.y0, y + along * this.rnd()));
      this.svx[j] = side * sp;
      this.svy[j] = (this.rnd() - 0.6) * sp * 0.5;
      this.sl[j] = 0.7 + this.rnd() * 0.9;
      this.ss[j] = 0.6 + this.rnd() * (e.kind === "pluck" ? 2 : 1.2);
      this.sc[j] = this.rnd() < 0.4 ? 1 : 0;
    }
    this.rings.push({ x, y, r: 3, life: 1, speed: 60 + e.strength * 140 });
    if (e.kind === "pluck") this.rings.push({ x, y, r: 1, life: 0.8, speed: 30 + e.strength * 60 });
    if (this.rings.length > 40) this.rings.splice(0, this.rings.length - 40);
  }

  draw(rawDt: number): void {
    const dt = safeDt(rawDt);
    const { ctx, w, h, harp } = this;
    this.clock += dt;
    this.intro += dt;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const strings = harp.strings;
    if (!strings.length) return;

    const bodyIn = easeOut(this.intro / 1.4);
    ctx.globalAlpha = bodyIn;
    this.drawBody();
    ctx.globalAlpha = 1;
    this.drawStrings();
    this.drawRings(dt);
    this.drawSparks(dt);
    this.drawTrail();
  }

  // -------------------------------------------------------------------
  private drawBody(): void {
    const { ctx, harp } = this;
    const S = harp.strings;
    const first = S[0], last = S[S.length - 1];
    const span = last.x - first.x;
    const thick = (i: number) => 22 - (i / (S.length - 1)) * 14; // neck tapers to the treble
    const pillarX = first.x - span * 0.09;
    const baseY = first.y1;

    // ground shadow
    const sh = ctx.createRadialGradient(first.x + span / 2, baseY + 22, 4, first.x + span / 2, baseY + 22, span * 0.62);
    sh.addColorStop(0, `rgba(${INK},0.18)`);
    sh.addColorStop(1, `rgba(${INK},0)`);
    ctx.fillStyle = sh;
    ctx.beginPath();
    ctx.ellipse(first.x + span / 2, baseY + 22, span * 0.62, 14, 0, 0, Math.PI * 2);
    ctx.fill();

    // neck: a smooth band through the tuning pins
    const top: [number, number][] = [[pillarX - 8, first.y0 - 30]];
    const bot: [number, number][] = [[pillarX + 14, first.y0 + 6]];
    S.forEach((s, i) => { top.push([s.x, s.y0 - thick(i)]); bot.push([s.x, s.y0 + 2]); });
    top.push([last.x + 26, last.y0 - 6]);
    bot.push([last.x + 30, last.y0 + 4]);
    const grad = ctx.createLinearGradient(0, first.y0 - 40, 0, last.y0 + 10);
    grad.addColorStop(0, "#38464b");
    grad.addColorStop(0.55, "#21292c");
    grad.addColorStop(1, "#151b1d");
    ctx.fillStyle = grad;
    ctx.beginPath();
    smooth(ctx, top, true);
    smooth(ctx, bot.slice().reverse(), false);
    ctx.closePath();
    ctx.fill();
    // highlight along the crest
    ctx.strokeStyle = `rgba(${SKY},0.55)`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    smooth(ctx, top.map(([x, y]) => [x, y + 3] as [number, number]), true);
    ctx.stroke();

    // column: a tapered pillar
    const colGrad = ctx.createLinearGradient(pillarX - 12, 0, pillarX + 14, 0);
    colGrad.addColorStop(0, "#151b1d");
    colGrad.addColorStop(0.45, "#3a494e");
    colGrad.addColorStop(1, "#1b2326");
    ctx.fillStyle = colGrad;
    ctx.beginPath();
    ctx.moveTo(pillarX - 9, first.y0 - 24);
    ctx.quadraticCurveTo(pillarX - 16, (first.y0 + baseY) / 2, pillarX - 13, baseY + 6);
    ctx.lineTo(pillarX + 13, baseY + 6);
    ctx.quadraticCurveTo(pillarX + 6, (first.y0 + baseY) / 2, pillarX + 12, first.y0);
    ctx.closePath();
    ctx.fill();

    // base: a slim soundboard plinth
    const bg = ctx.createLinearGradient(0, baseY - 6, 0, baseY + 14);
    bg.addColorStop(0, "#3a494e");
    bg.addColorStop(1, "#151b1d");
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.moveTo(pillarX - 18, baseY + 12);
    ctx.lineTo(pillarX - 12, baseY - 4);
    ctx.lineTo(last.x + 34, baseY - 2);
    ctx.quadraticCurveTo(last.x + 44, baseY + 4, last.x + 36, baseY + 12);
    ctx.closePath();
    ctx.fill();

    // tuning pins with a cool glint
    S.forEach((s, i) => {
      const lit = s.activity;
      ctx.fillStyle = lit > 0.05 ? `rgba(${SKY},${0.5 + lit * 0.5})` : "rgba(205,221,226,0.75)";
      ctx.beginPath();
      ctx.arc(s.x, s.y0 - thick(i) * 0.45, 2.2, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  private drawStrings(): void {
    const { ctx, harp } = this;
    const S = harp.strings;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      // intro: each string is drawn down from its pin in turn
      const grow = easeOut((this.intro - 0.25 - i * 0.07) / 0.9);
      if (grow <= 0) continue;
      const a = s.activity;
      const n = s.cur.length - 1;
      const len = (s.y1 - s.y0) * grow;
      const path = () => {
        ctx.beginPath();
        ctx.moveTo(s.x + s.cur[0], s.y0);
        for (let k = 1; k < n; k++) {
          const x0 = s.x + s.cur[k], y0 = s.y0 + (len * k) / n;
          const x1 = s.x + s.cur[k + 1], y1 = s.y0 + (len * (k + 1)) / n;
          ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
        }
        ctx.lineTo(s.x + s.cur[n], s.y0 + len);
      };
      if (a > 0.03) {
        // resonance glow: wide soft strokes under the string
        path();
        ctx.strokeStyle = `rgba(${SKY},${(a * 0.22).toFixed(3)})`;
        ctx.lineWidth = 10 * a + 2;
        ctx.stroke();
        ctx.strokeStyle = `rgba(${SKY},${(a * 0.35).toFixed(3)})`;
        ctx.lineWidth = 3.5;
        ctx.stroke();
      }
      path();
      ctx.lineWidth = 1.7 - (i / S.length) * 0.8;
      ctx.strokeStyle = a > 0.03 ? mix(a) : `rgba(${INK},0.82)`;
      ctx.stroke();

      if (grow >= 1) {
        ctx.fillStyle = `rgba(${INK},0.9)`;
        ctx.beginPath();
        ctx.arc(s.x + s.cur[n], s.y1, 1.8, 0, Math.PI * 2);
        ctx.fill();
        const label = this.labels[i];
        if (label) {
          ctx.font = "10px 'JetBrains Mono', ui-monospace, monospace";
          ctx.textAlign = "center";
          ctx.fillStyle = i === this.focus || a > 0.15 ? `rgba(${ACCENT},1)` : `rgba(${INK},0.45)`;
          ctx.fillText(label, s.x, s.y1 + 34);
        }
      }
    }
    if (this.focus >= 0 && this.focus < S.length) {
      const s = S[this.focus];
      ctx.strokeStyle = `rgba(${ACCENT},0.9)`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(s.x, s.y1 + 30, 11, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawRings(dt: number): void {
    const ctx = this.ctx;
    ctx.lineWidth = 1;
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.life -= dt * 0.75;
      if (r.life <= 0) { this.rings.splice(i, 1); continue; }
      r.r += r.speed * dt * (0.4 + r.life);
      ctx.strokeStyle = `rgba(${ACCENT},${(r.life * r.life * 0.5).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(r.x, r.y, r.r, r.r * 0.62, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  private drawSparks(dt: number): void {
    const ctx = this.ctx;
    const drag = Math.exp(-dt * 2.6);
    const lift = this.reducedMotion ? 0 : -8;
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = c ? `rgb(${ACCENT})` : `rgb(${SKY})`;
      for (let i = 0; i < MAX_SPARKS; i++) {
        if (this.sl[i] <= 0 || this.sc[i] !== c) continue;
        this.sl[i] -= dt;
        this.svx[i] *= drag;
        this.svy[i] = this.svy[i] * drag + lift * dt;
        this.sx[i] += this.svx[i] * dt + this.harp.windAt(this.sx[i]) * 4 * dt;
        this.sy[i] += this.svy[i] * dt;
        const l = Math.max(0, this.sl[i]);
        ctx.globalAlpha = Math.min(1, l * 1.4);
        const sz = this.ss[i] * (0.4 + l * 0.6);
        ctx.fillRect(this.sx[i] - sz / 2, this.sy[i] - sz / 2, sz, sz);
      }
    }
    ctx.globalAlpha = 1;
  }

  private drawTrail(): void {
    const ctx = this.ctx;
    const T = this.trail;
    while (T.length && this.clock - T[0].t > 0.45) T.shift();
    if (T.length < 2) return;
    ctx.lineCap = "round";
    for (let i = 1; i < T.length; i++) {
      const age = (this.clock - T[i].t) / 0.45;
      const k = 1 - age;
      ctx.strokeStyle = `rgba(${ACCENT},${(k * 0.35).toFixed(3)})`;
      ctx.lineWidth = 0.5 + k * 3;
      ctx.beginPath();
      ctx.moveTo(T[i - 1].x, T[i - 1].y);
      ctx.lineTo(T[i].x, T[i].y);
      ctx.stroke();
    }
  }
}

/** Catmull-Rom-ish smoothing through points using quadratic midpoints. */
function smooth(ctx: CanvasRenderingContext2D, pts: [number, number][], move: boolean): void {
  if (move) ctx.moveTo(pts[0][0], pts[0][1]); else ctx.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i];
    const [x1, y1] = pts[i + 1];
    ctx.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
  }
  const end = pts[pts.length - 1];
  ctx.lineTo(end[0], end[1]);
}

function mix(a: number): string {
  const t = Math.min(1, a * 1.4);
  const r = Math.round(33 + (47 - 33) * t);
  const g = Math.round(41 + (98 - 41) * t);
  const b = Math.round(44 + (120 - 44) * t);
  return `rgba(${r},${g},${b},0.95)`;
}
