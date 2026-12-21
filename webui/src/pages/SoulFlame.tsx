import { useId } from "react";
import type { SoulTone } from "../components/SoulAvatar";
import { SoulLandscape } from "./SoulLandscape";
import type { AuraState } from "../lib/aura";

// The same faceted centre as the Anima mark, with a different silhouette
// for each family. The still illustration must carry the meaning on its own.
const contours = {
  fold: "M-7 63C-90 49-63-23-17-42Q14-55 11-86C49-35-55-23-7 63Z",
  shelter: "M-7 63C-56 71-85 10-46-28Q-52 4-27 3C-61-37-2-45-20-80C35-50-70 7-7 63Z",
  open: "M-7 63C-70 58-84 0-86-29Q-72-6-47-8C-69-41-17-50-5-89C17-27-69 4-7 63Z",
  low: "M-7 63C-71 69-102-7-60-55Q-65-23-47-31C-33-41-44-63-56-71C16-51-66 6-7 63Z",
  clear: "M-7 63C-58 39-39 6-21-21Q-44-3-49 15C-53-33 1-51 3-96C30-27-40 12-7 63Z",
  rest: "M-7 63C-65 43-53 0-23-29Q-6-45-7-72C32-29-51 8-7 63Z",
};
const counter = {
  fold: "M-7 63C25 61 67 24 38-7Q21-25 35-49C32-25 69-18 60 16Q51 59-7 63Z",
  shelter: "M-7 63C39 42 35 7 12-12Q-4-26 11-48C15-21 66-27 58 22Q52 60-7 63Z",
  open: "M-7 63C31 41 13 13 38-17Q55-38 51-68C73-38 35 5 85-21Q67 61-7 63Z",
  low: "M-7 63C29 52 35 13 25-5Q16-24 35-38C31-17 79-6 59 33Q44 59-7 63Z",
  clear: "M-7 63C15 52 39 17 22-9Q13-24 26-43C27-16 57 2 37 34Q27 54-7 63Z",
  rest: "M-7 63C41 43 32 17 23-2Q13-20 23-42C27-18 65 1 42 40Q23 62-7 63Z",
};

const sparks = [[-123, 8, 3], [-85,-68,5], [-47,-81,2], [42,-95,3], [92,-34,6], [123,31,2],
  [-163, -40, 2], [152,-79,3], [-194,21,5], [173,7,4], [-73,54,2], [76,41,3]];

export function SoulFlame({ aura, tone }: { aura: AuraState; tone: SoulTone }) {
  const id = useId();
  const paint = (name: string) => "url(#" + id + name + ")";
  const { form, level } = aura;
  const shape = form === "fixed" || form === "off" || form === "unsure" ? "rest" : form;
  return <div className="soul-aura" aria-hidden="true" data-scene={tone}>
    <svg viewBox="-560 -140 800 280" fill="none">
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
        <linearGradient id={id + "flame"} x1="0" y1="1" x2=".95" y2="0">
          <stop stopColor="var(--deep)"/><stop offset=".44" stopColor="var(--soul-light)"/>
          <stop offset=".73" stopColor="var(--ice)"/><stop offset="1" stopColor="#fff"/>
        </linearGradient>
        <linearGradient id={id + "tail"} x1="0" y1="1" x2=".9" y2="0">
          <stop stopColor="var(--deep)"/><stop offset=".4" stopColor="var(--violet)"/>
          <stop offset="1" stopColor="var(--ice)"/>
        </linearGradient>
        <radialGradient id={id + "light"}>
          <stop stopColor="#fff"/><stop offset=".32" stopColor="#e6fbff" stopOpacity=".8"/>
          <stop offset="1" stopColor="var(--ice)" stopOpacity="0"/>
        </radialGradient>
      </defs>
      {form !== "off" && <>
        <SoulLandscape tone={tone} paint={paint}/>
        <g stroke={paint("orbit")}>
          <circle r="92" strokeDasharray="259 35 118 42"/>
          <circle r="102" strokeDasharray="1.5 7" strokeWidth="1.6"/>
          <path d="M-70-76A103 103 0 0 1 69-77"/>
        </g>
        <path d="M0-116Q1-104 9-103Q1-102 0-90Q-1-102-9-103Q-1-104 0-116" fill="var(--primary)" opacity=".7"/>
        <ellipse cx="0" cy="85" rx="144" ry="20" fill={paint("light")} opacity=".8"/>
        <g stroke="var(--soul-light)">
          <ellipse cx="0" cy="84" rx="80" ry="7" opacity=".58"/>
          <ellipse cx="0" cy="84" rx="124" ry="13" className="soul-ripple" opacity=".36"/>
        </g>
      </>}
      <g className="soul-billow">
        <g className="soul-height">
          <path d={contours[shape]} fill={paint("flame")} stroke="white" strokeWidth="1" strokeOpacity=".64"/>
          <path d={counter[shape]} fill={paint("tail")}/>
          <path d="M-7 63Q-54 17-10-17C-33 23 11 50 36 22Q30 57-7 63" fill={paint("tail")}/>
          <path d="M-7 63Q-60 27-10-17Q-47 10-7 63" fill="white" opacity=".72"/>
          <path d="M-13 46C15 24 3 5 9-19Q34 15-13 46" fill={paint("flame")}/>
        </g>
        <circle className="soul-halo" r="55" fill={paint("light")} cy="12"/>
        <g className="soul-jewel">
          <path d="M0-25 21 9 0 44-21 9Z" fill="none" stroke="white" opacity=".85"/>
          <path d="M0-17 14 9 0 37-14 9Z" fill={paint("flame")} stroke="#fff"/>
          <path d="M0 14 14 9 0 37-14 9Z" fill="var(--deep)"/>
          <path d="M0-17 14 9 0 14Z" fill="var(--primary)" opacity=".67"/>
          <path d="M0-17 0 14-14 9Z" fill="white" opacity=".64"/>
          <path d="M-14 9 0 14 0 37Z" fill="var(--violet)"/>
        </g>
      </g>
      {aura.moving && <g className="soul-sparks" strokeWidth="0">
        {sparks.slice(0, 6 + Math.round(level * 6)).map(([x,y,r], i) =>
          <path key={i} transform={`translate(${x} ${y}) scale(${r})`} fill={i%2 ? "var(--deep)" : "#fff"}
            d="M0 -1.4Q0 0 1 0Q0 0 0 1.4Q0 0-1 0Q0 0 0-1.4"/>)}
      </g>}
    </svg>
  </div>;
}
