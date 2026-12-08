import { useMemo, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Focus, Maximize2, Minus, Plus, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { api, type Agent, type Character, type Memory } from "../api";
import { readable, useApp } from "../store";
import { EASE } from "../motion";
import { SoulCanvas, short } from "../soul/SoulCanvas";
import { GCOL, GDESC, buildSoulField, tone, type Group, type SoulField, type SoulNode } from "../soul/model";
import { AGENT_CATEGORY, EPISTEMIC, TEMPORAL, fmtTime, fromDots, kindLabel, memDate, platformLabel } from "../labels";
import { ImportanceEdit } from "./Peek";
import { useAction } from "../bits";

const toggle = <T,>(xs: T[], x: T) => (xs.includes(x) ? xs.filter((y) => y !== x) : [...xs, x]);

function Chip({ on, onClick, children, dot }: { on: boolean; onClick: () => void; children: ReactNode; dot?: string }) {
  return (
    <button
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        "flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-[12.5px] transition-colors",
        on ? "border-primary/55 bg-primary/15 text-foreground" : "text-muted-foreground hover:border-foreground/25 hover:text-foreground",
      )}
    >
      {dot && <span className="size-2 rounded-full" style={{ background: dot }} />}
      {children}
    </button>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-1.5 text-[12px] text-faint">{label}</div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

export default function SoulView() {
  const { mems, chars, agents, namespaces, charColor, agentColor, route, go, setPeek, dark, overview } = useApp();
  const ink = (hex: string) => tone(hex, dark);
  const field = useMemo(
    () => buildSoulField(mems, chars, agents, namespaces, charColor, agentColor),
    [mems, chars, agents, namespaces, charColor, agentColor],
  );
  const sel0 = route.page === "soul" ? route.id ?? null : null;
  const [selected, setSelected] = useState<string | null>(sel0 && field.byId.has(sel0) ? sel0 : null);
  const [focus, setFocus] = useState<string | null>(sel0?.startsWith("char:") || sel0?.startsWith("agent:") ? sel0 : null);
  const [who, setWho] = useState<string>("all");
  const [years, setYears] = useState<number[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [kinds, setKinds] = useState<string[]>([]);
  const [expired, setExpired] = useState(true);
  const [panel, setPanel] = useState(false);
  const [reset, setReset] = useState(0);
  const zoom = useRef<((f: number) => void) | null>(null);

  const readerChar = chars.find((x) => x.id === who);
  const readerAgent = agents.find((x) => x.id === who);
  const canSee = useMemo(() => {
    if (readerChar) return readable(readerChar);
    if (readerAgent) {
      const s = new Set<string>([readerAgent.namespace_id]);
      if (readerAgent.share_global) s.add(overview.global_namespace_id);
      return s;
    }
    return null;
  }, [readerChar, readerAgent, overview.global_namespace_id]);

  const memNodes = field.nodes.filter((n) => n.kind === "mem");
  const allYears = [...new Set(memNodes.map((n) => n.year!))].sort((a, b) => b - a);
  const allGroups = (Object.keys(GCOL) as Group[]).filter((x) => memNodes.some((n) => n.group === x));
  const allKinds = [...new Set(memNodes.map((n) => n.m!.kind))];

  const pass = (n: SoulNode) => {
    if (n.kind === "soul") return true;
    if (n.kind === "char") return who === "all" || n.c?.id === who;
    if (n.kind === "agent") return who === "all" || n.a?.id === who;
    const m = n.m!;
    if (canSee && !canSee.has(m.namespace_id)) return false;
    if (years.length && !years.includes(n.year!)) return false;
    if (groups.length && !groups.includes(n.group!)) return false;
    if (kinds.length && !kinds.includes(m.kind)) return false;
    if (!expired && n.sleeping) return false;
    return true;
  };

  const visible = memNodes.filter(pass).length;
  const filtered = who !== "all" || years.length + groups.length + kinds.length > 0 || !expired;
  const clear = () => {
    setWho("all");
    setYears([]);
    setGroups([]);
    setKinds([]);
    setExpired(true);
  };
  const sel = selected ? field.byId.get(selected) : null;
  const focusNode = focus ? field.byId.get(focus) : null;
  const doFocus = (id: string) => {
    setFocus(id);
    setSelected(id);
  };

  const filters = (
    <div className="flex flex-col gap-3.5">
      <Row label="聚焦脉络">
        {field.nodes
          .filter((n) => n.kind !== "mem")
          .map((n) => (
            <Chip key={n.id} on={focus === n.id} onClick={() => (focus === n.id ? setFocus(null) : doFocus(n.id))} dot={ink(n.color)}>
              {n.label}
            </Chip>
          ))}
      </Row>
      {(chars.length > 0 || agents.length > 0) && (
        <Row label="谁能感知">
          <Chip on={who === "all"} onClick={() => setWho("all")}>
            全部
          </Chip>
          {chars.map((c) => (
            <Chip key={c.id} on={who === c.id} onClick={() => setWho(c.id)}>
              {c.name}
            </Chip>
          ))}
          {agents.map((a) => (
            <Chip key={a.id} on={who === a.id} onClick={() => setWho(a.id)}>
              {a.name}
            </Chip>
          ))}
        </Row>
      )}
      {allYears.length > 1 && (
        <Row label="发生在">
          {allYears.map((y) => (
            <Chip key={y} on={years.includes(y)} onClick={() => setYears(toggle(years, y))}>
              {y}
            </Chip>
          ))}
        </Row>
      )}
      {allGroups.length > 1 && (
        <Row label="灵息归属">
          {allGroups.map((x) => (
            <Chip key={x} on={groups.includes(x)} onClick={() => setGroups(toggle(groups, x))} dot={ink(GCOL[x])}>
              {x}
            </Chip>
          ))}
        </Row>
      )}
      {allKinds.length > 1 && (
        <Row label="记忆类型">
          {allKinds.map((x) => (
            <Chip key={x} on={kinds.includes(x)} onClick={() => setKinds(toggle(kinds, x))}>
              {kindLabel(x)}
            </Chip>
          ))}
        </Row>
      )}
      <label className="flex cursor-pointer items-center justify-between text-[13px] text-foreground">
        显示已沉淀 / 过期的记忆
        <input type="checkbox" checked={expired} onChange={(e) => setExpired(e.target.checked)} className="size-4 accent-[var(--primary)]" />
      </label>
      <div className="flex items-center justify-between border-t pt-3 text-[12.5px] text-muted-foreground">
        <span>
          浮现 <b className="font-semibold tabular-nums text-foreground">{visible}</b> / {memNodes.length} 段记忆
        </span>
        {filtered && (
          <button onClick={clear} className="text-primary hover:underline">
            清除筛选
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative h-full text-foreground">
      <SoulCanvas
        g={field}
        className="absolute inset-0"
        selected={selected}
        onSelect={setSelected}
        focus={focus}
        pass={pass}
        resetKey={reset}
        zoomRef={zoom}
        pad={innerWidth >= 1024 ? [330, 176, sel ? 400 : 40, 70] : [64, 186, 64, sel ? Math.round(innerHeight * 0.62) : 70]}
      />

      <div className="pointer-events-none absolute inset-x-0 top-14 flex flex-col gap-3 p-4 md:p-6">
        <div className="pointer-events-auto flex flex-wrap items-end gap-x-4 gap-y-2">
          <div>
            <h1 className="soul-serif text-[26px] font-normal leading-none text-foreground md:text-[30px]">灵境</h1>
            <p className="mt-2 text-[13.5px] text-muted-foreground">
              {memNodes.length} 枚灵尘，环绕你的灵魂光核、{chars.length} 个角色光茧与 {agents.length} 盏容器灵灯。暖金内核为常驻记忆，虚环为已沉淀过期。
            </p>
          </div>
          <button
            onClick={() => setPanel(!panel)}
            className="flex h-8 items-center gap-1.5 rounded-full border bg-card/85 px-3 text-[13px] text-foreground backdrop-blur-sm lg:hidden"
          >
            <SlidersHorizontal className="size-4" />筛选{filtered && <span className="size-1.5 rounded-full bg-primary" />}
          </button>
        </div>
        <AnimatePresence>
          {focusNode && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="pointer-events-auto flex w-fit items-center gap-2 rounded-full border border-primary/40 bg-card/90 py-1 pl-3 pr-1 text-[13px] text-foreground backdrop-blur-md"
            >
              <Focus className="size-3.5 text-primary" />正在聚焦：{focusNode.label}
              <button onClick={() => setFocus(null)} aria-label="取消聚焦" className="rounded-full p-1 hover:bg-[var(--hover)]">
                <X className="size-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
        <div className="pointer-events-auto hidden w-[292px] rounded-2xl border bg-card/88 p-4 backdrop-blur-md shadow-[0_22px_54px_-28px_rgba(24,42,48,.28)] dark:bg-[#0c121e]/86 dark:shadow-2xl lg:block">
          {filters}
        </div>
        <AnimatePresence>
          {panel && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2 }}
              className="pointer-events-auto max-h-[60dvh] overflow-y-auto rounded-2xl border bg-card p-4 backdrop-blur-md dark:bg-[#0c121e]/95 lg:hidden"
            >
              {filters}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {mems.length === 0 && (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <p className="rounded-full border bg-card/90 px-4 py-2 text-[13.5px] text-muted-foreground backdrop-blur-sm">
            灵境仍是一片静水。写下第一段记忆，或从容器同步开始。
          </p>
        </div>
      )}

      <div className="pointer-events-none absolute bottom-4 left-4 right-16 flex w-fit flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border bg-card/88 px-3 py-2 text-[12px] text-muted-foreground backdrop-blur-md dark:bg-[#0c121e]/88 md:bottom-6 md:left-6 md:right-auto">
        {allGroups.map((x) => (
          <span key={x} className="flex items-center gap-1.5" title={GDESC[x]}>
            <span className="size-2.5 rounded-full" style={{ background: ink(GCOL[x]) }} />
            {x}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full border border-dashed border-muted-foreground" />
          已沉淀
        </span>
        <span className="hidden items-center gap-1.5 sm:flex">
          <span className="h-0 w-4 border-t border-dashed border-muted-foreground" />
          隔离容器
        </span>
        <span className="hidden sm:inline">光斑大小 = 重要度</span>
      </div>

      <div
        className={cn(
          "absolute bottom-4 flex flex-col overflow-hidden rounded-xl border bg-card/88 text-foreground backdrop-blur-md transition-[right] duration-300 dark:bg-[#0c121e]/88 md:bottom-6",
          sel ? "right-4 max-lg:hidden lg:right-[396px]" : "right-4 md:right-6",
        )}
      >
        <button aria-label="放大" onClick={() => zoom.current?.(1.3)} className="grid size-9 place-items-center hover:bg-[var(--hover)]">
          <Plus className="size-4" />
        </button>
        <button aria-label="缩小" onClick={() => zoom.current?.(1 / 1.3)} className="grid size-9 place-items-center border-y hover:bg-[var(--hover)]">
          <Minus className="size-4" />
        </button>
        <button
          aria-label="复位视角"
          title="复位视角"
          onClick={() => {
            setFocus(null);
            setReset((r) => r + 1);
          }}
          className="grid size-9 place-items-center hover:bg-[var(--hover)]"
        >
          <Maximize2 className="size-4" />
        </button>
      </div>

      <AnimatePresence>
        {sel && (
          <motion.aside
            key="detail"
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: 24 }}
            transition={{ duration: 0.3, ease: EASE }}
            className="absolute inset-x-2 bottom-2 z-20 max-h-[56dvh] overflow-y-auto rounded-2xl border bg-card/95 p-5 text-card-foreground backdrop-blur-md shadow-[0_30px_80px_-24px_rgba(20,36,44,.35)] dark:bg-[#0d1320]/96 dark:shadow-[0_30px_80px_-20px_rgba(0,0,0,.76)] lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-16 lg:max-h-none lg:w-[368px]"
          >
            <button
              aria-label="关闭"
              onClick={() => setSelected(null)}
              className="absolute right-3 top-3 rounded-lg p-1.5 text-muted-foreground hover:bg-[var(--hover)] hover:text-foreground"
            >
              <X className="size-4" />
            </button>
            <Detail n={sel} key={sel.id} g={field} onFocus={doFocus} onSelect={setSelected} go={go} open={setPeek} />
          </motion.aside>
        )}
      </AnimatePresence>
    </div>
  );
}

function Detail({
  n,
  g,
  onFocus,
  onSelect,
  go,
  open,
}: {
  n: SoulNode;
  g: SoulField;
  onFocus: (id: string) => void;
  onSelect: (id: string) => void;
  go: (r: string) => void;
  open: (id: string) => void;
}) {
  const { mems, dark, reload, overview } = useApp();
  const ink = (hex: string) => tone(hex, dark);
  const act = useAction();
  const neigh = [...(g.adj.get(n.id) ?? [])].map((id) => g.byId.get(id)!).filter((x) => x.kind === "mem");

  if (n.kind === "mem") {
    const m = mems.find((x) => x.id === n.m!.id) ?? n.m!;
    const rel = neigh.filter((x) => x.id !== n.hub);
    const setImp = async (v: number) => {
      if (await act.run(() => api.patch<Memory>(`/memories/${m.id}`, { changes: { importance: fromDots(v) }, reason: "在灵境中调整重要度" }))) {
        void reload();
      }
    };
    return (
      <div>
        <div className="flex flex-wrap items-center gap-2 pr-8 text-[12.5px] text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <span className="size-2.5 rounded-full" style={{ background: ink(n.color) }} />
            {m.namespace_title ?? n.group}
          </span>
          ·<span>{platformLabel(m.source_platform)}</span>·<span>{fmtTime(memDate(m), false)}</span>
        </div>
        <p className="soul-serif mt-3 text-[19px] font-normal leading-[1.6] text-foreground">{m.content}</p>
        <dl className="mt-5 grid grid-cols-2 gap-px overflow-hidden rounded-xl border bg-border text-[13px]">
          {[
            ["可信度", EPISTEMIC[m.epistemic] ?? m.epistemic],
            ["时间状态", TEMPORAL[m.temporal] ?? m.temporal],
            ["常驻", m.pinned ? "是" : "否"],
            ["锁定", m.locked ? "是" : "否"],
          ].map(([l, v]) => (
            <div key={l} className="bg-card px-3 py-2 dark:bg-[#0d1320]">
              <dt className="text-faint">{l}</dt>
              <dd className="mt-0.5">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-4 flex items-center justify-between text-[13px]">
          <span className="text-muted-foreground">重要度</span>
          <ImportanceEdit value={n.imp} disabled={act.busy} onChange={(v) => void setImp(v)} />
        </div>
        {act.error && <p className="mt-2 text-[12.5px] text-destructive">{act.error}</p>}
        <div className="mt-5 flex gap-2">
          <Button className="flex-1" onClick={() => open(m.id)}>
            查看与编辑<ArrowUpRight />
          </Button>
        </div>
        {rel.length > 0 && (
          <>
            <div className="mb-2 mt-6 text-[12px] text-faint">脉络更替</div>
            <ul className="flex flex-col gap-1">
              {rel.map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => onSelect(r.id)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13.5px] hover:bg-[var(--hover)]"
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: ink(r.color) }} />
                    <span className="truncate">{r.label}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    );
  }

  const c: Character | undefined = n.c;
  const a: Agent | undefined = n.a;
  const own = neigh.filter((x) => x.hub === n.id);
  const canRead = c
    ? mems.filter((m) => readable(c).has(m.namespace_id)).length
    : a
      ? mems.filter((m) => m.namespace_id === a.namespace_id || (a.share_global && m.namespace_id === overview.global_namespace_id)).length
      : mems.length;

  return (
    <div>
      <div className="flex items-center gap-3 pr-8">
        {c ? (
          <span
            className="grid size-12 place-items-center rounded-full border-[1.5px] text-[20px]"
            style={{ borderColor: ink(n.color), color: ink(n.color), boxShadow: `0 0 22px -6px ${ink(n.color)}` }}
          >
            {c.name.slice(0, 1)}
          </span>
        ) : a ? (
          <span
            className="grid size-12 place-items-center rounded-xl border-[1.5px] text-[18px]"
            style={{ borderColor: ink(n.color), color: ink(n.color), boxShadow: `0 0 20px -6px ${ink(n.color)}` }}
          >
            {a.name.slice(0, 1)}
          </span>
        ) : (
          <span className="grid size-12 place-items-center rounded-full bg-primary/15">
            <span className="soul-breath size-4 rounded-full bg-primary" />
          </span>
        )}
        <div>
          <div className="text-[12px] text-muted-foreground">
            {c ? "角色光茧" : a ? `${AGENT_CATEGORY[a.category] ?? "容器"} · ${platformLabel(a.platform)}` : "灵魂光核"}
          </div>
          <h2 className="soul-serif text-[22px] font-normal leading-tight text-foreground">{c ? c.name : a ? a.name : "Anima · 关于我"}</h2>
        </div>
      </div>
      <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">
        {c
          ? c.persona.description
            ? short(String(c.persona.description), 120)
            : "还没有填写人物描述。"
          : a
            ? a.digest?.summary || a.description || "此容器的专属记忆空间，与其他角色与容器隔离。"
            : "现实中的你。公用灵息环绕着光核，被授权的容器与角色都能感知。"}
      </p>
      <div className="mt-4 grid grid-cols-2 gap-2 text-[12.5px]">
        <div className="rounded-xl border p-3">
          <div className="text-muted-foreground">{c ? "TA 的专属与设定" : a ? "它对我的记忆" : "关于我（公用）"}</div>
          <div className="mt-1 text-[22px] font-light tabular-nums text-foreground">{own.length}</div>
        </div>
        <div className="rounded-xl border p-3">
          <div className="text-muted-foreground">{c || a ? "授权可读总数" : "全部记忆"}</div>
          <div className="mt-1 text-[22px] font-light tabular-nums text-foreground">{canRead}</div>
        </div>
      </div>
      <div className="mt-5 flex gap-2">
        <Button className="flex-1" onClick={() => onFocus(n.id)}>
          <Focus />聚焦这里
        </Button>
        {c && (
          <Button variant="outline" className="flex-1" onClick={() => go(`characters/${c.id}`)}>
            打开档案<ArrowUpRight />
          </Button>
        )}
        {a && (
          <Button variant="outline" className="flex-1" onClick={() => go(`memories/owners/${a.id}`)}>
            看它的记忆<ArrowUpRight />
          </Button>
        )}
      </div>
      {own.length > 0 && (
        <>
          <div className="mb-2 mt-6 text-[12px] text-faint">最明亮的几段</div>
          <ul className="flex flex-col gap-1">
            {[...own]
              .sort((a, b) => b.imp - a.imp)
              .slice(0, 6)
              .map((r) => (
                <li key={r.id}>
                  <button
                    onClick={() => onSelect(r.id)}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13.5px] hover:bg-[var(--hover)]"
                  >
                    <span className="size-2 shrink-0 rounded-full" style={{ background: ink(r.color) }} />
                    <span className="truncate">{short(r.label, 30)}</span>
                  </button>
                </li>
              ))}
          </ul>
        </>
      )}
      {!c && overview.stats.memories === 0 && <p className="mt-4 text-[13px] text-faint">还没有记忆。</p>}
    </div>
  );
}
