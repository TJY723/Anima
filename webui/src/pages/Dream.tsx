import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, MoonStar, Pause, Play, RotateCcw, Settings2, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Candidate, type ChangeSet, type DreamDashboard, type DreamRunResult, type Memory } from "../api";
import { MemoryProgress, useProgress } from "../components/MemoryProgress";
import { useApp } from "../store";
import { Callout, ErrorNote, H2, Loading, NsTag, Page, Tag, mono, useAction } from "../bits";
import { EPISTEMIC, KIND, NS_KIND, TEMPORAL, fmtRel, fmtTime, fromDots, kindLabel, realmLabel, toDots } from "../labels";
import { ImportanceEdit } from "./Peek";

const MOON = "#b9c3ff";

export default function Dream() {
  const { reload, chars, namespaces, go, setPeek } = useApp();
  const progress = useProgress();
  const [dash, setDash] = useState<DreamDashboard | null>(null);
  const [charFilter, setCharFilter] = useState<string>("all");
  const [idx, setIdx] = useState(0);
  const act = useAction();

  const load = async () => {
    try {
      const d = await api.get<DreamDashboard>("/dreaming");
      setDash(d);
    } catch (e) {
      act.setError((e as Error).message);
    }
  };

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (progress.data && !progress.data.running && !act.busy &&
        (dash?.status.running || dash?.status.unread_events !== progress.data.remaining ||
          dash?.status.pending_candidates !== progress.data.pending)) {
      void load();
      void reload();
    }
  }, [progress.data?.running, progress.data?.remaining, progress.data?.pending]);

  const runDream = async () => {
    const r = await act.run(() =>
      api.post<DreamRunResult>("/dreaming/run", {
        character_id: charFilter === "all" ? null : charFilter,
        max_chunks: 20,
      })
    );
    if (r) {
      toast(r.summary ?? r.message ?? "整理完成");
      await Promise.all([load(), reload()]);
      setIdx(0);
    }
  };

  const togglePause = async (paused: boolean) => {
    const p = await act.run(() => api.patch("/models/policy", { changes: { paused } }));
    if (p) {
      toast(paused ? "已暂停后台自动整理" : "已恢复后台自动整理");
      await Promise.all([load(), reload()]);
    }
  };

  if (!dash) return <Page title="梦境"><Loading /><ErrorNote error={act.error} /></Page>;

  const { status, candidates, change_sets } = dash;
  const last = change_sets.find((c) => !c.reverted_at) ?? null;
  const st = last?.stats ?? {};
  const safeIdx = candidates.length ? Math.min(idx, candidates.length - 1) : 0;
  const current = candidates[safeIdx] ?? null;
  const writableNs = namespaces.filter((n) => n.kind in NS_KIND);

  const stations = [
    {
      label: "收集对话",
      val: last ? `${st.sessions_read ?? 0} 段 / ${st.events_read ?? 0} 条` : `待读 ${status.unread_events} 条`,
      sub: status.unread_events > 0 ? `仍有 ${status.unread_events} 条新消息未整理` : "所有已导入对话均已读完",
    },
    {
      label: "直接入库",
      val: `${st.created ?? 0} 条`,
      sub: "明确陈述且高置信",
    },
    {
      label: "去重与合并",
      val: `${(st.merged ?? 0) + (st.deduped ?? 0)} 处`,
      sub: `合并 ${st.merged ?? 0} · 去重 ${st.deduped ?? 0}`,
    },
    {
      label: "待你决定",
      val: `${candidates.length} 条`,
      sub: candidates.length ? "推断或与旧记忆有差异" : "当前没有待决定事项",
    },
  ];

  return (
    <Page
      title="自动整理"
      desc={
        !status.configured ? "原始对话已经保存在本机。选择整理模型后才能批量提取长期记忆，也可以直接手动记录。"
          : status.policy.paused ? "已暂停后台整理。恢复后会从上次读到的位置继续。"
          : !status.policy.auto_extract ? "自动提取已关闭，可以手动整理。每轮结果都可以查看和撤回。"
          : "保持 Anima 运行，后台会分批整理对话。你可以核对新增记忆、处理冲突或撤回整轮结果。"
      }
      actions={
        <Button variant="outline" size="sm" onClick={() => go("settings")}>
          <Settings2 />模型与整理规则
        </Button>
      }
    >
      <MemoryProgress {...progress} />
      {/* Nightly arc panel — visual-language-v2 §7 */}
      <section className="relative overflow-hidden rounded-[18px] border bg-[#0b101b] px-6 pb-6 pt-5 text-[#e6ebf2] shadow-[inset_0_1px_0_rgba(255,255,255,.06)]">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background: "radial-gradient(640px 220px at 50% 0%, rgba(185,195,255,0.13), transparent 70%)",
          }}
        />
        <div className="relative flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className={cn(mono, "flex items-center gap-2 text-[#93a0b4]")}>
              <MoonStar className="size-3.5" style={{ color: MOON }} />
              {status.configured
                ? `整理模型：${status.extraction_model?.provider_name} · ${status.extraction_model?.model}`
                : "尚未配置整理模型"}
            </div>
            <div className="mt-1.5 text-[18px] font-light">
              {last ? `最近一次梦境：${last.summary}` : "还没有运行过梦境整理"}
            </div>
            <div className={cn(mono, "mt-1 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[#93a0b4]")}>
              <span>未整理消息：{status.unread_events} 条（{status.unread_sessions} 段对话）</span>
              <span>
                今日外发 Token：{status.today_usage.total_tokens.toLocaleString()}
                {status.policy.daily_token_budget > 0 ? ` / ${status.policy.daily_token_budget.toLocaleString()}` : "（不限额）"}
              </span>
              {status.policy.nightly_enabled && (
                <span>定时整理：每日 {String(status.policy.schedule_hour).padStart(2, "0")}:00</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {status.configured && (
              <>
                {chars.length > 0 && (
                  <Select value={charFilter} onValueChange={setCharFilter}>
                    <SelectTrigger size="sm" aria-label="整理范围" className="h-8 border-white/15 bg-white/[.05] text-[#e6ebf2]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">全部角色与对话</SelectItem>
                      {chars.map((c) => (
                        <SelectItem key={c.id} value={c.id}>只整理 {c.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={act.busy}
                  onClick={() => void togglePause(!status.policy.paused)}
                  className="h-8 border border-white/15 bg-white/[.04] text-[#e6ebf2] hover:bg-white/10 hover:text-white"
                >
                  {status.policy.paused ? <><Play />恢复自动</> : <><Pause />暂停自动</>}
                </Button>
                <Button
                  size="sm"
                  disabled={act.busy || progress.data?.running || status.unread_events === 0}
                  onClick={() => void runDream()}
                  className="h-8 bg-[#b9c3ff] text-[#080d18] hover:bg-[#cdd4ff]"
                >
                  <Sparkles />
                  {act.busy ? "正在整理对话……" : status.unread_events > 0 ? `立即整理（${status.unread_events} 条）` : "已全部整理"}
                </Button>
              </>
            )}
            {!status.configured && (
              <Button
                size="sm"
                onClick={() => go("settings")}
                className="h-8 bg-[#b9c3ff] text-[#080d18] hover:bg-[#cdd4ff]"
              >
                去配置整理模型 →
              </Button>
            )}
          </div>
        </div>

        {/* Moonlight trajectory SVG */}
        <div className="relative mt-6">
          <svg viewBox="0 0 800 68" className="hidden h-14 w-full md:block" aria-hidden>
            <path
              d="M 40 54 Q 400 -10 760 54"
              fill="none"
              stroke="rgba(185,195,255,0.28)"
              strokeWidth="1.25"
              strokeDasharray="4 4"
            />
            <path
              d="M 40 54 Q 400 -10 760 54"
              fill="none"
              stroke={MOON}
              strokeWidth="1.5"
              pathLength={1}
              className="draw"
              opacity={last ? 0.85 : 0.3}
            />
            {[100, 300, 500, 700].map((cx, i) => {
              const t = (cx - 40) / 720;
              const cy = (1 - t) * (1 - t) * 54 + 2 * (1 - t) * t * -10 + t * t * 54;
              const highlight = i === 3 && candidates.length > 0;
              return (
                <g key={i}>
                  <circle cx={cx} cy={cy} r={highlight ? 6 : 4.2} fill={highlight ? "#f0b45c" : MOON} />
                  <circle cx={cx} cy={cy} r={11} fill="none" stroke={highlight ? "#f0b45c" : MOON} strokeOpacity={0.28} />
                </g>
              );
            })}
          </svg>
          <div className="mt-1 grid grid-cols-2 gap-3 md:grid-cols-4">
            {stations.map((s, i) => (
              <div key={s.label} className="rounded-xl border border-white/10 bg-white/[.03] px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[12px] text-[#93a0b4]">
                  <span>{s.label}</span>
                  <span className="font-mono text-[10.5px] opacity-60">0{i + 1}</span>
                </div>
                <div
                  className="mt-1 font-mono text-[16px] tabular-nums"
                  style={{ color: i === 3 && candidates.length > 0 ? "#f0b45c" : "#e6ebf2" }}
                >
                  {s.val}
                </div>
                <div className="mt-0.5 truncate text-[11.5px] text-[#7f8ca3]">{s.sub}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {!status.configured && (
        <Callout tone="yellow" className="mt-4">
          尚未配置外部或本地模型。导入与手动管理记忆不受影响；配置 DeepSeek、Ollama 或任意 OpenAI 兼容接口后，即可从历史聊天自动提取记忆。
        </Callout>
      )}
      {status.policy.paused && (
        <Callout tone="yellow" className="mt-4">
          后台自动整理当前处于暂停状态。新导入的对话只排队不调用模型，你仍可随时点击上方恢复或手动整理。
        </Callout>
      )}
      <ErrorNote error={act.error} />

      {/* Only show the decision queue prominently when something actually needs the user's call */}
      {current ? (
        <>
          <H2
            right={
              candidates.length > 1 ? (
                <span className="inline-flex items-center gap-1.5 font-mono text-[12px] text-muted-foreground">
                  <Button size="sm" variant="ghost" className="h-7 px-2" disabled={safeIdx === 0} onClick={() => setIdx((v) => Math.max(0, v - 1))}>
                    <ChevronLeft />
                  </Button>
                  {safeIdx + 1} / {candidates.length}
                  <Button size="sm" variant="ghost" className="h-7 px-2" disabled={safeIdx >= candidates.length - 1} onClick={() => setIdx((v) => Math.min(candidates.length - 1, v + 1))}>
                    <ChevronRight />
                  </Button>
                </span>
              ) : (
                <span className="text-[12.5px] text-faint">冲突或低置信条目不会擅自覆写你的记忆</span>
              )
            }
          >
            需要你拍板 {candidates.length > 0 && <Tag color="yellow" className="ml-1.5">{candidates.length}</Tag>}
          </H2>
          <CandidateCard
            key={current.id}
            cand={current}
            writableNs={writableNs}
            onResolved={async () => {
              await Promise.all([load(), reload()]);
            }}
          />
        </>
      ) : (
        <div className="mt-5 rounded-2xl border bg-card/70 px-5 py-3.5 text-[13.5px] text-muted-foreground">
          一切安静：没有需要你手动审批的冲突条目。新记忆已按规则静默整理，如有误差可在下方随时整批退回。
        </div>
      )}

      {/* 历次梦境批次（可整批退回） */}
      <H2 right={<span className="text-[12.5px] text-faint">退回会撤销该轮自动新增与合并的记忆，并回退对话水位</span>}>
        历次梦境
      </H2>
      {change_sets.length === 0 ? (
        <p className="py-3 text-[13.5px] text-muted-foreground">还没有梦境整理记录。</p>
      ) : (
        <div className="flex flex-col gap-3">
          {change_sets.map((cs) => (
            <ChangeSetCard
              key={cs.id}
              cs={cs}
              onPeek={(mid) => setPeek(mid)}
              onReverted={async () => {
                await Promise.all([load(), reload()]);
              }}
            />
          ))}
        </div>
      )}
    </Page>
  );
}

function CandidateCard({
  cand,
  writableNs,
  onResolved,
}: {
  cand: Candidate;
  writableNs: { id: string; kind: string; title: string }[];
  onResolved: () => Promise<void>;
}) {
  const [content, setContent] = useState(cand.content);
  const [nsId, setNsId] = useState(cand.namespace_id);
  const [kind, setKind] = useState(cand.kind in KIND ? cand.kind : "fact");
  const [temporal, setTemporal] = useState(cand.temporal);
  const [dots, setDots] = useState(toDots(cand.importance));
  const [supersede, setSupersede] = useState(Boolean(cand.conflict_memory_id && !cand.conflict_memory?.locked));
  const act = useAction();

  const accept = async () => {
    const text = content.trim();
    if (!text) return;
    const mem = await act.run(() =>
      api.post<Memory>(`/dreaming/candidates/${cand.id}/accept`, {
        overrides: {
          content: text,
          namespace_id: nsId,
          kind,
          temporal,
          importance: fromDots(dots),
          epistemic: "user_confirmed",
        },
        supersede_conflict: supersede,
      })
    );
    if (mem) {
      toast("已确认并写入记忆库");
      await onResolved();
    }
  };

  const reject = async () => {
    const r = await act.run(() => api.post(`/dreaming/candidates/${cand.id}/reject`));
    if (r) {
      toast("已忽略这条候选记忆");
      await onResolved();
    }
  };

  return (
    <div className="rounded-[18px] border border-[#f0b45c]/35 bg-card p-5">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
        <Tag color={cand.conflict_memory ? "red" : "yellow"}>
          {cand.conflict_memory ? "与已有记忆冲突" : EPISTEMIC[cand.epistemic] ?? cand.epistemic}
        </Tag>
        <NsTag kind={cand.namespace_kind} title={cand.namespace_title} />
        <span>{realmLabel(cand.realm)}</span>
        <span className={cn(mono, "text-faint")}>置信度 {Math.round(cand.confidence * 100)}%</span>
        <span className="ml-auto text-faint">{fmtRel(cand.created_at)}</span>
      </div>

      {cand.rationale && (
        <p className="mt-2.5 text-[13px] text-muted-foreground">
          提取说明：{cand.rationale}
        </p>
      )}

      {cand.conflict_memory && (
        <Callout tone="yellow" className="mt-3">
          <div className="text-[13px]">
            <span className="text-faint">已有记忆：</span>
            <span className="text-foreground">“{cand.conflict_memory.content}”</span>
            {cand.conflict_memory.locked ? <Tag className="ml-2">已锁定</Tag> : null}
          </div>
          {!cand.conflict_memory.locked && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
              <Checkbox checked={supersede} onCheckedChange={(v) => setSupersede(Boolean(v))} />
              确认后将上面这条旧记忆标为“已过期”并由新记忆替代
            </label>
          )}
        </Callout>
      )}

      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        rows={2}
        aria-label="候选记忆内容"
        className="mt-3 w-full resize-none rounded-xl border bg-background/60 px-3.5 py-2.5 text-[16px] leading-relaxed outline-none focus:border-primary/60"
      />

      <div className="mt-3 flex flex-wrap items-center gap-3 text-[13px]">
        <span className="flex items-center gap-1.5 text-muted-foreground">
          空间
          <Select value={nsId} onValueChange={setNsId}>
            <SelectTrigger size="sm" className="h-8 w-auto gap-1.5"><SelectValue /></SelectTrigger>
            <SelectContent>
              {writableNs.map((n) => (
                <SelectItem key={n.id} value={n.id}>{n.title} · {NS_KIND[n.kind]}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          类型
          <Select value={kind} onValueChange={setKind}>
            <SelectTrigger size="sm" className="h-8 w-auto gap-1.5"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(KIND).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          状态
          <Select value={temporal} onValueChange={setTemporal}>
            <SelectTrigger size="sm" className="h-8 w-auto gap-1.5"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(TEMPORAL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
            </SelectContent>
          </Select>
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground">
          重要度 <ImportanceEdit value={dots} onChange={setDots} disabled={act.busy} />
        </span>
      </div>

      {cand.source_events.length > 0 && (
        <div className="mt-3.5 rounded-xl border bg-muted/40 px-3.5 py-2.5 text-[12.5px]">
          <div className="mb-1 text-faint">原始对话依据</div>
          <ul className="space-y-1">
            {cand.source_events.map((ev) => (
              <li key={ev.id} className="text-muted-foreground">
                <span className="font-medium text-foreground">
                  {ev.role === "user" ? "我" : cand.character_name ?? "角色"}：
                </span>
                {ev.content}
              </li>
            ))}
          </ul>
        </div>
      )}

      <ErrorNote error={act.error} />

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={act.busy || !content.trim()} onClick={() => void accept()}>
          <Check />确认入库
        </Button>
        <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reject()}>
          <X />忽略丢弃
        </Button>
      </div>
    </div>
  );
}

function ChangeSetCard({
  cs,
  onPeek,
  onReverted,
}: {
  cs: ChangeSet;
  onPeek: (memoryId: string) => void;
  onReverted: () => Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const act = useAction();

  const revert = async () => {
    const r = await act.run(() =>
      api.post<{ deleted_memories: number; restored_memories: number; reverted_candidates: number; skipped_user_modified: number }>(
        `/dreaming/changesets/${cs.id}/revert`
      )
    );
    if (r) {
      toast(
        `已退回：撤回新增 ${r.deleted_memories} 条、恢复合并 ${r.restored_memories} 条` +
          (r.skipped_user_modified ? `（保留你手动修改过的 ${r.skipped_user_modified} 条）` : "")
      );
      setConfirm(false);
      await onReverted();
    }
  };

  const items = cs.items ?? [];
  const totalTok = (cs.stats.tokens_in ?? 0) + (cs.stats.tokens_out ?? 0);

  return (
    <div className={cn("rounded-2xl border bg-card px-5 py-4", cs.reverted_at && "opacity-65")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[14.5px]">
            <span>{cs.summary}</span>
            {cs.reverted_at && <Tag>已整批退回</Tag>}
          </div>
          <div className={cn(mono, "mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[11.5px] text-muted-foreground")}>
            <span>{fmtTime(cs.created_at)}</span>
            {totalTok > 0 && <span>消耗 {totalTok.toLocaleString()} tokens</span>}
            {cs.stats.stopped_reason && <span className="text-[#d9a441]">{cs.stats.stopped_reason}</span>}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <Button size="sm" variant="ghost" className="h-7 text-[12.5px]" onClick={() => setOpen(!open)}>
              明细（{items.length}）<ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
            </Button>
          )}
          {!cs.reverted_at && !confirm && (
            <Button size="sm" variant="ghost" className="h-7 text-destructive hover:text-destructive" onClick={() => setConfirm(true)}>
              <RotateCcw />整批退回
            </Button>
          )}
          {confirm && (
            <span className="inline-flex items-center gap-1.5 text-[12.5px]">
              确认退回本轮整理？
              <Button size="sm" variant="destructive" className="h-7" disabled={act.busy} onClick={() => void revert()}>
                确定
              </Button>
              <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirm(false)}>
                取消
              </Button>
            </span>
          )}
        </div>
      </div>
      <ErrorNote error={act.error} />

      {open && items.length > 0 && (
        <ul className="mt-3 border-t pt-2.5 text-[13px]">
          {items.map((it) => {
            const label =
              it.action === "create_memory"
                ? "自动新增"
                : it.action === "merge_memory"
                  ? "合并补充"
                  : "转入待决定";
            const color = it.action === "create_memory" ? "green" : it.action === "merge_memory" ? "blue" : "yellow";
            const clickable = !cs.reverted_at && (it.action === "create_memory" || it.action === "merge_memory");
            return (
              <li key={it.id} className="flex flex-wrap items-baseline gap-2 border-b py-2 last:border-0">
                <Tag color={color}>{label}</Tag>
                {it.detail.kind && <span className="text-faint">{kindLabel(it.detail.kind)}</span>}
                {clickable ? (
                  <button onClick={() => onPeek(it.target_id)} className="min-w-0 flex-1 text-left hover:text-primary hover:underline">
                    {it.detail.content ?? it.target_id}
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 text-muted-foreground">{it.detail.content ?? it.target_id}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
