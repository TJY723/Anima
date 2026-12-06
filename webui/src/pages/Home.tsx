import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, CornerDownLeft, Plus, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, type Memory } from "../api";
import { useApp } from "../store";
import { FORMAT, fmtRel, memWhen } from "../labels";
import { EASE, Num } from "../motion";
import { MemoryGraph } from "../graph/Graph";
import { buildGraph } from "../graph/model";
import { useAction } from "../bits";

/* 中枢 · 观测台: the memory sky fills the screen; everything else floats quietly at its edges. */
const WEEK = "日一二三四五六";
const panel = "rounded-2xl border bg-card/95 shadow-[0_20px_50px_-26px_rgba(20,30,50,.35)] dark:bg-[#0a0e16]/90 dark:shadow-[0_20px_50px_-24px_rgba(0,0,0,.8)]";

export default function Home() {
  const { mems, chars, namespaces, overview, charColor, go, setPeek, setCreating } = useApp();
  const g = useMemo(() => buildGraph(mems, chars, namespaces, charColor), [mems, chars, namespaces, charColor]);
  const [who, setWho] = useState<string>(chars[0]?.id ?? overview.owner_id);
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ q: string; who: string; hits: Memory[] } | null>(null);
  const act = useAction();
  const whoName = chars.find((x) => x.id === who)?.name ?? "我";
  const hitFrom = who === overview.owner_id ? "you" : "char:" + who;

  const run = async () => {
    const text = q.trim(); if (!text) return;
    const r = await act.run(() => api.post<{ hits: Memory[] }>("/recall", { as_principal_id: who, query: text, limit: 3 }));
    if (r) setRes({ q: text, who, hits: r.hits });
  };
  const shown = res && res.who === who ? res : null;

  const s = overview.stats;
  const d = new Date();

  /* memories per month over the last three years, ending this month: the strip along the bottom */
  const months = useMemo(() => {
    const end = new Date(); const out = Array.from({ length: 36 }, (_, i) => {
      const t = new Date(end.getFullYear(), end.getMonth() - 35 + i, 1);
      return { y: t.getFullYear(), m: t.getMonth() + 1, n: 0 };
    });
    const first = out[0].y * 12 + out[0].m;
    for (const m of mems) { const t = memWhen(m); const k = t.getFullYear() * 12 + t.getMonth() + 1 - first; if (k >= 0 && k < 36) out[k].n++; }
    return out;
  }, [mems]);
  const peak = Math.max(1, ...months.map((x) => x.n));
  const yearMarks = months.map((x, i) => [x, i] as const).filter(([x, i]) => x.m === 1 || i === 0);

  const wide = typeof window !== "undefined" && window.innerWidth >= 1024;

  return (
    <div className="relative h-full overflow-hidden text-foreground">
      <MemoryGraph g={g} compact className="absolute inset-0" onSelect={(id) => id && go(`graph/${id}`)}
        hits={shown?.hits.map((h) => h.id)} hitFrom={hitFrom}
        pad={wide ? [330, 120, 420, 150] : [64, 190, 64, 260]} />

      {/* recall: ask once, see what would be remembered, lit up on the sky */}
      <section aria-label="召回测试" className="absolute left-4 top-[68px] z-20 w-[min(380px,calc(100%-32px))] md:left-7">
        <form onSubmit={(e) => { e.preventDefault(); void run(); }} className={"flex h-11 items-center gap-2 pl-3.5 pr-1.5 " + panel + " border-primary/30 focus-within:border-primary/60"}>
          <label htmlFor="home-recall" className="font-mono text-[11px] text-primary">召回</label>
          <input id="home-recall" value={q} onChange={(e) => setQ(e.target.value)} placeholder="问一句，看会想起什么"
            className="h-8 min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint" />
          {(q || res) && <button type="button" aria-label="清除召回" onClick={() => { setQ(""); setRes(null); }} className="grid size-7 place-items-center rounded-lg text-faint hover:text-foreground"><X className="size-3.5" /></button>}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex h-7 items-center gap-1 rounded-lg px-1.5 font-mono text-[11px] text-muted-foreground outline-none hover:text-foreground" aria-label="选择以谁的视角召回">
              {whoName}视角<ChevronDown className="size-3" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {chars.map((x) => <DropdownMenuItem key={x.id} onSelect={() => setWho(x.id)}>以 {x.name} 的视角召回</DropdownMenuItem>)}
              <DropdownMenuItem onSelect={() => setWho(overview.owner_id)}>以我的视角（能读全部空间）</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button type="submit" aria-label="开始召回" disabled={!q.trim() || act.busy} className="grid size-8 place-items-center rounded-[10px] bg-foreground text-background transition-transform active:scale-95 disabled:opacity-40"><CornerDownLeft className="size-3.5" /></button>
        </form>
        <AnimatePresence mode="wait">
          {(shown || act.error) && (
            <motion.div key={(shown?.q ?? "") + who} initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }} transition={{ duration: 0.25, ease: EASE }} className={"mt-1.5 px-3.5 py-1.5 " + panel}>
              {act.error ? <p className="py-2 text-[13px] text-destructive">{act.error}</p> : shown!.hits.length ? (
                <ol>
                  {shown!.hits.map((h, i) => (
                    <li key={h.id} className={i ? "border-t" : ""}>
                      <button onClick={() => setPeek(h.id)} className="flex w-full items-baseline gap-2.5 py-2 text-left text-[13px] text-foreground hover:text-primary">
                        <span className="font-mono text-[11px] tabular-nums text-primary">{(h.score ?? 0).toFixed(2)}</span>
                        <span className="min-w-0 flex-1 truncate">{h.content}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : <p className="py-2 text-[13px] text-muted-foreground">{whoName}没有想起相关的记忆。换个说法，或检查它能读哪些空间。</p>}
              <div className="flex items-center justify-between gap-3 border-t py-1.5 font-mono text-[10.5px] text-faint">
                <span>{shown ? `命中 ${shown.hits.length} 条 · 最多显示 3 条` : ""}</span>
                <button onClick={() => go("recall")} className="text-primary hover:underline">完整召回测试 →</button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* the statement */}
      <section className="pointer-events-none absolute bottom-[84px] left-4 z-10 max-w-[520px] md:left-7">
        <div className="font-mono text-[11px] tracking-wide text-faint">{d.getFullYear()}.{String(d.getMonth() + 1).padStart(2, "0")}.{String(d.getDate()).padStart(2, "0")} · 星期{WEEK[d.getDay()]}</div>
        <h1 className="mt-2 text-[22px] font-light leading-[1.25] tracking-[-0.01em] text-foreground md:text-[28px]">
          {mems.length ? <><Num value={mems.length} /> 段记忆，都在这片星空里。</> : "还没有记忆。星空从第一条开始。"}
        </h1>
        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted-foreground">
          <span><b className="font-medium text-foreground">{s.pinned_memories ?? 0}</b> 常驻</span>
          <span><b className="font-medium text-foreground">{s.characters ?? 0}</b> 个角色</span>
          <span><b className="font-medium text-foreground">{s.sessions ?? 0}</b> 段对话</span>
          <span><b className="font-medium text-foreground">{s.events ?? 0}</b> 条原始消息</span>
        </div>
        <div className="pointer-events-auto mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          {mems.length ? (
            <button onClick={() => go("graph")} className="flex h-8 items-center gap-1.5 rounded-full border bg-card/80 px-3.5 text-[13px] text-foreground transition-colors hover:border-foreground/30 active:scale-[.98] dark:bg-white/[.06]">走进星图<ArrowRight className="size-3.5" /></button>
          ) : (
            <button onClick={() => setCreating(true)} className="flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] text-background active:scale-[.98]"><Plus className="size-3.5" />写下第一条记忆</button>
          )}
          <button onClick={() => go("import")} className="text-[13px] text-muted-foreground hover:text-foreground">导入聊天记录 →</button>
        </div>
      </section>

      {/* right edge: what arrived recently */}
      <aside className="absolute right-7 top-[68px] z-10 hidden w-[320px] flex-col gap-3 lg:flex">
        <div className={"px-[18px] pb-2 pt-4 " + panel}>
          <div className="flex justify-between text-[12px] text-faint"><span>最近导入</span><button onClick={() => go("import")} className="text-primary hover:underline">全部 →</button></div>
          {overview.recent_imports.length ? (
            <ul className="mt-2.5">
              {overview.recent_imports.slice(0, 4).map((b) => (
                <li key={b.id} className="border-t py-2.5">
                  <div className="truncate text-[13.5px] text-foreground">{b.source_name || FORMAT[b.kind] || b.kind}</div>
                  <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                    {b.reverted_at ? "已撤销" : `新增 ${b.stats.inserted ?? 0} 条消息`} · {fmtRel(b.created_at)}
                  </div>
                </li>
              ))}
            </ul>
          ) : <p className="border-t py-3 text-[13.5px] text-muted-foreground">还没有导入过聊天记录。</p>}
        </div>
        {overview.capabilities.extraction && !overview.capabilities.extraction.available && (
          <div className={"px-[18px] py-3.5 text-[12.5px] leading-relaxed text-muted-foreground " + panel}>
            导入的对话目前只作为原始记录保存。<span className="text-foreground">从对话中自动提取记忆还没有实现</span>，记忆需要手动添加。
          </div>
        )}
      </aside>

      {/* time: how much was remembered each month */}
      <footer className="absolute inset-x-4 bottom-3 z-10 md:inset-x-7" aria-label="每月记忆数量">
        <div className="flex h-9 items-end gap-[3px] border-b">
          {months.map((x, i) => (
            <motion.div key={i} title={`${x.y} 年 ${x.m} 月 · ${x.n} 段`} className="flex-1 rounded-t-[1px]"
              style={{ background: i === 35 ? "var(--foreground)" : x.y === d.getFullYear() ? "var(--primary)" : "color-mix(in srgb, var(--foreground) 16%, transparent)" }}
              initial={{ height: 0 }} animate={{ height: x.n ? 4 + (x.n / peak) * 30 : 2 }} transition={{ duration: 0.6, delay: i * 0.012, ease: EASE }} />
          ))}
        </div>
        <div className="relative mt-1.5 h-4 font-mono text-[11px] text-faint">
          {yearMarks.map(([x, i]) => <span key={i} className="absolute" style={{ left: `${(i / 36) * 100}%` }}>{x.y}</span>)}
          <span className="absolute right-0 hidden text-muted-foreground sm:inline">每月记忆数（按发生时间）</span>
        </div>
      </footer>
    </div>
  );
}
