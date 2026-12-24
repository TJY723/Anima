import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { ErrorNote, useAction } from "../bits";
import { hangPortrait, picturesFrom } from "../lib/avatar";
import { cardWords, type CardSeen } from "../lib/card";
import { useApp } from "../store";
import "./card-import.css";

type Uploaded = Awaited<ReturnType<typeof api.upload>>;

/* A SillyTavern card becomes a companion, after the owner has seen who is coming. */
export function useCardImport(done?: (id: string) => void | Promise<void>) {
  const { reload, go } = useApp();
  const act = useAction();
  const input = useRef<HTMLInputElement>(null);
  const [seen, setSeen] = useState<{ card: CardSeen; file: File; id: string }>();
  const [name, setName] = useState("");
  const [lore, setLore] = useState(true);

  /* True when the file is a card. A .json that is not one may still be a chat record, so it is no error here. */
  async function look(file: File, up: Uploaded, sure = true): Promise<boolean> {
    const card = await act.run(() => api.post<CardSeen | null>("/characters/card/preview", { upload_id: up.upload_id, unsure: !sure }));
    if (!card) return false;
    setName(card.name); setLore(true); setSeen({ card, file, id: up.upload_id });
    return true;
  }
  async function take(file?: File) {
    if (!file) return;
    const up = await act.run(() => api.upload(file));
    if (up) await look(file, up);
  }
  async function bring() {
    if (!seen || act.busy) return;
    const made = await act.run(() => api.post<{ id: string; name: string; lore: number }>("/characters/card", { upload_id: seen.id, name: name.trim(), lore }));
    if (!made) return;
    // The companion exists from here on, so a picture that fails must not end in a second one.
    const face = !seen.card.picture ? true : await picturesFrom(seen.file).then(p => Promise.all([
      api.patch("/souls/" + made.id, { appearance: { avatar: p.avatar } }), hangPortrait(made.id, p.portrait)])).then(() => true, () => false);
    setSeen(undefined);
    await reload();
    toast(`「${made.name}」来了` + (made.lore ? `，带着 ${made.lore} 条世界书` : "") + (face ? "" : "。图片没有放上，可以在设置里再选一次"));
    if (done) await done(made.id); else go("me/" + made.id);
  }

  const words = seen && cardWords(seen.card);
  const ui = <>
    <input ref={input} type="file" accept=".png,.json" hidden aria-label="选择角色卡" onChange={e => { void take(e.target.files?.[0]); e.target.value = ""; }}/>
    <Dialog open={!!seen} onOpenChange={open => { if (!open && !act.busy) { setSeen(undefined); act.setError(null); } }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-md">
        <DialogTitle>带 TA 来 Anima</DialogTitle>
        <DialogDescription>{words && "会带上" + words.comes.join("、") + "。"}{seen?.card.creator && ` 卡片作者：${seen.card.creator}`}</DialogDescription>
        {seen && words && <form className="card-import" onSubmit={e => { e.preventDefault(); void bring(); }}>
          <label className="field">名字<Input value={name} maxLength={100} required disabled={act.busy} onChange={e => setName(e.target.value)}/></label>
          {seen.card.about && <div><small>TA 是谁</small><p>{seen.card.about}</p></div>}
          {seen.card.greeting && <div><small>开场白</small><blockquote>{seen.card.greeting}</blockquote></div>}
          {seen.card.lore > 0 && <label className="switch-line"><span>带上世界书的 {seen.card.lore} 条<small>存成只属于 TA 的记忆，标为虚构，不会和你的真实经历混在一起。</small></span>
            <Switch checked={lore} disabled={act.busy} onCheckedChange={setLore}/></label>}
          {words.stays.map(w => <p key={w} className="card-stays">{w}。</p>)}
          <ErrorNote error={act.error}/>
          <Button type="submit" disabled={act.busy || !name.trim()}>{act.busy ? "正在带过来…" : "带 TA 来"}</Button>
        </form>}
      </DialogContent>
    </Dialog>
  </>;
  return { ui, look, take, pick: () => input.current?.click(), busy: act.busy, error: seen ? null : act.error };
}
