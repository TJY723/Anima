import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

type Tip = { text: string; x: number; y: number; under: boolean };

/* One quiet label for everything that carries a title. The title itself rests while the label is out,
   so the browser does not show its own on top. */
export function Tips() {
  const [tip, set] = useState<Tip>();
  useEffect(() => {
    let on: HTMLElement | undefined, words = "", timer = 0, left = 0;
    const leave = () => {
      clearTimeout(timer);
      if (on && !on.hasAttribute("title")) on.setAttribute("title", words);
      if (on) left = Date.now();
      on = undefined; set(undefined);
    };
    const enter = (target: EventTarget | null, wait: number) => {
      const next = target instanceof Element ? target.closest<HTMLElement>("button, a, [role=button], [title]") : null;
      if (next === on) return;
      leave();
      const text = next?.title;
      // Saying again what already stands there in full helps nobody.
      if (!next || !text || next.innerText.trim() === text && next.scrollWidth <= next.clientWidth) return;
      on = next; words = text; next.removeAttribute("title");
      timer = window.setTimeout(() => {
        if (!next.isConnected) return leave();
        const r = next.getBoundingClientRect(), zoom = next.offsetWidth ? r.width / next.offsetWidth : 1;
        const under = r.top < 56;
        const x = Math.min(Math.max(r.left + r.width / 2, 24), innerWidth - 24);
        set({ text, x: x / zoom, y: (under ? r.bottom + 7 : r.top - 7) / zoom, under });
      }, Date.now() - left < 300 ? 0 : wait);
    };
    const over = (e: PointerEvent) => { if (e.pointerType === "mouse") enter(e.target, 420); };
    const focus = (e: FocusEvent) => { if (e.target instanceof Element && e.target.matches(":focus-visible")) enter(e.target, 420); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") leave(); };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerdown", leave);
    document.addEventListener("focusin", focus);
    document.addEventListener("focusout", leave);
    document.addEventListener("keydown", key);
    document.addEventListener("scroll", leave, true);
    return () => {
      leave();
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerdown", leave);
      document.removeEventListener("focusin", focus);
      document.removeEventListener("focusout", leave);
      document.removeEventListener("keydown", key);
      document.removeEventListener("scroll", leave, true);
    };
  }, []);
  return tip ? createPortal(<div aria-hidden="true" className="tip" data-under={tip.under || undefined}
    style={{ left: tip.x, top: tip.y }}>{tip.text}</div>, document.body) : null;
}
