import { useState } from "react";
import { api, ApiError } from "../api";
import { ErrorNote } from "../bits";
import type { BotLink } from "../lib/astrbot";
import { handoffChanged, handoffOf, wayWords } from "../lib/handoff";
import { toast } from "sonner";

/* Picking up a topic in QQ. Off until the owner says so, and it says beforehand what will travel. */
export function Handoff({ link, all, update, reread }: { link: BotLink; all: BotLink[]; update: (links: BotLink[]) => void; reread: () => Promise<void> }) {
  const [busy, wait] = useState(false);
  const [problem, setProblem] = useState("");
  const it = handoffOf(link);
  if (!it) return null;
  const other = all.find(l => l.token_id !== link.token_id && l.soul_id === link.soul_id && l.handoff);
  async function turn(on: boolean) {
    wait(true); setProblem("");
    try {
      update(await api.patch<BotLink[]>("/astrbot/links/" + link.token_id, { handoff: on, expected_handoff_revision: it!.revision }));
      handoffChanged();
      toast(on ? "打开了。从现在起新聊的选项才能接上" : "关上了，留着的线索也清掉了");
    } catch (e) {
      // Two windows, or a permission that is gone. Show what is true now, and never repeat the change by itself.
      if (e instanceof ApiError && [403, 409].includes(e.status)) await reread().catch(() => undefined);
      setProblem(e instanceof ApiError && e.status === 409 ? "这个开关刚在别处改过。上面已经是最新的，看一眼再决定。" : (e as Error).message);
    } finally { wait(false); }
  }
  return <div className="handoff">
    <label className="flex items-start gap-2 text-[13px]">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={it.on} disabled={busy || !it.can} onChange={e => void turn(e.target.checked)}/>
      <span>换到 QQ 也能接着聊{it.on && <strong>已打开</strong>}
        <small>{it.can ? wayWords(it.ways, link.soul_name) : it.why}</small>
        {it.can && <small>只带话题和那几个选项，最多留两小时，重启就没了。不带整段聊天，群里和别人都看不到。
          {it.ways.includes("web_to_qq") && "带过去的那几句，会交给 AstrBot 用的模型。"}{it.ways.includes("qq_to_web") && "带回来的那几句，会交给这里用的模型。"}</small>}
        {it.can && !it.on && other && <small>打开以后，「{other.adapter_id}」那边会关上。每个伙伴一次只接一个 QQ。</small>}
      </span>
    </label>
    <ErrorNote error={problem || null}/>
  </div>;
}
