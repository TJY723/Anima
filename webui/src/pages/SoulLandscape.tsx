import type { SoulTone } from "../components/SoulAvatar";

// All scenes share the flame's origin. A fixed horizon keeps the crystal and its
// reflection aligned as the surrounding card grows with the amount of text.
const shores = {
  tide: [
    "M-540 82 Q-361 28-219 36 T36 41 Q109 26 149-6 T300-26",
    "M-540 100 C-282 150-293-27-158 34 S90 97 167 18 Q235-27 300 7",
    "M-540 144 C-421 152-278 31-105 68 S82 93 160 57 T300 54",
  ],
  mist: [
    "M-540 82 L-314 17 -248 38 -159-27 -146-22 -127-36 -69-2 -27 9 64-46 80-40 114-76 137-59 156-62 206-27 300-18",
    "M-540 90 L-254 40 -186 54 -133 18 -111 20 -85 45 -7 51 39 45 91 9 108 7 146-15 204 23 300 21",
    "M-540 112 Q-320 82-211 54 T-76 64 Q36 103 117 38 T300 29",
  ],
  fern: [
    "M-540 90 Q-388 123-260 47 T-73 21 T91-13 T300-42",
    "M-540 70 Q-353 14-190 47 T19 64 Q178 18 300-8",
    "M-540 114 Q-350 80-225 58 T-26 76 Q125 111 300-89",
  ],
  rose: [
    "M-540 110 C-291 127-284-48-133 15 S32 32 101 2 S224-17 300 9",
    "M-540 62 C-386 127-264 1-144 42 S48 74 182 29 L300-21",
    "M-540 105 Q-358 122-192 68 T-20 75 Q52 107 137 44 T300 37",
  ],
  clay: [
    "M-540 94 Q-363-6-230 34 T-95 27 Q-7-4 67 16 T300-27",
    "M-540 113 Q-304 22-185 54 T54 58 L300-4",
    "M-540 137 Q-331 18-181 77 T87 69 T300 21",
  ],
  dune: [
    "M-540 34 L-289 59 -153-28 -121-22 -86 9 -37 18 23-14 39-6 97-72 157-34 196-41 300 9",
    "M-540 104 L-235 17 -220 21 -194 7 -151 30 -139 29 -99 47 -42 54 75 4 89 8 137-17 300 21",
    "M-540 113 Q-379 39-193 85 T50 72 T300 8",
  ],
};

function Sprig({ petals }: { petals: boolean }) {
  return <g transform="translate(174,-123)" fill="currentColor">
    <path d="M18-2 Q-42 2-63 55 T-96 107 Q-79 103-58 55 T18-2"/>
    {[-18,-41,-56,-69,-81].map((x,i) =>
      <g key={x} transform={`translate(${x},${[7,22,44,67,89][i]}) rotate(${i % 2 ? 35 : 153}) scale(${1-i*.1})`}>
        {petals ? [0,72,144,216,288].map(turn =>
          <path key={turn} transform={`rotate(${turn})`} d="M0 0Q-16-11-4-19L0-16 5-19Q13-9 0 0" opacity=".86"/>) :
          <path d="M0 0Q10-28 39-26Q31-4 0 0"/>}
      </g>)}
  </g>;
}

export function SoulLandscape({ tone, paint }: { tone: SoulTone; paint: (name:string) => string }) {
  const sea = tone === "tide";
  const hills = tone === "mist" || tone === "dune";
  return <g className="soul-landscape">
    {tone === "mist" && <path fill="currentColor" opacity=".46" d="M-85-114a26 26 0 1 0 25 41a24 24 0 0 1-25-41"/>}
    {tone === "clay" && <g fill="#f4a357"><circle cx="-102" cy="-39" r="39" opacity=".5"/>
      <circle cx="-102" cy="-39" r="48" fill="none" stroke="currentColor" opacity=".3"/></g>}
    {(tone === "fern" || tone === "rose") && <Sprig petals={tone === "rose"}/>}
    {shores[tone].map((d,i) => <g key={i} className={sea && i === 1 ? "soul-tide" : undefined}>
      <path d={d + "V390H-540Z"} fill={paint("land")} opacity={[.29,.39,.56][i]}/>
      <path d={d} stroke={i === 1 ? "white" : "currentColor"} strokeWidth={i === 1 ? 1.5 : .8} opacity={i === 1 ? .82 : .28}/>
      {sea && Array.from({length: 6}, (_,j) =>
        <path d={d} key={j} transform={`translate(0 ${4+j*4})`} fill="none"
          opacity={.42 - .058*j} stroke={j % 2 ? "white" : "currentColor"} strokeWidth=".8"/>)}
    </g>)}
    {hills && <g stroke="white" opacity=".7" strokeLinecap="round">
      <path d="M-232 14h80m8 0h22M49-6h59m14 0h70M-143 45h122m27 0h137M-70 55H76" strokeWidth="2"/>
      <path d="M-195 26H-85M87 8H211M-86 31H54M-185 38H38"/>
    </g>}
    {sea && <g fill="currentColor" opacity=".65">
      <path d="M-165-50q11-4 18 4q2-9 17-12q-14 6-16 16q-9-9-19-8"/>
      <path d="M-126-34q8-2 12 3q2-7 12-8q-10 3-12 11q-5-6-12-6"/>
    </g>}
    <g stroke="white" strokeLinecap="round" opacity=".74">
      <path d="M-120 84h23m-6 10h77m15 3h81m-117 4h49m16 0h19m-66 5h55m-44 7h31m-33 6h15"/>
    </g>
  </g>;
}
