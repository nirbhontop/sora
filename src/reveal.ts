/** Scroll-driven entrance for editorial text. One observer, no scroll listeners. */
export function mountReveal(root: ParentNode = document): () => void {
  const els = [...root.querySelectorAll<HTMLElement>("[data-reveal]")];
  // stagger siblings that enter together
  const groups = new Map<Element | null, number>();
  for (const el of els) {
    const n = groups.get(el.parentElement) ?? 0;
    el.style.setProperty("--d", `${Math.min(n, 6) * 0.08}s`);
    groups.set(el.parentElement, n + 1);
  }
  if (!("IntersectionObserver" in window)) {
    els.forEach((el) => el.classList.add("in"));
    return () => {};
  }
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (e.isIntersecting) {
        e.target.classList.add("in");
        io.unobserve(e.target);
      }
    }
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.12 });
  els.forEach((el) => io.observe(el));
  return () => io.disconnect();
}
