/**
 * Web Audio engine. Created lazily on a user gesture; nothing is allocated
 * (and nothing sounds) until `enable()` succeeds.
 *
 * voice:  noise burst → bandpass ─┐
 *         4 sine partials ────────┴→ voice gain → panner → dry ─────────────┐
 *                                                      └→ send → convolver ─┤
 *                                                               → delay ⟲ ──┴→ master → limiter → out
 */
import type { StrikeKind } from "./physics";
import { SALT, stream, type Rng } from "./rng";

interface Voice {
  out: GainNode;
  sources: AudioScheduledSourceNode[];
  nodes: AudioNode[];
  end: number;
  stopped: boolean;
}

export interface NoteRequest {
  hz: number;
  kind: StrikeKind;
  strength: number;
  brightness: number;
  /** -1..1 */
  pan: number;
}

const MAX_VOICES = 18;
const PARTIALS = [
  { ratio: 1, gain: 1, decay: 1 },
  { ratio: 2.004, gain: 0.42, decay: 0.55 },
  { ratio: 3.011, gain: 0.2, decay: 0.38 },
  { ratio: 4.027, gain: 0.09, decay: 0.26 },
];

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private send: GainNode | null = null;
  private dry: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private graph: AudioNode[] = [];
  private voices: Voice[] = [];
  private volume = 0.7;
  private enabled = false;
  /** Seeded so the noise, room and per-note jitter are reproducible too. */
  private rnd: Rng = stream(1, SALT.audio);

  setSeed(seed: number): void { this.rnd = stream(seed, SALT.audio); }

  get running(): boolean {
    return this.enabled && this.ctx?.state === "running";
  }

  get activeVoices(): number {
    if (!this.ctx) return 0;
    const t = this.ctx.currentTime;
    let n = 0;
    for (const v of this.voices) if (!v.stopped && v.end > t) n++;
    return n;
  }

  /** Must be called from a user gesture. Resolves true if audio is running. */
  async enable(): Promise<boolean> {
    if (!this.ctx) this.build();
    const ctx = this.ctx!;
    if (ctx.state !== "running") {
      try { await ctx.resume(); } catch { return false; }
    }
    if (ctx.state !== "running") return false;
    this.enabled = true;
    const g = this.master!.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime);
    g.linearRampToValueAtTime(this.volume, ctx.currentTime + 0.25);
    return true;
  }

  async disable(): Promise<void> {
    this.enabled = false;
    const ctx = this.ctx;
    if (!ctx) return;
    const g = this.master!.gain;
    g.cancelScheduledValues(ctx.currentTime);
    g.setValueAtTime(g.value, ctx.currentTime);
    g.linearRampToValueAtTime(0, ctx.currentTime + 0.15);
    await new Promise((r) => setTimeout(r, 180));
    // the context may have been disposed or re-enabled while we waited
    if (this.ctx === ctx && !this.enabled && ctx.state === "running") {
      for (const v of this.voices) this.kill(v, 0);
      await ctx.suspend();
    }
  }

  /** Pause for hidden tabs without changing the user's sound preference. */
  async suspend(): Promise<void> {
    if (this.ctx && this.ctx.state === "running") await this.ctx.suspend();
  }

  async resume(): Promise<void> {
    if (this.ctx && this.enabled && this.ctx.state === "suspended") {
      try { await this.ctx.resume(); } catch { /* resumes on next gesture */ }
    }
  }

  setVolume(v: number): void {
    this.volume = v;
    if (this.ctx && this.master && this.enabled) {
      this.master.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    }
  }

  play(req: NoteRequest): void {
    const ctx = this.ctx;
    if (!ctx || !this.running) return;
    this.reap();
    while (this.liveCount() >= MAX_VOICES) this.steal();

    const t = ctx.currentTime + 0.005;
    const isPluck = req.kind === "pluck";
    // low strings ring longer; bowing swells; wind sits quietly in the room
    const base = (isPluck ? 4.2 : 3.2) * Math.pow(220 / req.hz, 0.35);
    const attack = isPluck ? 0.004 : req.kind === "bow" ? 0.22 : 0.4;
    const peak = (isPluck ? 0.2 : req.kind === "bow" ? 0.09 : 0.075) * (0.35 + req.strength * 0.65);

    const out = ctx.createGain();
    out.gain.value = 1;
    const pan = ctx.createStereoPanner();
    pan.pan.value = req.pan;
    out.connect(pan);
    pan.connect(this.dry!);
    pan.connect(this.send!);

    const voice: Voice = { out, sources: [], nodes: [out, pan], end: t + base * 1.2 + attack, stopped: false };

    // modal partials
    const bright = 0.4 + req.brightness * 0.6;
    for (let p = 0; p < PARTIALS.length; p++) {
      const P = PARTIALS[p];
      const f = req.hz * P.ratio;
      if (f > 9000) continue;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.value = f;
      const g = ctx.createGain();
      const level = peak * P.gain * (p === 0 ? 1 : bright);
      const tau = (base * P.decay) / 4.6; // ~-40 dB at base*decay
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(level, t + attack);
      g.gain.setTargetAtTime(0, t + attack, tau);
      osc.connect(g).connect(out);
      const stop = t + attack + base * P.decay * 1.2;
      osc.start(t);
      osc.stop(stop);
      voice.sources.push(osc);
      voice.nodes.push(g);
    }

    // excitation: filtered noise burst (pluck = short and bright, bow = breathy and resonant)
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.playbackRate.value = 0.8 + this.rnd() * 0.4;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    const ng = ctx.createGain();
    if (isPluck) {
      bp.frequency.value = Math.min(9000, req.hz * (2 + req.brightness * 5));
      bp.Q.value = 1.4;
      ng.gain.setValueAtTime(peak * 0.9 * (0.4 + req.brightness), t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
      src.start(t, this.rnd(), 0.06);
    } else {
      bp.frequency.value = req.hz * 2;
      bp.Q.value = 28;
      ng.gain.setValueAtTime(0, t);
      ng.gain.linearRampToValueAtTime(peak * 2.2, t + attack);
      ng.gain.setTargetAtTime(0, t + attack, 0.25);
      src.start(t, this.rnd() * 0.3, attack + 1.2);
    }
    src.connect(bp).connect(ng).connect(out);
    voice.sources.push(src);
    voice.nodes.push(bp, ng);

    const last = voice.sources[0];
    if (last) last.onended = () => this.release(voice);
    this.voices.push(voice);
  }

  async dispose(): Promise<void> {
    for (const v of this.voices) this.release(v);
    this.voices = [];
    for (const n of this.graph) n.disconnect();
    this.graph = [];
    if (this.ctx && this.ctx.state !== "closed") await this.ctx.close();
    this.ctx = null;
    this.enabled = false;
  }

  // ---------------------------------------------------------------------

  private build(): void {
    const ctx = new AudioContext({ latencyHint: "interactive" });
    this.ctx = ctx;

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -9;
    limiter.knee.value = 4;
    limiter.ratio.value = 18;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;

    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(limiter).connect(ctx.destination);

    const dry = ctx.createGain();
    dry.gain.value = 0.8;
    dry.connect(master);

    const send = ctx.createGain();
    send.gain.value = 0.55;

    const verb = ctx.createConvolver();
    verb.buffer = this.impulse(ctx, 3.4);
    const verbOut = ctx.createGain();
    verbOut.gain.value = 0.5;
    send.connect(verb).connect(verbOut).connect(master);

    // soft filtered feedback delay
    const delay = ctx.createDelay(2);
    delay.delayTime.value = 0.37;
    const fb = ctx.createGain();
    fb.gain.value = 0.3;
    const tone = ctx.createBiquadFilter();
    tone.type = "lowpass";
    tone.frequency.value = 2200;
    const delayOut = ctx.createGain();
    delayOut.gain.value = 0.22;
    send.connect(delay);
    delay.connect(tone).connect(fb).connect(delay);
    tone.connect(delayOut).connect(master);

    // two shared seconds of white noise for every excitation
    const len = ctx.sampleRate * 2;
    const noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = this.rnd() * 2 - 1;

    this.noise = noise;
    this.master = master;
    this.dry = dry;
    this.send = send;
    this.graph = [limiter, master, dry, send, verb, verbOut, delay, fb, tone, delayOut];
  }

  /** Generated stereo room: decaying noise that darkens over time. */
  private impulse(ctx: AudioContext, seconds: number): AudioBuffer {
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / len;
        const k = 0.15 + 0.8 * t; // one-pole lowpass coefficient increases → darker tail
        lp += (this.rnd() * 2 - 1 - lp) * (1 - k);
        d[i] = lp * Math.pow(1 - t, 2.6) * (i < rate * 0.01 ? i / (rate * 0.01) : 1);
      }
    }
    return buf;
  }

  private liveCount(): number {
    let n = 0;
    for (const v of this.voices) if (!v.stopped) n++;
    return n;
  }

  private steal(): void {
    const v = this.voices.find((x) => !x.stopped);
    if (v) this.kill(v, 0.03);
  }

  private kill(v: Voice, fade: number): void {
    if (v.stopped || !this.ctx) return;
    v.stopped = true;
    const t = this.ctx.currentTime;
    v.out.gain.cancelScheduledValues(t);
    v.out.gain.setValueAtTime(v.out.gain.value, t);
    v.out.gain.linearRampToValueAtTime(0, t + fade + 0.005);
    for (const s of v.sources) {
      try { s.stop(t + fade + 0.02); } catch { /* already stopped */ }
    }
  }

  private release(v: Voice): void {
    v.stopped = true;
    for (const n of v.nodes) n.disconnect();
    for (const s of v.sources) { s.onended = null; s.disconnect(); }
    const i = this.voices.indexOf(v);
    if (i >= 0) this.voices.splice(i, 1);
  }

  private reap(): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const v of this.voices) if (!v.stopped && v.end < t) v.stopped = true;
  }
}
