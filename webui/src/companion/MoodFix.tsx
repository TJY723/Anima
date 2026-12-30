import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import type { Feelings } from "../lib/feelings";
import { useApp } from "../store";

/* A mood is only a reading, so it can be taken back or said better, in any words. */
export function MoodFix({ soul, feelings: f, changed }: { soul: SoulProfile; feelings: Feelings; changed: () => void }) {
  const { reload } = useApp();
  const act = useAction();
  const [draft, edit] = useState<{ mood: string; why: string }>();
  async function run(task: () => Promise<unknown>, done: string) {
    if (await act.run(() => task().then(() => true))) { edit(undefined); toast(done); changed(); void reload(); }
  }
  if (!draft) return <div className="mood-fix">
    {f.felt && <button type="button" disabled={act.busy} onClick={() => void run(() => api.del("/souls/" + soul.id + "/moods/" + f.felt!.id), "这次的心情不算了")}>不是这样</button>}
    <button type="button" onClick={() => edit({ mood: f.mood, why: "" })}>我来写</button>
    <ErrorNote error={act.error}/>
  </div>;
  return <form className="mood-fix" onSubmit={e => { e.preventDefault(); void run(() => api.patch("/souls/" + soul.id + "/affect",
    { mood: draft.mood.trim(), mood_note: draft.why.trim(), reason: "在首页改写" }), "记住了，从这个心情接着聊"); }}>
    <Input autoFocus required maxLength={24} aria-label="TA 现在的心情" value={draft.mood} placeholder="用你自己的词" onChange={e => edit({ ...draft, mood: e.target.value })}/>
    <Input maxLength={80} aria-label="为什么是这种心情" value={draft.why} placeholder="为什么，可以不写" onChange={e => edit({ ...draft, why: e.target.value })}/>
    <Button size="sm" disabled={act.busy || !draft.mood.trim()}>就是这样</Button>
    <Button size="sm" type="button" variant="ghost" onClick={() => edit(undefined)}>取消</Button>
    <ErrorNote error={act.error}/>
  </form>;
}
