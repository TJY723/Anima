import { useLayoutEffect, useRef, useState } from "react";
import { Download, ImagePlus, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { imagesIn, type Shot } from "../../lib/pictures";
import type { Held } from "../../lib/talk";
import { fetchPicture, inAlbum, watchPicture } from "./album";

function usePicture(soul: string, id: string) {
  const [url, show] = useState(() => inAlbum(id)?.url);
  const [gone, lose] = useState(false);
  useLayoutEffect(() => {
    let turn = 0, timer = 0;
    const clear = () => { ++turn; window.clearTimeout(timer); show(undefined); };
    const load = () => {
      const mine = ++turn;
      lose(false); show(inAlbum(id)?.url);
      fetchPicture(soul, id).then(p => { if (mine === turn) show(p.url); }).catch(() => { if (mine === turn) lose(true); });
    };
    const stop = id.startsWith("pic_") && watchPicture(() => {
      // Let the chat remove withdrawn turns before rechecking the remaining pictures.
      clear();
      timer = window.setTimeout(load, 0);
    });
    addEventListener("anima-lock", clear);
    load();
    return () => { ++turn; window.clearTimeout(timer); if (stop) stop(); removeEventListener("anima-lock", clear); };
  }, [soul, id]);
  return { url, gone };
}

function Picture({ soul, shot, open }: { soul: string; shot: Shot; open: () => void }) {
  const { url, gone } = usePicture(soul, shot.id);
  if (gone) return <span className="shot-gone">图片打不开了</span>;
  return <button type="button" className="shot" aria-label={"看大图" + (shot.alt ? "，" + shot.alt : "")} onClick={open}>{url && <img src={url} alt="" draggable={false}/>}</button>;
}

/* One to three pictures beside each other. A click shows one of them large. */
export function Shots({ soul, shots, by, remove }: { soul: string; shots: Shot[]; by: "me" | "ta"; remove?: (shot: Shot) => Promise<unknown> }) {
  const [open, show] = useState<Shot>();
  return <div className="shots" data-by={by} data-many={shots.length > 1 || undefined}>
    {shots.map(s => <Picture key={s.id} soul={soul} shot={s} open={() => show(s)}/>)}
    {open && <Large soul={soul} shot={open} by={by} close={() => show(undefined)} remove={remove && (() => remove(open).then(() => show(undefined)))}/>}
  </div>;
}

function Large({ soul, shot, by, close, remove }: { soul: string; shot: Shot; by: "me" | "ta"; close: () => void; remove?: () => Promise<unknown> }) {
  const { url, gone } = usePicture(soul, shot.id);
  const [asked, ask] = useState(false);
  const type = inAlbum(shot.id)?.blob?.type ?? /^data:([^;]+)/.exec(url ?? "")?.[1] ?? "image/png";
  return <Dialog open onOpenChange={o => { if (!o) close(); }}>
    <DialogContent className="picture-large" onOpenAutoFocus={e => e.preventDefault()}>
      <DialogTitle className="sr-only">{by === "me" ? "你发的图" : "TA 画的图"}</DialogTitle>
      {url && <img src={url} alt=""/>}
      <div className="picture-foot">
        <DialogDescription>{gone ? "图片已经打不开了。" : !url ? "正在查看图片…" : shot.alt ? (by === "me" ? "TA 看到的：" : "TA 想画的：") + shot.alt : "还没有看过这张图。"}</DialogDescription>
        <nav>
          {url && <Button asChild size="sm" variant="ghost"><a href={url} download={"anima-" + shot.id.slice(-6) + "." + type.split("/")[1].replace("jpeg", "jpg")}><Download/>存一份</a></Button>}
          {remove && url && <Button size="sm" variant="ghost" onClick={() => { if (asked) void remove(); else ask(true); }}><Trash2/>{asked ? "确定删掉" : "删掉"}</Button>}
        </nav>
      </div>
    </DialogContent>
  </Dialog>;
}

/* What is about to be sent. */
export function Tray({ held, drop }: { held: Held[]; drop: (key: string) => void }) {
  return <ul className="tray" aria-label="要发的图片">{held.map((h, i) => <li key={h.key}>
    <img src={inAlbum(h.key)?.url} alt={"第 " + (i + 1) + " 张"}/>
    <button type="button" aria-label={"不发第 " + (i + 1) + " 张"} title="不发这张" onClick={() => drop(h.key)}><X/></button></li>)}</ul>;
}

export function AddPicture({ add, disabled }: { add: (files: File[]) => void; disabled: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return <>
    <input ref={input} type="file" accept="image/*" multiple hidden aria-label="选图片" onChange={e => { add(imagesIn(e.target.files)); e.target.value = ""; }}/>
    <Button type="button" size="icon" variant="ghost" aria-label="发图片" title="发图片，也可以直接粘贴或拖进来" disabled={disabled} onClick={() => input.current?.click()}><ImagePlus/></Button>
  </>;
}

/* An empty sheet with a line that keeps drawing itself, until the picture is there. */
export function Sketching({ name }: { name: string }) {
  return <div className="sketching" role="status">
    <svg viewBox="0 0 200 120" aria-hidden="true"><path pathLength="1" d="M14 84c18-4 26-34 44-34s14 30 32 30 20-46 40-46 12 40 30 44c10 2 18-4 26-10M22 102c40-6 104-8 158-2"/></svg>
    <p>{name}在画…</p>
  </div>;
}
