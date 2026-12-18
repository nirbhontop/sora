/** A requestAnimationFrame loop that can be gated and never hands out a bad dt. */
import { safeDt } from "./rng";

export interface Loop {
  start(): void;
  stop(): void;
  readonly running: boolean;
}

export function createLoop(tick: (dt: number, now: number) => void): Loop {
  let raf = 0;
  let prev = 0;
  const frame = (now: number) => {
    // first frame after a (re)start gets a nominal step, never the gap
    const dt = prev ? safeDt((now - prev) / 1000) : 1 / 60;
    prev = now;
    tick(dt, now);
    raf = requestAnimationFrame(frame);
  };
  return {
    start() {
      if (raf) return;
      prev = 0;
      raf = requestAnimationFrame(frame);
    },
    stop() {
      cancelAnimationFrame(raf);
      raf = 0;
    },
    get running() { return raf !== 0; },
  };
}
