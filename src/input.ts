/**
 * Pointer and keyboard bindings for the harp canvas. Translates DOM events into
 * plain intents; knows nothing about physics, audio or drawing.
 */
export interface InputHandlers {
  /** The pointer travelled from a to b (canvas px) in dtMs. */
  segment(ax: number, ay: number, bx: number, by: number, dtMs: number): void;
  /** Latest pointer position, for the hand trail. */
  point(x: number, y: number): void;
  pluck(index: number): void;
  focus(index: number): void;
}

export function bindInput(canvas: HTMLCanvasElement, strings: number, h: InputHandlers): () => void {
  const ac = new AbortController();
  const on = { signal: ac.signal };
  const last = new Map<number, { x: number; y: number; t: number }>();
  let focus = -1;

  const local = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  canvas.addEventListener("pointermove", (e) => {
    const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [];
    for (const s of coalesced.length ? coalesced : [e]) {
      const p = local(s);
      const prev = last.get(e.pointerId);
      if (prev) h.segment(prev.x, prev.y, p.x, p.y, s.timeStamp - prev.t);
      h.point(p.x, p.y);
      last.set(e.pointerId, { x: p.x, y: p.y, t: s.timeStamp });
    }
  }, on);
  canvas.addEventListener("pointerdown", (e) => {
    const p = local(e);
    last.set(e.pointerId, { x: p.x, y: p.y, t: e.timeStamp });
    if (e.pointerType !== "mouse") canvas.setPointerCapture(e.pointerId);
  }, on);
  canvas.addEventListener("pointerup", (e) => { if (e.pointerType !== "mouse") last.delete(e.pointerId); }, on);
  const forget = (e: PointerEvent) => last.delete(e.pointerId);
  canvas.addEventListener("pointercancel", forget, on);
  canvas.addEventListener("pointerleave", forget, on);

  const setFocus = (i: number) => { focus = i; h.focus(i); };
  canvas.addEventListener("keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-9]$/.test(e.key)) {
      const n = e.key === "0" ? 9 : Number(e.key) - 1;
      if (n < strings) { e.preventDefault(); setFocus(n); h.pluck(n); }
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
      e.preventDefault();
      const d = e.key === "ArrowRight" ? 1 : -1;
      setFocus(focus < 0 ? 0 : (focus + d + strings) % strings);
    } else if ((e.key === " " || e.key === "Enter") && focus >= 0) {
      e.preventDefault();
      h.pluck(focus);
    }
  }, on);
  canvas.addEventListener("blur", () => setFocus(-1), on);

  return () => { ac.abort(); last.clear(); };
}
