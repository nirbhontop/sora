/** DOM controls. Talks to the rest of the app only through the store and callbacks. */
import { SCALES, SCALE_IDS, type ScaleId } from "./melody";
import { WIND_IDS, WIND_PRESETS, type WindId } from "./physics";
import { freshSeed } from "./rng";
import { toHash, type Store } from "./state";

export interface UiCallbacks {
  toggleSound(): Promise<void>;
  pluck(index: number): void;
  phrase(): void;
  setReducedMotion(on: boolean): void;
}

export interface Readout {
  voices: number;
  windMs: number;
  root: string;
}

export interface Ui {
  setSound(on: boolean, pending: boolean): void;
  setTuning(names: string[]): void;
  lightKey(index: number): void;
  readout(r: Readout): void;
  setReducedMotion(on: boolean): void;
  /** Gentle cue that a note was played while sound is off. */
  nudgeSound(): void;
  announce(text: string): void;
  dispose(): void;
}

const MODE_COPY: Record<ScaleId, { tag: string; desc: string }> = {
  pentatonic: { tag: "Five notes · open", desc: "No half steps, so nothing clashes. The way most wind harps are strung." },
  hirajoshi: { tag: "Five notes · shadowed", desc: "A Japanese koto tuning with two half steps. Quiet and a little cold." },
  lydian: { tag: "Seven notes · bright", desc: "A raised fourth that never quite resolves. Light on water." },
};

const WIND_COPY: Record<WindId, string> = {
  still: "Barely moving air. The strings only sway.",
  night: "Cool air off the river. A note now and then.",
  ridge: "Steady wind over an open crest. Phrases arrive.",
  monsoon: "Heavy, warm gusts. The whole harp sings.",
};

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing`);
  return el as T;
};

export function mountUi(store: Store, cb: UiCallbacks): Ui {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const timers = new Set<number>();
  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => { timers.delete(id); fn(); }, ms);
    timers.add(id);
  };

  const soundBtns = [...document.querySelectorAll<HTMLButtonElement>("[data-sound]")];
  const footSound = $<HTMLInputElement>("foot-sound");
  const footMotion = $<HTMLInputElement>("foot-motion");
  const volume = $<HTMLInputElement>("volume");
  const intensity = $<HTMLInputElement>("intensity");
  const intensityOut = $<HTMLOutputElement>("intensity-out");
  const seedOut = $<HTMLOutputElement>("seed");
  const share = $<HTMLButtonElement>("share");
  const keys = $("keys");
  const announcer = $("announce");
  const capWeather = $("cap-weather");
  const capWind = $("cap-wind");
  const specRange = $("spec-range");
  const rVoices = $("r-voices");
  const rWind = $("r-wind");
  const rRoot = $("r-root");

  function radio<T extends string>(group: HTMLElement, label: string, ids: T[], cls: string,
    fill: (b: HTMLButtonElement, id: T) => void, pick: (id: T) => void) {
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", label);
    const buttons = ids.map((id) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = cls;
      b.setAttribute("role", "radio");
      b.dataset.id = id;
      fill(b, id);
      b.addEventListener("click", () => pick(id), on);
      group.appendChild(b);
      return b;
    });
    group.addEventListener("keydown", (e) => {
      const d = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const i = buttons.findIndex((b) => b.getAttribute("aria-checked") === "true");
      const j = (i + d + buttons.length) % buttons.length;
      buttons[j].focus();
      pick(ids[j]);
    }, on);
    return (id: T) => {
      for (const b of buttons) {
        const sel = b.dataset.id === id;
        b.setAttribute("aria-checked", String(sel));
        b.tabIndex = sel ? 0 : -1;
      }
    };
  }

  const syncScale = radio($("scale-group"), "Tuning mode", SCALE_IDS, "mode", (b, id) => {
    b.innerHTML = `<span class="mono">${MODE_COPY[id].tag}</span><strong>${SCALES[id].label}</strong><span class="desc">${MODE_COPY[id].desc}</span>`;
  }, (id) => store.dispatch({ type: "scale", scale: id }));

  const syncWind = radio($("wind-group"), "Weather", WIND_IDS, "preset", (b, id) => {
    b.innerHTML = `<strong>${WIND_PRESETS[id].label}</strong><span>${WIND_COPY[id]}</span>`;
  }, (id) => store.dispatch({ type: "wind", wind: id }));

  const keyButtons: HTMLButtonElement[] = [];
  const setTuning = (names: string[]) => {
    if (!keyButtons.length) {
      names.forEach((_, i) => {
        const b = document.createElement("button");
        b.type = "button";
        b.addEventListener("click", () => cb.pluck(i), on);
        keys.appendChild(b);
        keyButtons.push(b);
      });
    }
    names.forEach((n, i) => {
      const key = i < 10 ? String((i + 1) % 10) : "";
      keyButtons[i].innerHTML = `<span>${n}</span><span aria-hidden="true">${key}</span>`;
      keyButtons[i].setAttribute("aria-label", `Pluck ${n}`);
    });
    specRange.textContent = `${names[0]} to ${names[names.length - 1]}`;
  };

  const sync = () => {
    const s = store.get();
    syncScale(s.scale);
    syncWind(s.wind);
    volume.value = String(s.volume);
    intensity.value = String(s.intensity);
    intensityOut.value = `${Math.round(s.intensity * 100)}%`;
    seedOut.value = String(s.seed).padStart(6, "0");
    capWeather.textContent = WIND_PRESETS[s.wind].label;
  };
  sync();
  const unsub = store.subscribe(sync);

  for (const b of soundBtns) b.addEventListener("click", () => { void cb.toggleSound(); }, on);
  footSound.addEventListener("change", () => { void cb.toggleSound(); }, on);
  footMotion.addEventListener("change", () => cb.setReducedMotion(footMotion.checked), on);
  $("phrase").addEventListener("click", () => cb.phrase(), on);
  volume.addEventListener("input", () => store.dispatch({ type: "volume", value: Number(volume.value) }), on);
  intensity.addEventListener("input", () => store.dispatch({ type: "intensity", value: Number(intensity.value) }), on);
  $("reseed").addEventListener("click", () => store.dispatch({ type: "seed", seed: freshSeed() }), on);

  share.addEventListener("click", async () => {
    const url = `${location.origin}${location.pathname}${toHash(store.get())}`;
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { ok = false; }
    share.textContent = ok ? "Link copied" : "Copy the address bar";
    announce(ok ? "Link copied" : "Copying is unavailable; the link is in the address bar");
    later(() => { share.textContent = "Copy link"; }, 1800);
  }, on);

  function announce(text: string): void { announcer.textContent = text; }

  return {
    setSound(isOn, pending) {
      for (const b of soundBtns) {
        b.setAttribute("aria-pressed", String(isOn));
        b.dataset.pending = String(pending);
        const label = b.querySelector("[data-sound-state]");
        if (label) label.textContent = pending ? "…" : isOn ? "on" : "off";
      }
      footSound.checked = isOn;
      document.documentElement.classList.toggle("sound-on", isOn && !pending);
    },
    setTuning,
    lightKey(i) {
      const b = keyButtons[i];
      if (!b) return;
      b.classList.add("lit");
      later(() => b.classList.remove("lit"), 160);
    },
    readout(r) {
      const wind = `${r.windMs.toFixed(1)} m/s`;
      rVoices.textContent = String(r.voices).padStart(2, "0");
      rWind.textContent = wind;
      rRoot.textContent = r.root;
      capWind.textContent = wind;
    },
    setReducedMotion(onState) { footMotion.checked = onState; },
    nudgeSound() {
      for (const b of soundBtns) {
        if (b.dataset.nudge === "true") continue;
        b.dataset.nudge = "true";
        later(() => { b.dataset.nudge = "false"; }, 1400);
      }
    },
    announce,
    dispose() {
      ac.abort();
      unsub();
      for (const t of timers) clearTimeout(t);
      timers.clear();
    },
  };
}
