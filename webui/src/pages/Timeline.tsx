import { useEffect, useMemo, useState } from "react";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { cn } from "@/lib/utils";
import { api, type ChatEvent, type Session } from "../api";
import { useApp } from "../store";
import { Empty, ErrorNote, Loading, Page, Tag, pill } from "../bits";
import { FORMAT, fmtTime } from "../labels";

const dayOf = (s: Session) => (s.last_at ?? s.first_at ?? "").slice(0, 10) || "时间未知";

export default function Timeline() {
  const { chars, route, go } = useApp();
  const [who, setWho] = useState("all");
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const openId = route.page === "timeline" ? route.id : undefined;
  const [open, setOpen] = useState<Record<string, boolean>>(openId ? { [openId]: true } : {});
  useEffect(() => { if (openId) setOpen((x) => ({ ...x, [openId]: true })); }, [openId]);
  useEffect(() => {
    api.get<Session[]>("/sessions", { limit: 1000 }).then((x) => { setSessions(x); setError(null); }).catch((e) => setError((e as Error).message));
  }, []);
  const name = (id: string | null) => chars.find((c) => c.id === id)?.name ?? "未关联角色";
  const list = useMemo(() => (sessions ?? []).filter((s) => who === "all" || (who === "none" ? !s.character_id : s.character_id === who))
    .sort((a, b) => (b.last_at ?? "").localeCompare(a.last_at ?? "")), [sessions, who]);
  const days = [...new Set(list.map(dayOf))];
  const opts: [string, string][] = [["all", "全部"], ...chars.map((c) => [c.id, c.name] as [string, string]), ["none", "未关联角色"]];
  return (
    <Page title="时间线" desc="导入的对话按时间排列。原始记录不能修改；删掉记忆不会删掉对话，撤销整批导入才会。">
      <ErrorNote error={error} />
      {!sessions && !error && <Loading />}
      {sessions && sessions.length === 0 && (
        <Empty title="还没有对话记录">从其他平台导出聊天记录，在“导入”页带进来。<div className="mt-4 flex justify-center"><button onClick={() => go("import")} className={cn(pill, "bg-foreground text-background")}>去导入</button></div></Empty>
      )}
      {sessions && sessions.length > 0 && (<>
        <div className="mb-6 flex flex-wrap gap-1.5">
          {opts.map(([k, l]) => (
            <button key={k} onClick={() => setWho(k)} aria-pressed={who === k} className={cn("h-7 rounded-full border px-3 text-[13px]", who === k ? "border-transparent bg-foreground text-background" : "text-muted-foreground hover:bg-hover")}>{l}</button>
          ))}
        </div>
        {!list.length && <p className="text-muted-foreground">这个筛选下没有对话。</p>}
        {days.map((d) => (
          <section key={d} className="mb-8">
            <h2 className="sticky top-0 z-10 -mx-2 mb-2 bg-background/95 px-2 py-1.5 font-mono text-[12px] text-muted-foreground">{d}</h2>
            <div className="flex flex-col gap-2">
              {list.filter((s) => dayOf(s) === d).map((s) => {
                const o = !!open[s.id];
                const fmt = s.platform.replace("import:", "");
                return (
                  <div key={s.id} className="rounded-xl border">
                    <button onClick={() => setOpen((x) => ({ ...x, [s.id]: !o }))} aria-expanded={o} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-hover/40">
                      <ChevronRight className={cn("size-4 shrink-0 text-faint transition-transform", o && "rotate-90")} />
                      <MessagesSquare className="size-4 shrink-0 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{s.title || "未命名对话"}</span>
                      <span className="hidden sm:flex"><Tag>{FORMAT[fmt] ?? s.platform}</Tag></span>
                      <span className="shrink-0 text-[13px] text-faint">{name(s.character_id)} · {s.event_count} 条</span>
                    </button>
                    {o && <Conversation s={s} who={name(s.character_id)} />}
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </>)}
    </Page>
  );
}

const SHOW = 2000;
function Conversation({ s, who }: { s: Session; who: string }) {
  const [events, setEvents] = useState<ChatEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { api.get<ChatEvent[]>(`/sessions/${s.id}/events`, { limit: SHOW }).then(setEvents).catch((e) => setError((e as Error).message)); }, [s.id]);
  return (
    <div className="border-t px-4 pb-4 pt-3">
      <ErrorNote error={error} />
      {!events && !error && <Loading />}
      {events && (
        <div className="flex flex-col gap-2.5 sm:pl-7">
          {events.map((e) => {
            const me = e.role === "user";
            return (
              <div key={e.id} className={cn("max-w-[85%]", me && "self-end text-right")}>
                <div className="text-[12px] text-faint">{me ? "我" : e.role === "assistant" ? who : "旁白 / 系统"} · {e.time_estimated ? "原文件没有时间" : fmtTime(e.occurred_at)}</div>
                <div className={cn("mt-0.5 inline-block whitespace-pre-wrap rounded-lg px-3 py-1.5 text-left text-[15px]", me ? "bg-[var(--tag-blue)]" : "bg-muted")}>{e.content}</div>
              </div>
            );
          })}
          {s.event_count > events.length && <div className="text-center text-[12.5px] text-faint">只显示了前 {events.length} 条，共 {s.event_count} 条</div>}
        </div>
      )}
    </div>
  );
}
