import { useId, useRef } from "react";
import { Check, ImagePlus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ErrorNote, useAction } from "../bits";
import { picturesFrom } from "../lib/avatar";
import { SCENES, lookOf, type Appearance, type SoulTone } from "../lib/look";
import { SoulLandscape } from "../pages/SoulLandscape";
import { Portrait } from "./Portrait";
import { SoulAvatar } from "./SoulAvatar";
import "./look.css";

function View({ scene }: { scene: SoulTone }) {
  const id = "land" + useId();
  return <svg viewBox="-215 -118 430 190" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
    <defs><linearGradient id={id} gradientUnits="userSpaceOnUse" x1="0" y1="-46" x2="0" y2="137">
      <stop stopColor="var(--vista)"/><stop offset=".48" stopColor="var(--vista)" stopOpacity=".56"/>
      <stop offset="1" stopColor="var(--vista)" stopOpacity="0"/>
    </linearGradient></defs>
    <SoulLandscape tone={scene} paint={() => "url(#" + id + ")"}/>
  </svg>;
}

/* Picture, scenery and colour of one companion. Every choice shows at once. A picture arrives
   in both sizes; null takes it down again. */
export function LookPicker({ id, name, value, busy, onChange, onPicture }: {
  id?: string; name: string; value: Partial<Appearance>; busy?: boolean; onChange: (change: Partial<Appearance>) => void;
  onPicture: (picture: { avatar: string; portrait: Blob } | null) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const act = useAction();
  const look = lookOf({ name, appearance: value });
  const usual = lookOf({ name, appearance: { scene: value.scene } }).tone;
  const pick = async (file?: File) => {
    const picture = file && await act.run(() => picturesFrom(file));
    if (picture) onPicture(picture);
  };
  return <div className="look" data-tone={look.tone}>
    <div className="look-face">
      {id && value.portrait ? <Portrait id={id} version={value.portrait} name={name}/>
        : <SoulAvatar name={name} look={look} size={76}/>}
      <div>
        <Button type="button" variant="outline" size="sm" disabled={busy || act.busy} onClick={() => input.current?.click()}>
          <ImagePlus/>{look.avatar || value.portrait ? "换一张肖像" : "上传肖像"}</Button>
        {(look.avatar || value.portrait) && <Button type="button" variant="ghost" size="sm" disabled={busy || act.busy} onClick={() => onPicture(null)}><X/>移除</Button>}
        <p>竖幅的图最合适。同时会裁出小头像，只存在 Anima 里。</p>
      </div>
      <input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif,image/avif" aria-label="肖像图片"
        onChange={e => { void pick(e.target.files?.[0]); e.target.value = ""; }}/>
    </div>
    <ErrorNote error={act.error}/>
    <h3>心境风景</h3>
    <div className="look-scenes" role="group" aria-label="心境风景">
      {SCENES.map(s => <button type="button" key={s.key} data-tone={value.tone ?? s.key} aria-pressed={look.scene === s.key} disabled={busy}
        onClick={() => onChange({ scene: s.key })}><View scene={s.key}/><span>{s.name}{look.scene === s.key && <Check/>}</span></button>)}
    </div>
    <h3>专属色系</h3>
    <div className="look-tones" role="group" aria-label="专属色系">
      <button type="button" className="look-auto" aria-pressed={!value.tone} disabled={busy} data-tone={usual} onClick={() => onChange({ tone: null })}>
        <i/>随风景</button>
      {SCENES.map(s => <button type="button" key={s.key} data-tone={s.key} aria-pressed={value.tone === s.key} disabled={busy}
        onClick={() => onChange({ tone: s.key })}><i/>{s.colour}</button>)}
    </div>
  </div>;
}
