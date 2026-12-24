import { useEffect, useId, useRef, useState } from "react";
import type { SoulTone } from "../lib/look";
import { SoulLandscape } from "./SoulLandscape";
import type { AuraState, gestureFor } from "../lib/aura";
import { BASE, LAYERS, SPARKS, blend, flameAt, lookFor, sparkAt, type Look } from "../lib/flame";

const paints = { back: "tail", left: "tail", right: "tail", lickLeft: "tail", lickRight: "tail", main: "flame", inner: "core" };
const star = "M0 -1.4Q0 0 1 0Q0 0 0 1.4Q0 0-1 0Q0 0 0-1.4";

/* Without a landscape it is the small flame that sits beside a conversation. */
export function SoulFlame({ aura, gesture, tone, still = false, kick }: {
  aura: AuraState; gesture: ReturnType<typeof gestureFor>; tone?: SoulTone; still?: boolean; kick?: string | number;
}) {
  const id = useId();
  const paint = (name: string) => "url(#" + id + name + ")";
  const { form } = aura;
  const svg = useRef<SVGSVGElement>(null);
  const target = lookFor(aura, gesture);
  const goal = useRef(target);
  goal.current = target;
  const [first] = useState(() => flameAt(target, 0));
  const state = useRef<{ look: Look; clock: number }>({ look: target, clock: 0 });
  const key = JSON.stringify(target);

  /* It flares up when it is touched or when something new was said, then settles by itself. */
  const lively = aura.moving && !still;
  const flare = () => {
    if (!lively || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { look } = state.current, goalHeight = goal.current.height;
    state.current.look = { ...look, height: Math.min(look.height * 1.22, Math.max(goalHeight, tone ? 184 : goalHeight * 1.25)), flicker: 1.1, licks: Math.max(look.licks, .8), sparks: SPARKS, glow: 1.15 };
    svg.current?.querySelector("[data-ring]")?.animate(
      [{ transform: "scale(.35)", opacity: .75 }, { transform: "scale(1.35)", opacity: 0 }], { duration: 700, easing: "ease-out" });
  };
  const heard = useRef(kick);
  useEffect(() => { if (heard.current !== kick) { heard.current = kick; flare(); } });

  useEffect(() => {
    const root = svg.current!;
    const layers = LAYERS.map(name => root.querySelector<SVGPathElement>(`[data-layer=${name}]`)!);
    const sparks = Array.from(root.querySelectorAll<SVGPathElement>("[data-spark]"));
    const glow = root.querySelector<SVGGElement>("[data-glow]")!;
    const draw = () => {
      const { look, clock } = state.current;
      const paths = flameAt(look, clock);
      layers.forEach((el, i) => el.setAttribute("d", paths[LAYERS[i]]));
      sparks.forEach((el, i) => {
        const s = sparkAt(look, clock, i);
        el.setAttribute("transform", `translate(${s.x.toFixed(1)} ${s.y.toFixed(1)}) scale(${s.size.toFixed(2)})`);
        el.setAttribute("opacity", s.opacity.toFixed(2));
      });
      const beat = 1 + .05 * look.flicker * Math.sin(clock * look.speed * 2.1);
      glow.setAttribute("transform", `scale(${((.62 + .5 * look.glow) * beat).toFixed(3)})`);
      glow.setAttribute("opacity", (.3 + .62 * look.glow).toFixed(2));
    };
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    if (!aura.moving || still || calm.matches) {
      // A still flame keeps the right size and shape for the current feeling.
      state.current.look = goal.current;
      draw();
      return;
    }
    let frame = 0, last = 0, seen = true;
    const step = (now: number) => {
      frame = seen ? requestAnimationFrame(step) : 0;
      if (now - last < 30) return;
      const dt = last ? Math.min(.1, (now - last) / 1000) : 0;
      last = now;
      state.current.clock += dt;
      state.current.look = blend(state.current.look, goal.current, 1 - Math.exp(-dt * 2.2));
      draw();
    };
    frame = requestAnimationFrame(step);
    const watch = new IntersectionObserver(([entry]) => {
      seen = entry.isIntersecting;
      if (seen && !frame) { last = 0; frame = requestAnimationFrame(step); }
    });
    watch.observe(root);
    return () => { cancelAnimationFrame(frame); watch.disconnect(); };
  }, [aura.moving, still, still || !aura.moving ? key : ""]);

  return <div className={tone ? "soul-aura" : "flame-mark"} aria-hidden="true" data-scene={tone}>
    <svg ref={svg} viewBox={tone ? "-560 -140 800 280" : "-78 -96 156 172"} fill="none">
      <defs>
        <linearGradient id={id + "land"} gradientUnits="userSpaceOnUse" x1="0" y1="-46" x2="0" y2="137">
          <stop stopColor="var(--vista)"/>
          <stop offset=".48" stopColor="var(--vista)" stopOpacity=".56"/>
          <stop offset="1" stopColor="var(--vista)" stopOpacity="0"/>
        </linearGradient>
        <linearGradient id={id + "orbit"} x1="0" y1="0" x2=".6" y2="1">
          <stop stopColor="var(--primary)" stopOpacity=".4"/>
          <stop offset=".4" stopColor="var(--card)" stopOpacity=".75"/>
          <stop offset="1" stopColor="var(--primary)" stopOpacity=".12"/>
        </linearGradient>
        <linearGradient id={id + "flame"} x1=".5" y1="1" x2=".5" y2="0">
          <stop stopColor="var(--deep)"/><stop offset=".36" stopColor="var(--soul-light)"/>
          <stop offset=".72" stopColor="var(--ice)"/><stop offset="1" stopColor="#fff"/>
        </linearGradient>
        <linearGradient id={id + "tail"} x1=".5" y1="1" x2=".5" y2="0">
          <stop stopColor="var(--deep)" stopOpacity=".95"/><stop offset=".5" stopColor="var(--violet)" stopOpacity=".8"/>
          <stop offset="1" stopColor="var(--ice)" stopOpacity=".55"/>
        </linearGradient>
        <linearGradient id={id + "core"} x1=".5" y1="1" x2=".5" y2="0">
          <stop stopColor="var(--violet)" stopOpacity=".2"/><stop offset=".4" stopColor="#fff" stopOpacity=".85"/>
          <stop offset="1" stopColor="var(--ice)" stopOpacity=".2"/>
        </linearGradient>
        <radialGradient id={id + "light"}>
          <stop stopColor="#fff"/><stop offset=".32" stopColor="#e6fbff" stopOpacity=".8"/>
          <stop offset="1" stopColor="var(--ice)" stopOpacity="0"/>
        </radialGradient>
        <radialGradient id={id + "heat"}>
          <stop stopColor="var(--soul-light)" stopOpacity=".62"/>
          <stop offset=".5" stopColor="var(--soul-light)" stopOpacity=".2"/>
          <stop offset="1" stopColor="var(--soul-light)" stopOpacity="0"/>
        </radialGradient>
      </defs>
      {form !== "off" && tone && <>
        <SoulLandscape tone={tone} paint={paint}/>
        <g stroke={paint("orbit")}>
          <circle r="92" strokeDasharray="259 35 118 42"/>
          <circle r="102" strokeDasharray="1.5 7" strokeWidth="1.6"/>
          <path d="M-70-76A103 103 0 0 1 69-77"/>
        </g>
        <path d="M0-134Q1-122 9-121Q1-120 0-108Q-1-120-9-121Q-1-122 0-134" fill="var(--primary)" opacity=".7"/>
      </>}
      <g data-glow="">
        <circle r={tone ? 142 : 78} cy="4" fill={paint("heat")}/>
        <ellipse cy={tone ? 85 : 62} rx="150" ry="20" fill={paint("light")}/>
      </g>
      {form !== "off" && tone && <g stroke="var(--soul-light)">
        <ellipse cx="0" cy="84" rx="80" ry="7" opacity=".58"/>
        <ellipse cx="0" cy="84" rx="124" ry="13" className="soul-ripple" opacity=".36"/>
      </g>}
      {tone && <use href={"#" + id + "fire"} transform={`translate(0 ${BASE * 1.24 + 10}) scale(1 -.24)`} opacity=".26"/>}
      <g id={id + "fire"} className="soul-fire">
        {LAYERS.map(name => <path key={name} data-layer={name} d={first[name]} fill={paint(paints[name])}/>)}
      </g>
      <circle className="soul-halo" r="46" fill={paint("light")} cy="12"/>
      <g className="soul-jewel">
        <path d="M0-25 21 9 0 44-21 9Z" fill="none" stroke="white" opacity=".85"/>
        <path d="M0-17 14 9 0 37-14 9Z" fill={paint("flame")} stroke="#fff"/>
        <path d="M0 14 14 9 0 37-14 9Z" fill="var(--deep)"/>
        <path d="M0-17 14 9 0 14Z" fill="var(--primary)" opacity=".67"/>
        <path d="M0-17 0 14-14 9Z" fill="white" opacity=".64"/>
        <path d="M-14 9 0 14 0 37Z" fill="var(--violet)"/>
      </g>
      {Array.from({ length: SPARKS }, (_, i) =>
        <path key={i} data-spark="" d={star} opacity="0" fill={i % 3 ? "var(--soul-light)" : "var(--deep)"}/>)}
      <circle data-ring="" r="96" stroke="var(--soul-light)" strokeWidth="2.5" opacity="0"/>
      {tone && lively && <ellipse data-touch="" cy="-6" rx="64" ry="92" fill="transparent" onClick={flare}/>}
    </svg>
  </div>;
}
