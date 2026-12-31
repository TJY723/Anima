import { useEffect, useState } from "react";
import { common, letters, pace } from "../../lib/live";
import type { Turn } from "../../lib/talk";

/* An answer on its way. It lives outside the page, so that leaving the page and coming back loses nothing. */
export type Telling = { text: string; done: boolean; dropped: boolean; halt: AbortController; old?: Turn; seen: Set<() => void>; tell: Set<() => void> };
const tellings = new Map<string, Telling>();

export function begin(key: string, old?: Turn): Telling {
  const telling: Telling = { text: "", done: false, dropped: false, halt: new AbortController(), old, seen: new Set(), tell: new Set() };
  tellings.set(key, telling);
  return telling;
}
addEventListener("anima-lock", () => {
  tellings.forEach(run => {
    run.dropped = true;
    run.halt.abort();
    run.seen.forEach(settle => settle());
  });
  tellings.clear();
});
export const tellingOf = (key: string) => tellings.get(key);
export const end = (key: string, telling: Telling) => { if (tellings.get(key) === telling) tellings.delete(key); };

export function add(telling: Telling, piece: string) { telling.text += piece; telling.tell.forEach(t => t()); }

/* Resolves once the last word is on the page, or at once when nobody is looking. */
export function finish(telling: Telling, text: string) {
  telling.text = text; telling.done = true;
  const watched = telling.tell.size > 0 && !document.hidden && !matchMedia("(prefers-reduced-motion: reduce)").matches;
  return new Promise<void>(settled => {
    telling.seen.add(settled);
    window.setTimeout(settled, watched ? 3500 : 0);
    telling.tell.forEach(t => t());
  });
}

const TAIL = 14;

export function TellingWords({ of: telling }: { of: Telling }) {
  const [shown, show] = useState<string[]>(() => letters(telling.text));
  useEffect(() => {
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0, last = 0, before = 0, all = letters(telling.text), now = all, count = all.length;
    const step = (at: number) => {
      frame = 0;
      const seconds = before ? (at - before) / 1000 : .016;
      before = at;
      count = calm ? all.length : pace(count, all.length, seconds, telling.done);
      const next = all.slice(0, Math.floor(count));
      if (next.length !== now.length || next.at(-1) !== now.at(-1)) show(now = next);
      if (count < all.length) frame = requestAnimationFrame(step);
      else { before = 0; if (telling.done && !last) last = window.setTimeout(() => telling.seen.forEach(tell => tell()), calm ? 0 : 340); }  // The last letters come in softly too.
    };
    const tell = () => {
      const next = letters(telling.text);
      count = Math.min(count, common(now, next)); all = next;
      if (!frame) frame = requestAnimationFrame(step);
    };
    telling.tell.add(tell); tell();
    return () => { telling.tell.delete(tell); cancelAnimationFrame(frame); clearTimeout(last); };
  }, [telling]);
  if (!shown.length) return null;
  const from = Math.max(0, shown.length - TAIL);
  // Only the last few letters are on their own, so that each can come in softly.
  const paragraphs: { text: string; tail: [number, string][] }[] = [{ text: "", tail: [] }];
  const still = shown.slice(0, from).join("").split(/\n{2,}/);
  still.forEach((text, i) => { if (i) paragraphs.push({ text: "", tail: [] }); paragraphs.at(-1)!.text = text; });
  shown.slice(from).forEach((letter, i) => {
    const last = paragraphs.at(-1)!, end = last.tail.at(-1);
    if (letter === "\n" && (end ? end[1] === "\n" : last.text.endsWith("\n"))) paragraphs.push({ text: "", tail: [] });
    else if (letter !== "\n" || last.text || last.tail.length) last.tail.push([from + i, letter]);
  });
  return <div className="told" data-live>{paragraphs.filter(p => p.text || p.tail.length).map((p, i) =>
    <p key={i}>{p.text}{p.tail.map(([key, letter]) => letter === "\n" ? "\n" : <span key={key} className="fresh">{letter}</span>)}</p>)}</div>;
}
