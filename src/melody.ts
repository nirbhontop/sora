/** Pure musical logic. No DOM, no audio. */
import { SALT, stream } from "./rng";

export type ScaleId = "pentatonic" | "hirajoshi" | "lydian";

export interface Scale {
  id: ScaleId;
  label: string;
  steps: readonly number[];
  /** MIDI note of the lowest string. */
  root: number;
}

export const SCALES: Record<ScaleId, Scale> = {
  pentatonic: { id: "pentatonic", label: "Pentatonic", steps: [0, 2, 4, 7, 9], root: 50 }, // D3
  hirajoshi: { id: "hirajoshi", label: "Hirajoshi", steps: [0, 2, 3, 7, 8], root: 52 }, // E3
  lydian: { id: "lydian", label: "Lydian", steps: [0, 2, 4, 6, 7, 9, 11], root: 53 }, // F3
};

export const SCALE_IDS = Object.keys(SCALES) as ScaleId[];
export const A4 = 440;
const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];

export function midiFor(scale: Scale, index: number): number {
  const n = scale.steps.length;
  return scale.root + 12 * Math.floor(index / n) + scale.steps[index % n];
}

export const midiToHz = (m: number): number => A4 * Math.pow(2, (m - 69) / 12);

export function noteName(m: number): string {
  return `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

export interface Tuning {
  midi: number[];
  hz: number[];
  names: string[];
  detuneCents: number[];
}

/** Tune every string; detune is a few cents, deterministic per seed. */
export function tune(scaleId: ScaleId, strings: number, seed: number): Tuning {
  const scale = SCALES[scaleId];
  const rnd = stream(seed, SALT.melody);
  const t: Tuning = { midi: [], hz: [], names: [], detuneCents: [] };
  for (let i = 0; i < strings; i++) {
    const m = midiFor(scale, i);
    const cents = (rnd() * 2 - 1) * 3.5;
    t.midi.push(m);
    t.detuneCents.push(cents);
    t.hz.push(midiToHz(m) * Math.pow(2, cents / 1200));
    t.names.push(noteName(m));
  }
  return t;
}

/**
 * Voicing rule for wind-sounded strings: an octave above if the harp has it,
 * otherwise a fifth (or nearest consonant interval) above. Returns -1 if none.
 */
export function sympatheticString(t: Tuning, index: number): number {
  const base = t.midi[index];
  for (const interval of [12, 7, 19, 5]) {
    const j = t.midi.indexOf(base + interval);
    if (j >= 0) return j;
  }
  return -1;
}

export interface PhraseNote { index: number; at: number; }

/**
 * A short deterministic phrase for listeners who would rather hear first:
 * nine notes drifting upward, grouped in threes. Pure function of the seed.
 */
export function phrase(seed: number, strings: number): PhraseNote[] {
  const out: PhraseNote[] = [];
  let i = Math.abs(Math.floor(seed)) % 5;
  let at = 0;
  for (let n = 0; n < 9; n++) {
    out.push({ index: Math.max(0, Math.min(strings - 1, i)), at });
    const step = ((seed >> n) & 3) - 1; // -1..2
    i += step === 0 ? 2 : step;
    at += n % 3 === 2 ? 520 : 260;
  }
  return out;
}
