/**
 * Lifecycle wiring only: build the modules, connect state → modules,
 * input → physics → audio/scene, and tear everything down on exit.
 */
import "./style.css";
import { AudioEngine } from "./audio";
import { FlowField } from "./flow";
import { bindInput } from "./input";
import { createLoop } from "./loop";
import { midiToHz, noteName, phrase, sympatheticString, tune, type Tuning } from "./melody";
import { Harp, WIND_PRESETS, type StrikeEvent } from "./physics";
import { mountReveal } from "./reveal";
import { Scene } from "./scene";
import { SPARK_CAP, SparkLayer } from "./sparkle";
import { createStore, fromHash, initialState, toHash } from "./state";
import { mountUi } from "./ui";

const STRINGS = 13;
const panFor = (i: number) => (i / (STRINGS - 1)) * 1.4 - 0.7;

function el<T extends HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e as T;
}

function start(): () => void {
  const disposers: (() => void)[] = [];
  const store = createStore(initialState(location.hash));
  const harpCanvas = el<HTMLCanvasElement>("harp");
  const heroBox = harpCanvas.parentElement as HTMLElement;
  const weatherCanvas = el<HTMLCanvasElement>("flow-weather");
  const weatherBox = weatherCanvas.parentElement as HTMLElement;

  // modules ----------------------------------------------------------------
  const harp = new Harp(STRINGS, store.get().seed);
  const scene = new Scene(harpCanvas, harp);
  const heroFlow = new FlowField(el("flow-hero"), harp,
    { colors: ["33,41,44", "47,98,120", "127,167,183"], alpha: 0.42, fade: 0.05, width: 0.9 }, 1 / 800);
  const weatherFlow = new FlowField(weatherCanvas, harp,
    { colors: ["127,167,183", "205,221,226", "243,239,231"], alpha: 0.5, fade: 0.04, width: 1 }, 1 / 650);
  const flows = [heroFlow, weatherFlow];
  const audio = new AudioEngine();
  const events: StrikeEvent[] = [];
  let tuning: Tuning = tune(store.get().scale, STRINGS, store.get().seed);
  disposers.push(mountReveal());

  // device tiering: phones and low-core machines get fewer pixels and particles
  const lowEnd = (navigator.hardwareConcurrency || 4) <= 4 || matchMedia("(pointer: coarse)").matches;
  const sceneDpr = lowEnd ? 1.5 : 2;
  const flowDpr = lowEnd ? 1 : 1.5;
  if (lowEnd) for (const f of flows) f.density = 0.6;

  // ui particles: one fixed canvas over the page, sleeping when empty
  const sparks = new SparkLayer(el("sparks"), lowEnd ? 120 : SPARK_CAP, store.get().seed);
  sparks.resize();
  disposers.push(() => sparks.dispose());

  // reduced motion: system preference, or the footer override -------------
  const motionQuery = matchMedia("(prefers-reduced-motion: reduce)");
  let motionOverride: boolean | null = null;
  const reduced = () => motionOverride ?? motionQuery.matches;
  const applyMotion = () => {
    const r = reduced();
    scene.reducedMotion = r;
    harp.ambient = r ? 0.2 : 1;
    for (const f of flows) f.calm = r;
    sparks.setEnabled(!r);
    document.documentElement.classList.toggle("reduced", r);
  };

  // state → modules --------------------------------------------------------
  const applyState = () => {
    const s = store.get();
    harp.wind = WIND_PRESETS[s.wind];
    harp.intensity = s.intensity;
    harp.setSeed(s.seed);
    scene.setSeed(s.seed);
    audio.setSeed(s.seed);
    for (const f of flows) f.setSeed(s.seed);
    sparks.pool.setSeed(s.seed);
    tuning = tune(s.scale, STRINGS, s.seed);
    scene.setLabels(tuning.names);
    audio.setVolume(s.volume);
  };

  // strikes → visuals + sound ---------------------------------------------
  const flush = (fromUser: boolean) => {
    if (!events.length) return;
    for (const e of events) {
      scene.strike(e);
      ui.lightKey(e.string);
      if (!audio.running) continue;
      if (fromUser && performance.now() - lastPointer.t < 800) {
        sparks.emit(lastPointer.x, lastPointer.y, { count: 3 + Math.round(e.strength * 7), speed: 70 + e.strength * 90, life: 1.1, size: 2, tone: 2 });
      }
      audio.play({ hz: tuning.hz[e.string], kind: e.kind, strength: e.strength, brightness: e.brightness, pan: panFor(e.string) });
      if (e.kind === "wind" && e.strength > 0.4) {
        const j = sympatheticString(tuning, e.string);
        if (j >= 0) audio.play({ hz: tuning.hz[j], kind: "wind", strength: e.strength * 0.4, brightness: 0.2, pan: panFor(j) });
      }
    }
    events.length = 0;
    if (fromUser && !audio.running) ui.nudgeSound();
  };
  const pluck = (i: number) => { harp.pluck(i, events); flush(true); };

  // pointer, hover and idle cues ----------------------------------------------
  const lastPointer = { x: 0, y: 0, t: -1e9 };
  const cueAc = new AbortController();
  const cue = { signal: cueAc.signal, passive: true };
  let trailX = 0, trailY = 0, hovered: Element | null = null, idleTimer = 0;
  const root = document.documentElement;
  const wake = () => {
    root.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = window.setTimeout(() => root.classList.add("idle"), 3200);
  };
  const CONTROL = "button, a, input, .check";
  addEventListener("pointermove", (e) => {
    lastPointer.x = e.clientX; lastPointer.y = e.clientY; lastPointer.t = performance.now();
    wake();
    if (e.pointerType === "touch" || e.target === harpCanvas) return;
    if (Math.hypot(e.clientX - trailX, e.clientY - trailY) < 28) return;
    trailX = e.clientX; trailY = e.clientY;
    sparks.emit(e.clientX, e.clientY, { count: 1, speed: 24, life: 0.9, size: 1.6, tone: 2 });
  }, cue);
  addEventListener("pointerdown", (e) => {
    lastPointer.x = e.clientX; lastPointer.y = e.clientY; lastPointer.t = performance.now();
    wake();
    sparks.emit(e.clientX, e.clientY, { count: 10, speed: 120, life: 0.7, size: 1.8, tone: 1 });
  }, cue);
  const hover = (target: EventTarget | null) => {
    const c = target instanceof Element ? target.closest(CONTROL) : null;
    if (!c || c === hovered) return;
    hovered = c;
    const r = c.getBoundingClientRect();
    sparks.emit(r.left + r.width / 2, r.top + r.height / 2, { count: 6, speed: Math.min(160, r.width * 0.9), life: 0.6, size: 1.4, tone: 1 });
  };
  addEventListener("pointerover", (e) => { if (e.pointerType !== "touch") hover(e.target); }, cue);
  addEventListener("pointerout", (e) => { if (e.target instanceof Element && e.target.closest(CONTROL) === hovered) hovered = null; }, cue);
  addEventListener("focusin", (e) => { hovered = null; hover(e.target); wake(); }, cue);
  for (const t of ["keydown", "scroll"] as const) addEventListener(t, wake, cue);
  addEventListener("resize", () => sparks.resize(), cue);
  wake();
  disposers.push(() => { cueAc.abort(); clearTimeout(idleTimer); root.classList.remove("idle"); });

  // ui ----------------------------------------------------------------------
  let soundBusy = false;
  const phraseTimers = new Set<number>();
  const ui = mountUi(store, {
    async toggleSound() {
      if (soundBusy) return;
      soundBusy = true;
      const wantOn = store.get().muted;
      ui.setSound(!wantOn, true);
      if (wantOn) {
        const ok = await audio.enable();
        store.dispatch({ type: "mute", muted: !ok });
        if (!ok) ui.announce("Audio could not start in this browser");
      } else {
        store.dispatch({ type: "mute", muted: true });
        await audio.disable();
      }
      soundBusy = false;
      ui.setSound(audio.running, false);
      ui.announce(audio.running ? "Sound on" : "Sound off");
    },
    pluck,
    phrase() {
      for (const t of phraseTimers) clearTimeout(t);
      phraseTimers.clear();
      for (const n of phrase(store.get().seed, STRINGS)) {
        const id = window.setTimeout(() => { phraseTimers.delete(id); pluck(n.index); }, n.at);
        phraseTimers.add(id);
      }
    },
    setReducedMotion(on) { motionOverride = on; applyMotion(); sizeAll(); },
  });
  disposers.push(() => { for (const t of phraseTimers) clearTimeout(t); }, () => ui.dispose());

  applyMotion();
  applyState();
  ui.setSound(false, false);
  ui.setTuning(tuning.names);
  ui.setReducedMotion(reduced());

  let hashTimer = 0;
  disposers.push(store.subscribe((s, changed) => {
    if (changed.has("muted") || changed.has("paused")) {
      if (changed.size === 1) return;
    }
    applyState();
    if (changed.has("scale") || changed.has("seed")) ui.setTuning(tuning.names);
    if (changed.has("scale")) ui.announce(`Mode: ${s.scale}`);
    clearTimeout(hashTimer);
    hashTimer = window.setTimeout(() => history.replaceState(null, "", toHash(store.get())), 150);
  }), () => clearTimeout(hashTimer));

  const onHash = () => store.dispatch({ type: "load", patch: fromHash(location.hash) });
  addEventListener("hashchange", onHash);
  disposers.push(() => removeEventListener("hashchange", onHash));

  // input ---------------------------------------------------------------------
  disposers.push(bindInput(harpCanvas, STRINGS, {
    segment(ax, ay, bx, by, dtMs) {
      harp.cross(ax, ay, bx, by, dtMs, events);
      const d = Math.max(8, dtMs);
      const cap = (v: number) => Math.max(-3, Math.min(3, v));
      heroFlow.disturb(bx, by, cap((bx - ax) / d), cap((by - ay) / d));
      flush(true);
    },
    point: (x, y) => scene.pointer(x, y),
    pluck,
    focus(i) {
      scene.focus = i;
      if (i >= 0) ui.announce(`String ${i + 1}, ${tuning.names[i]}`);
    },
  }));

  // sizing ------------------------------------------------------------------
  const sizeHero = () => {
    const r = heroBox.getBoundingClientRect();
    scene.resize(r.width, r.height, sceneDpr);
    harp.layout(r.width, r.height);
    heroFlow.resize(r.width, r.height, flowDpr);
  };
  const sizeWeather = () => {
    const r = weatherBox.getBoundingClientRect();
    weatherFlow.resize(r.width, r.height, flowDpr);
  };
  const sizeAll = () => { sizeHero(); sizeWeather(); };
  const ro = new ResizeObserver((entries) => {
    for (const e of entries) (e.target === heroBox ? sizeHero : sizeWeather)();
  });
  ro.observe(heroBox);
  ro.observe(weatherBox);
  const onMotion = () => { applyMotion(); sizeAll(); };
  motionQuery.addEventListener("change", onMotion);
  disposers.push(() => ro.disconnect(), () => motionQuery.removeEventListener("change", onMotion));

  // frame loop: runs only while something is visible and the tab is shown -----
  let heroVisible = true;
  let weatherVisible = false;
  let slowTime = 0;
  let readoutAt = 0;
  const loop = createLoop((dt, now) => {
    harp.step(dt, events);
    if (heroVisible) {
      flush(false);
      heroFlow.presence = Math.min(1, heroFlow.presence + dt * 0.6);
      heroFlow.step(dt);
      scene.draw(dt);
    } else {
      events.length = 0; // off-screen wind does not sound
    }
    if (weatherVisible) {
      weatherFlow.presence = Math.min(1, weatherFlow.presence + dt * 0.8);
      weatherFlow.step(dt);
    }
    // adaptive quality: sustained long frames shed particles
    slowTime = dt > 0.024 ? slowTime + dt : Math.max(0, slowTime - dt * 0.5);
    if (slowTime > 1.2) { slowTime = 0; for (const f of flows) f.degrade(); }
    if (now - readoutAt > 250) {
      readoutAt = now;
      const root = tuning.midi[0];
      ui.readout({ voices: audio.activeVoices, windMs: harp.meanWind(), root: `${noteName(root)} ${midiToHz(root).toFixed(1)} Hz` });
    }
  });
  const gate = () => {
    const show = (heroVisible || weatherVisible) && !store.get().paused;
    if (show) loop.start(); else loop.stop();
  };
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.target === heroBox) heroVisible = e.isIntersecting;
      else weatherVisible = e.isIntersecting;
    }
    gate();
  });
  io.observe(heroBox);
  io.observe(weatherBox);
  const onVisibility = () => {
    const hidden = document.visibilityState === "hidden";
    store.dispatch({ type: "pause", paused: hidden });
    if (hidden) void audio.suspend();
    else void audio.resume().then(() => ui.setSound(audio.running, false));
    gate();
  };
  document.addEventListener("visibilitychange", onVisibility);
  disposers.push(() => { loop.stop(); io.disconnect(); }, () => document.removeEventListener("visibilitychange", onVisibility));

  // the entrance: halo blooms, title rises, strings tune in
  requestAnimationFrame(() => document.documentElement.classList.add("ready"));
  gate();

  return () => {
    for (const d of disposers.reverse()) d();
    for (const f of flows) f.clear();
    void audio.dispose();
  };
}

const stop = start();
addEventListener("pagehide", (e) => { if (!e.persisted) stop(); });
if (import.meta.hot) import.meta.hot.dispose(stop);
