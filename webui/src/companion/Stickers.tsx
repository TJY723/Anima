import { useCallback, useEffect, useRef, useState, type DragEvent } from "react";
import { ChevronLeft, ChevronRight, ImagePlus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type SoulProfile } from "../api";
import { Block, ErrorNote, Loading, useAction } from "../bits";
import { browserBox } from "../lib/prefs";
import { forSticker, KINDS, OFTEN, SAYS, silent, stillOf, unread, usable, type Sent, type Sticker, type StickerBox } from "../lib/stickers";
import { among } from "../lib/talk";
import { fetchSticker, inAlbum } from "./chat/album";
import "./stickers.css";

const called = (s: { name: string; model: string }) => among(s.name).trimEnd() + "（" + s.model + "）";

const LOOK = "anima.stickers.look";
const wantsLook = () => { try { return browserBox().getItem(LOOK) !== "no"; } catch { return true; } };

export function StickerPicture({ soul, id, alt }: { soul: string; id: string; alt: string }) {
  const [url, show] = useState(() => inAlbum(id)?.url);
  const [gone, lose] = useState(false);
  useEffect(() => {
    let active = true;
    lose(false); show(inAlbum(id)?.url);
    fetchSticker(soul, id).then(p => { if (active) show(p.url); }).catch(() => { if (active) lose(true); });
    return () => { active = false; };
  }, [soul, id]);
  return gone ? <span className="sticker-gone">打不开了</span> : url ? <img src={url} alt={alt} draggable={false}/> : <span className="sticker-gone"/>;
}

/* What a companion sends besides words, and what each of them is for. */
export function StickerPart({ soul }: { soul: SoulProfile }) {
  const [box, keep] = useState<StickerBox>();
  const [open, show] = useState<string>();
  const [looks, wantLook] = useState(wantsLook);
  const [over, hover] = useState(false);
  const [work, setWork] = useState<{ what: string; done: number; of: number }>();
  const [told, tell] = useState("");
  const [chosen, choose] = useState<string[]>();
  const [sure, ask] = useState(false);
  const act = useAction();
  const input = useRef<HTMLInputElement>(null);
  const halt = useRef(false);
  const url = "/souls/" + soul.id + "/stickers";
  const load = useCallback(() => api.get<StickerBox>(url).then(b => { keep(b); return b; }), [url]);
  useEffect(() => {
    let active = true;
    halt.current = false; keep(undefined); choose(undefined);
    api.get<StickerBox>(url).then(b => { if (active) keep(b); }).catch(e => { if (active) act.setError((e as Error).message); });
    return () => { active = false; halt.current = true; };
  }, [url]);
  const put = (one: Sticker) => keep(b => b && { ...b, items: b.items.map(s => s.id === one.id ? one : s) });

  const save = (next: Partial<Pick<StickerBox, "enabled" | "often">>) => act.run(async () => {
    try { keep(await api.put<StickerBox>(url, { enabled: box!.enabled, often: box!.often, revision: box!.revision, ...next })); }
    catch (e) { await load().catch(() => undefined); throw e; }
  });
  const look = async (list: Sticker[], eyes: NonNullable<StickerBox["eyes"]>) => {
    const rest = [...list];
    let done = 0, trouble = "";
    setWork({ what: "正在认", done, of: list.length });
    const one = async () => {
      for (let s = rest.shift(); s && !trouble && !halt.current; s = rest.shift()) {
        try {
          const still = s.moving ? await stillOf((await fetchSticker(soul.id, s.id)).blob!) : "";
          put(await api.post<Sticker>(url + "/" + s.id + "/look", { target: eyes.key, still }));
        } catch (e) {
          // A picture nobody can read is no reason to leave the others.
          if (!/没认出/.test((e as Error).message)) trouble = (e as Error).message;
        }
        setWork({ what: "正在认", done: ++done, of: list.length });
      }
    };
    await Promise.all([one(), one()]);
    setWork(undefined);
    if (trouble) throw new Error("认到一半停下了。" + trouble);
  };
  const add = (all: File[]) => act.run(async () => {
    const files = usable(all), missed: string[] = [], fresh: Sticker[] = [];
    let twice = 0;
    tell(""); halt.current = false;
    if (!files.length) throw new Error("请选 PNG、JPG、GIF 或 WebP 图片");
    for (const [i, file] of files.entries()) {
      if (halt.current) break;
      setWork({ what: "正在放", done: i, of: files.length });
      try {
        const got = await api.sendBytes<Sticker & { known: boolean }>(url + "?name=" + encodeURIComponent(file.name.slice(0, 200)), await forSticker(file));
        if (got.known) twice++; else fresh.push(got);
      } catch (e) { missed.push(file.name + "：" + (e as Error).message); }
    }
    setWork(undefined);
    const now = await load();
    const skipped = all.length - files.length;
    tell([fresh.length && `放进去 ${fresh.length} 张`, twice && `${twice} 张本来就有`, skipped && `${skipped} 个不是能用的图片`].filter(Boolean).join("，"));
    if (missed.length) act.setError(missed.slice(0, 3).join("；") + (missed.length > 3 ? `；还有 ${missed.length - 3} 张没放进去` : ""));
    if (looks && now.eyes && fresh.length) await look(fresh, now.eyes);
  });

  if (!box) return <Block title="表情包">{act.error ? <ErrorNote error={act.error}/> : <Loading/>}</Block>;
  const { items, eyes } = box, blank = silent(items), guesses = unread(items), at = items.findIndex(s => s.id === open);
  const dropping = { onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); hover(true); } }, onDragLeave: () => hover(false),
    onDrop: (e: DragEvent) => { e.preventDefault(); hover(false); if (!act.busy) void add([...e.dataTransfer.files]); } };
  const pick = <input ref={input} type="file" accept="image/png,image/jpeg,image/gif,image/webp" multiple hidden aria-label="选表情包" onChange={e => { const files = [...e.target.files ?? []]; e.target.value = ""; void add(files); }}/>;
  const lookLine = eyes ? <label className="switch-line sticker-look"><span>放进来就认一认意思<small>图会发给{called(eyes)}，写成一句「什么时候用」</small></span>
    <Switch checked={looks} onCheckedChange={on => { wantLook(on); try { browserBox().setItem(LOOK, on ? "yes" : "no"); } catch { /* It still holds for this window. */ } }}/></label>
    : <p className="part-hint">还没有接上会看图的模型，意思要自己写。文件名写着意思的，会直接用文件名。<a className="text-link" href="#/settings">去接一个<ChevronRight/></a></p>;
  const borrow = box.others.map(o => <button key={o.id} type="button" className="text-link" disabled={act.busy}
    onClick={() => void act.run(async () => { const b = await api.post<StickerBox & { taken: number }>(url + "/borrow", { soul_id: o.id }); keep(b); tell(b.taken ? `拿来 ${b.taken} 张` : "都已经有了"); })}>用{o.name}的 {o.count} 张</button>);

  return <div {...dropping} data-over={over || undefined} className="sticker-part">{pick}
    <Block title="表情包" hint="聊天时，TA 会跟着心情偶尔发一张。只用你放进来的图，难过和正经的时候不发。"
      action={items.length > 0 && <Button type="button" size="sm" variant="ghost" disabled={act.busy} onClick={() => input.current?.click()}><ImagePlus/>放几张</Button>}>
      {!items.length ? <>
        <button type="button" className="sticker-drop" disabled={act.busy} onClick={() => input.current?.click()}><ImagePlus/><strong>把表情包拖进来，或者点这里选</strong>
          <small>可以一次选很多张。PNG、JPG、GIF、WebP 都行</small></button>
        {borrow.length > 0 && <p className="sticker-others">{borrow}</p>}
        {lookLine}
      </> : <>
        <label className="switch-line"><span>让 TA 发表情包<small>{box.picker ? <>挑图的时候，刚说的两句话会发给{called(box.picker)}</> : "按你写的意思来挑。接上整理模型、开着「聊完后体会心情」时会挑得更准"}</small></span>
          <Switch checked={box.enabled} disabled={act.busy} onCheckedChange={enabled => void save({ enabled })}/></label>
        {box.enabled && <div className="say-row"><span>多久发一次</span><div><div className="chips" role="group" aria-label="多久发一次">
          {OFTEN.map(([key, text]) => <button key={key} type="button" aria-pressed={box.often === key} disabled={act.busy} onClick={() => void save({ often: key })}>{text}</button>)}</div>
          <small>想看的时候，跟 TA 说「发个表情包」就行。</small></div></div>}
        {box.enabled && <Trial soul={soul.id} open={show}/>}
        {lookLine}
      </>}
      {work ? <p className="sticker-work" role="status">{work.what} {work.done}/{work.of}<button type="button" className="text-link" onClick={() => { halt.current = true; }}>停下</button></p>
        : told && <p className="sticker-work" role="status">{told}</p>}
      <ErrorNote error={act.error}/>
    </Block>

    {items.length > 0 && <Block title={items.length + " 张"} hint={blank.length ? `${blank.length} 张还没写意思，写了才会发。` : undefined}
      action={chosen ? <span className="sticker-tools">
          <Button type="button" size="sm" variant="ghost" onClick={() => choose(chosen.length === items.length ? [] : items.map(s => s.id))}>{chosen.length === items.length ? "都不选" : "全选"}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!chosen.length || act.busy} onClick={() => { if (!sure) { ask(true); return; } void act.run(async () => { await api.post(url + "/remove", { ids: chosen }); ask(false); choose(undefined); await load(); }); }}>
            <Trash2/>{sure ? `确定删掉 ${chosen.length} 张` : "删掉"}</Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => { choose(undefined); ask(false); }}>取消</Button></span>
        : <span className="sticker-tools">
          {eyes && guesses.length > 0 && <Button type="button" size="sm" variant="ghost" disabled={act.busy} title={"图会发给" + called(eyes)}
            onClick={() => { halt.current = false; void act.run(() => look(guesses, eyes)); }}>认一认这 {guesses.length} 张</Button>}
          <Button type="button" size="sm" variant="ghost" onClick={() => choose([])}>选几张</Button></span>}>
      <ul className="stickers">{items.map(s => <li key={s.id}>
        <button type="button" data-resting={s.resting || undefined} data-blank={!s.says || undefined} aria-pressed={chosen ? chosen.includes(s.id) : undefined}
          aria-label={(chosen ? "选中 " : "改 ") + (s.says || "还没写意思的一张")}
          onClick={() => { if (chosen) { ask(false); choose(chosen.includes(s.id) ? chosen.filter(id => id !== s.id) : [...chosen, s.id]); } else show(s.id); }}>
          <span><StickerPicture soul={soul.id} id={s.id} alt=""/></span>
          <small>{s.resting ? "先不发" : s.says || "还没写意思"}</small></button></li>)}</ul>
      {borrow.length > 0 && <p className="sticker-others">{borrow}</p>}
    </Block>}
    {at >= 0 && <Editor key={open} soul={soul.id} one={items[at]} eyes={eyes} put={put} close={() => show(undefined)}
      go={items.length > 1 ? step => show(items[(at + step + items.length) % items.length].id) : undefined}
      gone={id => { show(undefined); keep(b => b && { ...b, items: b.items.filter(s => s.id !== id) }); }}/>}
  </div>;
}

/* Say something and see which one it would be. Nothing is sent. */
function Trial({ soul, open }: { soul: string; open: (id: string) => void }) {
  const [said, say] = useState("");
  const [got, show] = useState<{ sticker: Sent | null }>();
  const act = useAction();
  return <div className="say-row"><span>会发哪张</span><div>
    <form className="inline-form" onSubmit={e => { e.preventDefault(); if (said.trim()) void act.run(async () => show(await api.post("/souls/" + soul + "/stickers/try", { said: said.trim() }))); }}>
      <Input aria-label="说一句，看 TA 会发哪张" maxLength={500} value={said} placeholder="说一句试试，例如，我考过了！" onChange={e => { say(e.target.value); show(undefined); }}/>
      <Button variant="outline" disabled={act.busy || !said.trim()}>{act.busy ? "正在挑" : "看看"}</Button></form>
    {got && (got.sticker ? <button type="button" className="sticker-tried" onClick={() => open(got.sticker!.id)}><StickerPicture soul={soul} id={got.sticker.id} alt={got.sticker.says}/><small>{got.sticker.says}</small></button>
      : <small>这句话，TA 大概不会发。</small>)}
    <ErrorNote error={act.error}/>
  </div></div>;
}

function Editor({ soul, one, eyes, put, close, gone, go }: { soul: string; one: Sticker; eyes: StickerBox["eyes"]; put: (s: Sticker) => void; close: () => void;
  gone: (id: string) => void; go?: (step: 1 | -1) => void }) {
  const [says, write] = useState(one.says);
  const [kind, pick] = useState(one.kind);
  const [sure, ask] = useState(false);
  const act = useAction();
  const url = "/souls/" + soul + "/stickers/" + one.id, changed = says.trim() !== one.says || kind !== one.kind;
  const save = (more: Partial<Sticker> = {}) => act.run(async () => {
    const saved = await api.patch<Sticker>(url, { revision: one.revision, ...(says.trim() !== one.says && { says: says.trim() }), ...(kind !== one.kind && { kind }), ...more });
    put(saved); write(saved.says); pick(saved.kind);
    return saved;
  });
  const step = async (by: 1 | -1) => { if (!changed || await save()) go?.(by); };
  return <Dialog open onOpenChange={o => { if (!o) close(); }}>
    <DialogContent className="sticker-edit" onOpenAutoFocus={e => { if (one.says) e.preventDefault(); }}>
      <DialogTitle>{one.says ? "这张什么时候发" : "给这张写个意思"}</DialogTitle>
      <DialogDescription>{one.sent ? `发过 ${one.sent} 次。` : "还没发过。"}{one.told_by === "model" ? "意思是模型看图写的，不对就改。" : one.told_by === "name" ? "意思取自文件名，不对就改。" : ""}</DialogDescription>
      <div className="sticker-large"><StickerPicture soul={soul} id={one.id} alt={one.says}/>
        {go && <><button type="button" className="quiet-icon" aria-label="上一张" disabled={act.busy} onClick={() => void step(-1)}><ChevronLeft/></button>
          <button type="button" className="quiet-icon" aria-label="下一张" disabled={act.busy} onClick={() => void step(1)}><ChevronRight/></button></>}</div>
      <Textarea aria-label="什么意思，什么时候发" rows={2} maxLength={SAYS} value={says} placeholder="例如，笑到打滚，听到好玩的事时发" onChange={e => write(e.target.value)}
        onKeyDown={e => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void save().then(ok => { if (ok) { if (go) go(1); else close(); } }); } }}/>
      <div className="chips" role="group" aria-label="是哪一类">{KINDS.map(([key, text]) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => pick(kind === key ? "" : key)}>{text}</button>)}</div>
      <label className="switch-line"><span>先不发这张</span><Switch checked={one.resting} disabled={act.busy} onCheckedChange={resting => void save({ resting })}/></label>
      <ErrorNote error={act.error}/>
      <div className="sticker-foot">
        <Button type="button" size="sm" variant="ghost" disabled={act.busy} onClick={() => { if (sure) void act.run(async () => { await api.del(url); gone(one.id); }); else ask(true); }}><Trash2/>{sure ? "确定，发过的地方也会消失" : "删掉"}</Button>
        {eyes && <Button type="button" size="sm" variant="ghost" disabled={act.busy} title={"图会发给" + called(eyes)} onClick={() => void act.run(async () => {
          const still = one.moving ? await stillOf((await fetchSticker(soul, one.id)).blob!) : "";
          const seen = await api.post<Sticker>(url + "/look", { target: eyes.key, still });
          put(seen); write(seen.says); pick(seen.kind);
        })}>{act.busy ? "正在看" : "让模型看看"}</Button>}
        <Button type="button" size="sm" disabled={act.busy || !changed} onClick={() => void save()}>{changed || !kind ? "保存" : "已保存"}</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

/* In the chat: small, behind the words. A click opens what it is for. */
export function SentSticker({ soul, sent, changed }: { soul: string; sent: Sent; changed: (gone: boolean) => void }) {
  const [one, show] = useState<Sticker>();
  const [eyes, see] = useState<StickerBox["eyes"]>(null);
  return <><button type="button" className="sticker-sent" title={sent.says} aria-label={"表情包：" + sent.says + "。点开可以改"} onClick={() => void api.get<StickerBox>("/souls/" + soul + "/stickers").then(b => {
    see(b.eyes); show(b.items.find(s => s.id === sent.id)); }).catch(() => undefined)}><StickerPicture soul={soul} id={sent.id} alt={sent.says}/></button>
    {one && <Editor soul={soul} one={one} eyes={eyes} put={show} close={() => { show(undefined); changed(false); }} gone={() => { show(undefined); changed(true); }}/>}</>;
}
