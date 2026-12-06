import { useState } from "react";
import { CornerDownLeft, EyeOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, type Memory } from "../api";
import { useApp } from "../store";
import { ErrorNote, H2, Kbd, NsTag, Page, Tag, useAction } from "../bits";
import { EPISTEMIC, TEMPORAL, kindLabel } from "../labels";

type Result = { who: string; q: string; hits: Memory[]; readable: string[]; blocked: Memory[] };

/* Ask as a character, see exactly what the server would hand it and why. Ranking happens after the
   permission filter on the server, so what is not readable never appears in the hits. */
export default function Recall() {
  const { chars, overview, nsById, setPeek } = useApp();
  const [who, setWho] = useState<string>(chars[0]?.id ?? overview.owner_id);
  const [q, setQ] = useState("");
  const [k, setK] = useState("5");
  const [res, setRes] = useState<Result | null>(null);
  const act = useAction();
  const isOwner = who === overview.owner_id;
  const name = (id: string) => chars.find((c) => c.id === id)?.name ?? "我";

  const run = async () => {
    const text = q.trim(); if (!text) return;
    const r = await act.run(async () => {
      const as = await api.post<{ hits: Memory[]; readable_namespaces: string[] }>("/recall", { as_principal_id: who, query: text, limit: +k });
      /* what the owner would recall but this character may not read: shown so you can see what permissions hold back */
      let blocked: Memory[] = [];
      if (!isOwner) {
        const all = await api.post<{ hits: Memory[] }>("/recall", { as_principal_id: overview.owner_id, query: text, limit: 20 });
        const can = new Set(as.readable_namespaces);
        blocked = all.hits.filter((h) => !can.has(h.namespace_id)).slice(0, 8);
      }
      return { who, q: text, hits: as.hits, readable: as.readable_namespaces, blocked };
    });
    if (r) setRes(r);
  };

  return (
    <Page wide title="召回测试" desc="以某个角色的视角说一句话，看它会想起哪些记忆、为什么，以及哪些被权限挡在外面。每次测试都会记入访问日志。">
      <div className="rounded-2xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-[13.5px]">
          <span className="text-muted-foreground">以</span>
          <Select value={who} onValueChange={(v) => { setWho(v); setRes(null); }}>
            <SelectTrigger size="sm" aria-label="以谁的视角" className="h-7 w-auto gap-1.5 border-none bg-[var(--hover)] px-2 shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent>
              {chars.map((x) => <SelectItem key={x.id} value={x.id}>{x.name}</SelectItem>)}
              <SelectItem value={overview.owner_id}>我（能读全部空间）</SelectItem>
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">的视角，最多召回</span>
          <Select value={k} onValueChange={setK}>
            <SelectTrigger size="sm" aria-label="最多召回条数" className="h-7 w-auto border-none bg-[var(--hover)] px-2 shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent>{["3", "5", "10", "20"].map((x) => <SelectItem key={x} value={x}>{x} 条</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <textarea value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void run(); } }}
          rows={2} placeholder="写一句你会对这个角色说的话……" aria-label="测试用的话"
          className="block w-full resize-none bg-transparent px-4 py-3 text-[17px] outline-none placeholder:text-faint" />
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          <span className="ml-auto hidden text-[12.5px] text-faint sm:inline"><Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd></span>
          <Button size="sm" disabled={!q.trim() || act.busy} onClick={() => void run()}><CornerDownLeft />{act.busy ? "召回中……" : "召回"}</Button>
        </div>
      </div>
      <ErrorNote error={act.error} />

      {res && (<>
        <H2 right={<span className="text-[12.5px] text-faint">可读 {res.readable.length} 个空间 · 按得分排序</span>}>{name(res.who)}会想起 {res.hits.length} 条</H2>
        {res.hits.length ? (
          <ol className="flex flex-col">
            {res.hits.map((h, i) => {
              const e = h.explanation as Record<string, number | string> | undefined;
              return (
                <li key={h.id} className="flex gap-4 border-b py-3.5 last:border-0">
                  <span className="w-5 pt-0.5 text-right text-[13px] tabular-nums text-faint">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <button onClick={() => setPeek(h.id)} className="text-left text-[16px] leading-relaxed decoration-border underline-offset-4 hover:underline">{h.content}</button>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground">
                      <NsTag kind={h.namespace_kind ?? ""} title={h.namespace_title} />
                      <Tag>{kindLabel(h.kind)}</Tag>
                      {(h.epistemic === "ai_inferred" || h.epistemic === "speculative") && <Tag color="yellow">{EPISTEMIC[h.epistemic]}</Tag>}
                      <span className="text-faint">·</span>字面重合 {e?.lexical_overlap ?? "—"} · 重要度 {e?.importance ?? "—"} · 活跃度 {e?.activation ?? "—"} · {TEMPORAL[h.temporal] ?? h.temporal}
                    </div>
                  </div>
                  <div className="w-[88px] shrink-0 pt-1 text-right text-[12.5px] tabular-nums text-muted-foreground">得分 {(h.score ?? 0).toFixed(3)}</div>
                </li>
              );
            })}
          </ol>
        ) : <p className="py-4 text-muted-foreground">没有召回任何记忆。换一种说法，或检查这个角色的读取权限。</p>}
        <p className="mt-3 text-[12.5px] text-faint">当前是字面匹配（按字词重合打分，再乘以重要度和活跃度）。语义检索还没有实现，意思相近但用词不同的记忆可能召回不到。</p>

        {res.who !== overview.owner_id && (<>
          <H2 right={<span className="text-[12.5px] text-faint">相关，但{name(res.who)}没有读取权限</span>}><span className="flex items-center gap-2"><EyeOff className="size-4 text-muted-foreground" />被挡在外面 {res.blocked.length} 条</span></H2>
          {res.blocked.length ? (
            <ul>
              {res.blocked.map((h) => (
                <li key={h.id} className="flex flex-col gap-1 border-b py-2.5 last:border-0 sm:flex-row sm:items-center sm:gap-4">
                  <button onClick={() => setPeek(h.id)} className="min-w-0 flex-1 truncate text-left text-muted-foreground hover:text-foreground">{h.content}</button>
                  <span className="shrink-0 text-[13px]">在“{nsById.get(h.namespace_id)?.title ?? h.namespace_title}”里</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">没有。</p>}
        </>)}
      </>)}
    </Page>
  );
}
