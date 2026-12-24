import { useLayoutEffect, type RefObject } from "react";
import { flushSync } from "react-dom";

/* Small answers to what someone does. None of them delays anything: the page has already changed
   when the movement starts, and with reduced motion only the change itself remains. */
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.22, 1, .36, 1)";

/* The mark of the open item slides over from the one that was open before, even across a page change.
   It is the item's own ::before or ::after, so nothing extra has to be laid out. */
const places = new Map<string, { x: number; y: number; w: number; h: number }>();
export function useGlide(name: string, box: RefObject<HTMLElement | null>, open: unknown, part: "::before" | "::after") {
  useLayoutEffect(() => {
    const root = box.current;
    const item = root?.querySelector<HTMLElement>("[aria-current], [aria-pressed=true]");
    if (!root || !item || !root.offsetParent) { places.delete(name); return; }
    const a = root.getBoundingClientRect(), b = item.getBoundingClientRect();
    const zoom = b.width / (item.offsetWidth || 1);
    const here = { x: (b.x - a.x) / zoom + root.scrollLeft, y: (b.y - a.y) / zoom, w: b.width / zoom, h: b.height / zoom };
    const from = places.get(name);
    places.set(name, here);
    if (!from || calm() || from.x === here.x && from.y === here.y) return;
    item.animate([{
      transformOrigin: "0 0",
      transform: `translate(${from.x - here.x}px, ${from.y - here.y}px) scale(${from.w / here.w}, ${from.h / here.h})`,
    }, { transformOrigin: "0 0", transform: "none" }], { duration: 260, easing: EASE, pseudoElement: part });
  }, [name, box, open, part]);
}

let last = { x: innerWidth / 2, y: 0 };
addEventListener("pointerdown", e => { last = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });

/* Day and night spread out from the place that was pressed. */
export function sweep(change: () => void) {
  if (!document.startViewTransition || calm()) { change(); return; }
  const { x, y } = last;
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
  const turn = document.startViewTransition(() => flushSync(change));
  void turn.ready.then(() => document.documentElement.animate(
    { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${far}px at ${x}px ${y}px)`] },
    { duration: 420, easing: "ease-out", pseudoElement: "::view-transition-new(root)" },
  )).catch(() => { /* The window was hidden; the new look is already there. */ });
}
