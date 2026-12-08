import { useMemo, useState } from "react";
import { ArrowRight, ChevronDown, CornerDownLeft, Plus, Sparkles, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { api, type Memory } from "../api";
import { useApp } from "../store";
import { fmtRel, memWhen } from "../labels";
import { EASE, Num } from "../motion";
import { SoulCanvas } from "../soul/SoulCanvas";
import { buildSoulField } from "../soul/model";
import { useAction } from "../bits";

/* 灵枢 · Anima Sanctuary: the living soul field breathes across the canvas; quiet glass panels float at its edges. */
const WEEK = "日一二三四五六";
const panel =
  "rounded-2xl border bg-card/88 backdrop-blur-md shadow-[0_22px_54px_-28px_rgba(24,42,48,.28)] dark:bg-[#0c121e]/82 dark:shadow-[0_24px_56px_-26px_rgba(0,0,0,.78)]";

export default function Home() {
  const { mems, chars, agents, digests, namespaces, overview, charColor, agentColor, go, setPeek, setCreating } = useApp();
  const field = useMemo(
    () => buildSoulField(mems, chars, agents, namespaces, charColor, agentColor),
    [mems, chars, agents, namespaces, charColor, agentColor],
  );
  const [who, setWho] = useState<string>(chars[0]?.id ?? agents[0]?.id ?? overview.owner_id);
  const [mode, setMode] = useState<"fast" | "deep">("fast");
  const [q, setQ] = useState("");
  const [res, setRes] = useState<{ q: string; who: string; mode: "fast" | "deep"; hits: Memory[]; kbCount: number; histCount: number } | null>(null);
  const act = useAction();
  const whoName = chars.find((x) => x.id === who)?.name ?? agents.find((x) => x.id === who)?.name ?? "我";
  const hitFrom =
    who === overview.owner_id
      ? "soul"
      : chars.some((x) => x.id === who)
        ? "char:" + who
        : "agent:" + who;

  const run = async () => {
    const text = q.trim();
    if (!text) return;
    const r = await act.run(() =>
      api.post<{ hits: Memory[]; knowledge?: unknown[]; history?: unknown[] }>("/recall", {
        as_principal_id: who,
        query: text,
        mode,
        limit: 3,
        include_knowledge: true,
        include_history: true,
      }),
    );
    if (r) setRes({ q: text, who, mode, hits: r.hits, kbCount: r.knowledge?.length ?? 0, histCount: r.history?.length ?? 0 });
  };
  const shown = res && res.who === who ? res : null;

  const s = overview.stats;
  const d = new Date();

  /* memories per month over the last three years: a quiet breathing tide at the bottom */
  const months = useMemo(() => {
    const end = new Date();
    const out = Array.from({ length: 36 }, (_, i) => {
      const t = new Date(end.getFullYear(), end.getMonth() - 35 + i, 1);
      return { y: t.getFullYear(), m: t.getMonth() + 1, n: 0 };
    });
    const first = out[0].y * 12 + out[0].m;
    for (const m of mems) {
      const t = memWhen(m);
      const k = t.getFullYear() * 12 + t.getMonth() + 1 - first;
      if (k >= 0 && k < 36) out[k].n++;
    }
    return out;
  }, [mems]);
  const peak = Math.max(1, ...months.map((x) => x.n));
  const yearMarks = months.map((x, i) => [x, i] as const).filter(([x, i]) => x.m === 1 || i === 0);

  const wide = typeof window !== "undefined" && window.innerWidth >= 1024;

  return (
    <div className="relative h-full overflow-hidden text-foreground">
      <SoulCanvas
        g={field}
        compact
        className="absolute inset-0"
        onSelect={(id) => id && go(`soul/${id}`)}
        hits={shown?.hits.map((h) => h.id)}
        hitFrom={hitFrom}
        pad={wide ? [330, 120, 420, 150] : [64, 190, 64, 260]}
      />

      {/* Awakening recall: ask once, watch the soul core send light along silk filaments */}
      <section aria-label="灵息唤起" className="absolute left-4 top-[68px] z-20 w-[min(456px,calc(100%-32px))] md:left-7">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void run();
          }}
          className={"flex h-11 items-center gap-2 pl-3.5 pr-1.5 " + panel + " border-primary/30 focus-within:border-primary/60"}
        >
          <label htmlFor="home-recall" className="flex items-center gap-1 font-mono text-[11px] text-primary">
            <Sparkles className="size-3" />唤起
          </label>
          <input
            id="home-recall"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="问一句，看灵魂会想起什么"
            className="h-8 min-w-0 flex-1 bg-transparent text-[14px] text-foreground outline-none placeholder:text-faint"
          />
          {(q || res) && (
            <button
              type="button"
              aria-label="清除召回"
              onClick={() => {
                setQ("");
                setRes(null);
              }}
              className="grid size-7 place-items-center rounded-lg text-faint hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          )}
          <DropdownMenu>
            <DropdownMenuTrigger
              className="flex h-7 max-w-[116px] shrink-0 items-center gap-1 rounded-lg px-1.5 font-mono text-[11px] text-muted-foreground outline-none hover:text-foreground"
              aria-label="选择以谁的视角召回"
            >
              <span className="truncate">{whoName}视角</span><ChevronDown className="size-3 shrink-0" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {chars.map((x) => (
                <DropdownMenuItem key={x.id} onSelect={() => setWho(x.id)}>
                  以角色 {x.name} 的视角
                </DropdownMenuItem>
              ))}
              {agents.map((a) => (
                <DropdownMenuItem key={a.id} onSelect={() => setWho(a.id)}>
                  以容器 {a.name} 的视角
                </DropdownMenuItem>
              ))}
              <DropdownMenuItem onSelect={() => setWho(overview.owner_id)}>以我的视角（全部灵息）</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button
            type="button"
            title={mode === "fast" ? "当前：快速检索（本地毫秒）点击切深度" : "当前：深度检索（向量 + 重排）点击切快速"}
            onClick={() => setMode((m) => (m === "fast" ? "deep" : "fast"))}
            className={
              "h-6 rounded-full border px-2 font-mono text-[10.5px] transition-colors " +
              (mode === "deep" ? "border-primary/60 bg-primary/15 text-primary" : "text-muted-foreground hover:text-foreground")
            }
          >
            {mode === "deep" ? "深度" : "快速"}
          </button>
          <button
            type="submit"
            aria-label="开始召回"
            disabled={!q.trim() || act.busy}
            className="grid size-8 place-items-center rounded-[10px] bg-foreground text-background transition-transform active:scale-95 disabled:opacity-40"
          >
            <CornerDownLeft className="size-3.5" />
          </button>
        </form>
        <AnimatePresence mode="wait">
          {(shown || act.error) && (
            <motion.div
              key={(shown?.q ?? "") + who}
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: { duration: 0.12 } }}
              transition={{ duration: 0.25, ease: EASE }}
              className={"mt-1.5 px-3.5 py-1.5 " + panel}
            >
              {act.error ? (
                <p className="py-2 text-[13px] text-destructive">{act.error}</p>
              ) : shown!.hits.length ? (
                <ol>
                  {shown!.hits.map((h, i) => (
                    <li key={h.id} className={i ? "border-t" : ""}>
                      <button
                        onClick={() => setPeek(h.id)}
                        className="flex w-full items-baseline gap-2.5 py-2 text-left text-[13px] text-foreground hover:text-primary"
                      >
                        <span className="font-mono text-[11px] tabular-nums text-primary">{(h.score ?? 0).toFixed(2)}</span>
                        <span className="min-w-0 flex-1 truncate">{h.content}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="py-2 text-[13px] text-muted-foreground">{whoName}暂时没有唤起相关记忆。换个说法，或检查它能读哪些空间。</p>
              )}
              <div className="flex items-center justify-between gap-3 border-t py-1.5 font-mono text-[10.5px] text-faint">
                <span>
                  {shown
                    ? `${shown.mode === "deep" ? "深度" : "快速"} · 记忆 ${shown.hits.length}${shown.kbCount ? ` · 知识 ${shown.kbCount}` : ""}${shown.histCount ? ` · 历史 ${shown.histCount}` : ""}`
                    : ""}
                </span>
                <button onClick={() => go("recall")} className="text-primary hover:underline">
                  完整召回测试 →
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </section>

      {/* Poetic hero statement */}
      <section className="pointer-events-none absolute bottom-[84px] left-4 z-10 max-w-[540px] md:left-7">
        <div className="flex items-center gap-2 font-mono text-[11px] tracking-wide text-faint">
          <span className="soul-breath inline-block size-1.5 rounded-full bg-primary" />
          <span>
            {d.getFullYear()}.{String(d.getMonth() + 1).padStart(2, "0")}.{String(d.getDate()).padStart(2, "0")} · 星期{WEEK[d.getDay()]}
          </span>
          <span className="hidden sm:inline">· 容器会换，灵魂不散</span>
        </div>
        <h1 className="soul-serif mt-2 text-[24px] font-normal leading-[1.3] text-foreground md:text-[30px]">
          {mems.length ? (
            <>
              <Num value={mems.length} /> 段记忆，在灵息中安静呼吸。
            </>
          ) : (
            "灵息初醒，等待你的第一段记忆。"
          )}
        </h1>
        <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11.5px] text-muted-foreground">
          <span>
            <b className="font-medium text-foreground">{s.characters ?? 0}</b> 个角色光茧
          </span>
          <span>
            <b className="font-medium text-foreground">{s.agents ?? 0}</b> 个栖息容器
          </span>
          <span>
            <b className="font-medium text-foreground">{s.pinned_memories ?? 0}</b> 条常驻灵尘
          </span>
          <span>
            <b className="font-medium text-foreground">{s.events ?? 0}</b> 条往昔对话
          </span>
        </div>
        <div className="pointer-events-auto mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
          {mems.length ? (
            <button
              onClick={() => go("memories")}
              className="flex h-8 items-center gap-1.5 rounded-full border bg-card/85 px-3.5 text-[13px] text-foreground backdrop-blur-sm transition-colors hover:border-primary/50 active:scale-[.98] dark:bg-white/[.06]"
            >
              按归属细看记忆<ArrowRight className="size-3.5" />
            </button>
          ) : (
            <button
              onClick={() => setCreating(true)}
              className="flex h-8 items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[13px] text-background active:scale-[.98]"
            >
              <Plus className="size-3.5" />写下第一段记忆
            </button>
          )}
          <button onClick={() => go("vessels")} className="text-[13px] text-muted-foreground hover:text-primary">
            感应本机容器 / 一键注入 →
          </button>
        </div>
      </section>

      {/* Right edge: calm global soul digest + vessel/dream pulse */}
      <aside className="absolute right-7 top-[68px] z-10 hidden w-[328px] flex-col gap-3 lg:flex">
        <div className={"px-[18px] py-3.5 text-[12.5px] leading-relaxed text-muted-foreground " + panel}>
          <div className="flex items-center justify-between text-[12px] text-faint">
            <span>全局灵息摘要</span>
            <button onClick={() => go("memories/owners/global")} className="text-primary hover:underline">
              查看归属 →
            </button>
          </div>
          <p className="mt-2 line-clamp-3 text-[13px] text-foreground">
            {digests.snapshot?.summary || digests.global?.summary || "还没有记忆，写入或注入容器后将自动维护你的全局灵息摘要。"}
          </p>
        </div>
        <div className={"px-[18px] py-3.5 text-[12.5px] leading-relaxed text-muted-foreground " + panel}>
          <div className="flex items-center justify-between text-[12px] text-faint">
            <span>容器与自动整理</span>
            <button onClick={() => go("vessels")} className="text-primary hover:underline">
              容器中心 →
            </button>
          </div>
          <div className="mt-2 flex flex-col gap-1.5">
            {(overview.stats.conflict_candidates ?? 0) > 0 ? (
              <button onClick={() => go("dream")} className="text-left text-foreground hover:text-primary">
                有 <b className="font-mono text-[#c78d42] dark:text-[#e6c286]">{overview.stats.conflict_candidates}</b> 处记忆冲突待你轻点确认 →
              </button>
            ) : (
              <div className="text-foreground">
                {overview.dreaming?.configured ? (
                  overview.dreaming.policy.quiet_mode ? (
                    "静默自动整理运行中，无需手动审批。"
                  ) : (
                    "梦境自动整理已就绪。"
                  )
                ) : (
                  <button onClick={() => go("settings")} className="text-primary hover:underline">
                    配置模型以开启梦境自动总结 →
                  </button>
                )}
              </div>
            )}
            <div className="font-mono text-[11px] text-faint">
              已栖息 {agents.length} 个容器 · {overview.recent_imports[0] ? `最近导入 ${fmtRel(overview.recent_imports[0].created_at)}` : "支持一键注入与灵魂胶囊"}
            </div>
          </div>
        </div>
      </aside>

      {/* Bottom memory tide */}
      <footer className="absolute inset-x-4 bottom-3 z-10 md:inset-x-7" aria-label="每月记忆潮汐">
        <div className="flex h-9 items-end gap-[3px] border-b">
          {months.map((x, i) => (
            <motion.div
              key={i}
              title={`${x.y} 年 ${x.m} 月 · ${x.n} 段`}
              className="flex-1 rounded-t-full"
              style={{
                background:
                  i === 35
                    ? "var(--soul-warm)"
                    : x.y === d.getFullYear()
                      ? "var(--primary)"
                      : "color-mix(in srgb, var(--foreground) 15%, transparent)",
              }}
              initial={{ height: 0 }}
              animate={{ height: x.n ? 4 + (x.n / peak) * 28 : 2 }}
              transition={{ duration: 0.65, delay: i * 0.012, ease: EASE }}
            />
          ))}
        </div>
        <div className="relative mt-1.5 h-4 font-mono text-[11px] text-faint">
          {yearMarks.map(([x, i]) => (
            <span key={i} className="absolute" style={{ left: `${(i / 36) * 100}%` }}>
              {x.y}
            </span>
          ))}
          <span className="absolute right-0 hidden text-muted-foreground sm:inline">记忆潮汐（按发生月份）</span>
        </div>
      </footer>
    </div>
  );
}
