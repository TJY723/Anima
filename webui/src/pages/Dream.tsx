import { useEffect, useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Pause, Play, RotateCcw, Sparkles, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Candidate, type ChangeSet, type DreamDashboard, type DreamRunResult, type Memory } from "../api";
import { useProgress } from "../components/MemoryProgress";
import { useApp } from "../store";
import { Block, Callout, ErrorNote, H2, Loading, NsTag, Page, Tag, useAction } from "../bits";
import { EPISTEMIC, KIND, NS_KIND, TEMPORAL, fmtRel, fmtTime, fromDots, kindLabel, realmLabel, toDots } from "../labels";
import { ImportanceEdit } from "./Peek";
import { asYou } from "../lib/personal";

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

  if (!dash) return <Page title="自动整理"><Loading /><ErrorNote error={act.error} /></Page>;

  const { status, candidates, change_sets } = dash;
  const safeIdx = candidates.length ? Math.min(idx, candidates.length - 1) : 0;
  const current = candidates[safeIdx] ?? null;
  const writableNs = namespaces.filter((n) => n.kind in NS_KIND);

  const { policy } = status;
  const model = status.extraction_model;
  const waiting = status.unread_events > 0;
  const state = !status.configured ? "还没有选择整理模型"
    : act.busy || progress.data?.running ? "正在整理对话"
    : policy.paused ? "后台整理已暂停"
    : waiting ? "有 " + status.unread_events.toLocaleString() + " 条消息等待整理"
    : "对话都已整理";
  const explain = !status.configured ? "聊天原文已经保存在本机。选一个模型后，Anima 会从里面整理出长期记忆。你也可以一直手动记录。"
    : policy.paused ? "新的对话会先排队，恢复后从上次的位置继续。"
    : !policy.auto_extract ? "自动整理已关闭，需要时可以手动开始。"
    : "Anima 运行时会分批阅读对话。每次整理都能查看，也能整批撤回。";
  const total = progress.data?.total ?? 0, read = total - (progress.data?.remaining ?? 0);
  const today = status.today_usage.total_tokens.toLocaleString() +
    (policy.daily_token_budget > 0 ? " / " + policy.daily_token_budget.toLocaleString() : "");

  return (
    <Page title="自动整理">
      <section className="panel organise" aria-label="整理状态">
        <div className="organise-head">
          <div>
            <h2 role="status">{state}</h2>
            <p>{explain}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!status.configured ? <Button onClick={() => go("settings")}>选择整理模型<ChevronRight /></Button> : <>
              {chars.length > 0 && waiting && <Select value={charFilter} onValueChange={setCharFilter}>
                <SelectTrigger aria-label="整理范围" className="bg-card"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">全部对话</SelectItem>
                  {chars.map(c => <SelectItem key={c.id} value={c.id}>只整理{c.name}</SelectItem>)}
                </SelectContent>
              </Select>}
              {waiting && <Button disabled={act.busy || progress.data?.running} onClick={() => void runDream()}><Sparkles />{act.busy ? "正在整理…" : "立即整理"}</Button>}
              <Button variant="ghost" disabled={act.busy} onClick={() => void togglePause(!policy.paused)}>
                {policy.paused ? <><Play />恢复自动整理</> : <><Pause />暂停</>}
              </Button>
            </>}
          </div>
        </div>
        {total > 0 && <div className="organise-meter">
          <progress value={read} max={total} aria-label="已整理的消息" />
          <span>已读 {read.toLocaleString()} / {total.toLocaleString()} 条消息</span>
        </div>}
        <dl className="stat-row">
          <div><dt>长期记忆</dt><dd>{(progress.data?.memories ?? 0).toLocaleString()}</dd></div>
          <div data-alert={candidates.length || undefined}><dt>等你决定</dt><dd>{candidates.length}</dd></div>
          {model && <div className="organise-model"><dt>整理模型</dt><dd>{model.provider_name} · {model.model}</dd></div>}
          {status.configured && <div className="organise-model"><dt>今天用量</dt><dd>{today} Token</dd></div>}
          <a className="text-link" href="#/settings/rules">整理规则<ChevronRight /></a>
        </dl>
        {progress.error && <p role="alert" className="mt-3 text-sm text-destructive">{progress.error} · 正在重连</p>}
      </section>
      <ErrorNote error={act.error} />

      {/* Only show the decision queue prominently when something actually needs the user's call */}
      {current ? (
        <>
          <H2
            right={
              candidates.length > 1 ? (
                <span className="inline-flex items-center gap-1.5 text-[13.5px] text-muted-foreground">
                  <Button size="sm" variant="ghost" aria-label="上一条" disabled={safeIdx === 0} onClick={() => setIdx((v) => Math.max(0, v - 1))}>
                    <ChevronLeft />
                  </Button>
                  {safeIdx + 1} / {candidates.length}
                  <Button size="sm" variant="ghost" aria-label="下一条" disabled={safeIdx >= candidates.length - 1} onClick={() => setIdx((v) => Math.min(candidates.length - 1, v + 1))}>
                    <ChevronRight />
                  </Button>
                </span>
              ) : (
                <span className="text-[12.5px] text-faint">有冲突或不确定的内容，不会自动改动你的记忆</span>
              )
            }
          >
            等你决定 {candidates.length > 0 && <Tag color="yellow" className="ml-1.5">{candidates.length}</Tag>}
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
        <Block title="等你决定"><p className="empty-line">没有需要确认的内容。整理结果有误时，可以在下面整批撤回。</p></Block>
      )}

      <H2>整理记录</H2>
      {change_sets.length === 0 ? (
        <p className="empty-line">还没有整理过。</p>
      ) : (
        <div className="divide-y">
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
      toast("已保存为记忆");
      await onResolved();
    }
  };

  const reject = async () => {
    const r = await act.run(() => api.post(`/dreaming/candidates/${cand.id}/reject`));
    if (r) {
      toast("已忽略");
      await onResolved();
    }
  };

  return (
    <div className="rounded-[18px] border p-5">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted-foreground">
        <Tag color={cand.conflict_memory ? "red" : "yellow"}>
          {cand.conflict_memory ? "与已有记忆冲突" : EPISTEMIC[cand.epistemic] ?? cand.epistemic}
        </Tag>
        <NsTag kind={cand.namespace_kind} title={cand.namespace_title} />
        <span>{realmLabel(cand.realm)}</span>
        <span>把握 {Math.round(cand.confidence * 100)}%</span>
        <span className="ml-auto text-faint">{fmtRel(cand.created_at)}</span>
      </div>

      {cand.rationale && (
        <p className="mt-2.5 text-[13px] text-muted-foreground">
          {asYou(cand.rationale)}
        </p>
      )}

      {cand.conflict_memory && (
        <Callout tone="yellow" className="mt-3">
          <div className="text-[13px]">
            <span className="text-faint">已有记忆：</span>
            <span className="text-foreground">“{asYou(cand.conflict_memory.content)}”</span>
            {cand.conflict_memory.locked ? <Tag className="ml-2">已锁定</Tag> : null}
          </div>
          {!cand.conflict_memory.locked && (
            <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-[13px] text-foreground">
              <Checkbox checked={supersede} onCheckedChange={(v) => setSupersede(Boolean(v))} />
              用新的替换旧的，旧记忆标为“已过期”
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
        <div className="mt-3.5 rounded-xl bg-muted px-4 py-3 text-[14px]">
          <div className="mb-1 text-faint">来自这段对话</div>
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
          <Check />保存为记忆
        </Button>
        <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reject()}>
          <X />忽略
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
        `已撤回：移除新增 ${r.deleted_memories} 条、恢复合并 ${r.restored_memories} 条` +
          (r.skipped_user_modified ? `（保留你手动修改过的 ${r.skipped_user_modified} 条）` : "")
      );
      setConfirm(false);
      await onReverted();
    }
  };

  const items = cs.items ?? [];
  const totalTok = (cs.stats.tokens_in ?? 0) + (cs.stats.tokens_out ?? 0);

  return (
    <div className={cn("py-4", cs.reverted_at && "opacity-65")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[14.5px]">
            <span>{cs.summary}</span>
            {cs.reverted_at && <Tag>已撤回</Tag>}
          </div>
          <div className={"mt-0.5 flex flex-wrap gap-x-4 text-[13px] text-muted-foreground"}>
            <span>{fmtTime(cs.created_at)}</span>
            {totalTok > 0 && <span>用了 {totalTok.toLocaleString()} Token</span>}
            {cs.stats.stopped_reason && <span className="text-foreground">{cs.stats.stopped_reason}</span>}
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
              <RotateCcw />撤回这批
            </Button>
          )}
          {confirm && (
            <span className="inline-flex items-center gap-1.5 text-[12.5px]">
              撤回这批整理？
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
                ? "新增"
                : it.action === "merge_memory"
                  ? "合并"
                  : "等你决定";
            const color = it.action === "create_memory" ? "green" : it.action === "merge_memory" ? "blue" : "yellow";
            const clickable = !cs.reverted_at && (it.action === "create_memory" || it.action === "merge_memory");
            return (
              <li key={it.id} className="flex flex-wrap items-baseline gap-2 border-b py-2 last:border-0">
                <Tag color={color}>{label}</Tag>
                {it.detail.kind && <span className="text-faint">{kindLabel(it.detail.kind)}</span>}
                {clickable ? (
                  <button onClick={() => onPeek(it.target_id)} className="min-w-0 flex-1 text-left hover:text-primary hover:underline">
                    {asYou(it.detail.content ?? it.target_id)}
                  </button>
                ) : (
                  <span className="min-w-0 flex-1 text-muted-foreground">{asYou(it.detail.content ?? it.target_id)}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
