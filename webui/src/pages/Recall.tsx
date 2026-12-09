import { useState } from "react";
import { BookOpen, Brain, CornerDownLeft, EyeOff, History, Moon, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Memory, type RecallResponse } from "../api";
import { useApp } from "../store";
import { Callout, ErrorNote, H2, Kbd, NsTag, Page, Tag, mono, useAction } from "../bits";
import { EPISTEMIC, TEMPORAL, fmtTime, kindLabel, platformLabel } from "../labels";

type Result = { who: string; data: RecallResponse; blocked: Memory[] };

export default function Recall() {
  const { chars, agents, overview, nsById, setPeek, go } = useApp();
  const [who, setWho] = useState<string>(chars[0]?.id ?? agents[0]?.id ?? overview.owner_id);
  const [mode, setMode] = useState<"eco" | "deep">("eco");
  const [q, setQ] = useState("");
  const [k, setK] = useState("6");
  const [res, setRes] = useState<Result | null>(null);
  const act = useAction();
  const isOwner = who === overview.owner_id;
  const name = (id: string) =>
    chars.find((c) => c.id === id)?.name ?? agents.find((a) => a.id === id)?.name ?? "我";

  const run = async () => {
    const text = q.trim();
    if (!text) return;
    const r = await act.run(async () => {
      const data = await api.post<RecallResponse>("/recall", {
        as_principal_id: who,
        query: text,
        mode,
        limit: +k,
        include_knowledge: true,
        include_history: true,
      });
      let blocked: Memory[] = [];
      if (!isOwner) {
        const all = await api.post<RecallResponse>("/recall", {
          as_principal_id: overview.owner_id,
          query: text,
          mode: "deep",
          limit: 20,
          include_knowledge: false,
          include_history: false,
        });
        const can = new Set(data.readable_namespaces);
        blocked = all.hits.filter((h) => !can.has(h.namespace_id)).slice(0, 8);
      }
      return { who, data, blocked };
    });
    if (r) setRes(r);
  };

  return (
    <Page
      wide
      title="双模召回对比测试"
      desc="对比「节能模式」（短上下文 ≤750 tokens，纯本地毫秒检索，不打扰沉睡记忆）与「深度思考模式」（长上下文 ≤3200 tokens，语义向量 + 重排 + 沉睡记忆唤醒 + 跨群历史原文），并验证不同灵魂间的隔离边界。"
    >
      <div className="rounded-2xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-[13.5px]">
          <span className="text-muted-foreground">以</span>
          <Select value={who} onValueChange={(v) => { setWho(v); setRes(null); }}>
            <SelectTrigger size="sm" aria-label="以谁的视角" className="h-7 w-auto gap-1.5 border-none bg-[var(--hover)] px-2 shadow-none"><SelectValue /></SelectTrigger>
            <SelectContent>
              {chars.map((x) => <SelectItem key={x.id} value={x.id}>角色 · {x.name}</SelectItem>)}
              {agents.map((a) => <SelectItem key={a.id} value={a.id}>工具 · {a.name}</SelectItem>)}
              <SelectItem value={overview.owner_id}>我（全部空间与资料馆）</SelectItem>
            </SelectContent>
          </Select>

          <span className="text-muted-foreground">运行模式</span>
          <div className="inline-flex rounded-full border p-0.5 text-[12px]">
            <button
              type="button"
              onClick={() => setMode("eco")}
              className={cn("flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-colors", mode === "eco" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
            >
              <Zap className="size-3" />节能（短上下文）
            </button>
            <button
              type="button"
              onClick={() => setMode("deep")}
              className={cn("flex items-center gap-1 rounded-full px-2.5 py-0.5 transition-colors", mode === "deep" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              <Brain className="size-3" />深度思考（长上下文）
            </button>
          </div>

          <span className="ml-auto flex items-center gap-1.5 text-muted-foreground">
            上限
            <Select value={k} onValueChange={setK}>
              <SelectTrigger size="sm" aria-label="最多召回条数" className="h-7 w-auto border-none bg-[var(--hover)] px-2 shadow-none"><SelectValue /></SelectTrigger>
              <SelectContent>{["4", "6", "10", "20"].map((x) => <SelectItem key={x} value={x}>{x} 条</SelectItem>)}</SelectContent>
            </Select>
          </span>
        </div>

        <textarea
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void run(); } }}
          rows={2}
          placeholder="问一个问题或输入关键词（可跨长期记忆、知识库文档与历史对话原文联合召回）……"
          aria-label="测试用的话"
          className="block w-full resize-none bg-transparent px-4 py-3 text-[17px] outline-none placeholder:text-faint"
        />
        <div className="flex flex-wrap items-center gap-2 px-3 pb-3">
          <span className="text-[12px] text-faint">
            {mode === "eco" ? "节能模式：≤750 tokens 短上下文，纯本地 FTS5 毫秒响应，跳过沉睡记忆" : "深度思考模式：≤3200 tokens 长上下文，向量 + 重排 + 沉睡记忆唤醒 + 跨群历史原文"}
          </span>
          <span className="ml-auto hidden text-[12.5px] text-faint sm:inline"><Kbd>Ctrl</Kbd> + <Kbd>Enter</Kbd></span>
          <Button size="sm" disabled={!q.trim() || act.busy} onClick={() => void run()}>
            <CornerDownLeft />{act.busy ? "检索中……" : mode === "deep" ? "深度思考检索" : "节能快速检索"}
          </Button>
        </div>
      </div>

      <ErrorNote error={act.error} />

      {res && (
        <>
          {/* Meta strip */}
          <div className={cn(mono, "mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted-foreground")}>
            <span>模式：<b className="text-foreground">{res.data.meta.runtime_mode === "deep" ? "深度思考模式" : "节能模式"}</b></span>
            {res.data.compiled_context && (
              <span>上下文：<b className="text-foreground">{res.data.compiled_context.estimated_tokens}</b> / {res.data.compiled_context.budget_tokens} tokens</span>
            )}
            <span>耗时 <b className="text-foreground">{res.data.meta.latency_ms} ms</b></span>
            <span>语义向量：{res.data.meta.embedding_used ? `已启用（${res.data.meta.embedding_model}）` : "未启用"}</span>
            <span>重排序：{res.data.meta.rerank_used ? `已启用（${res.data.meta.rerank_model}）` : "未启用"}</span>
            {(res.data.meta.woken_count ?? 0) > 0 && (
              <span className="inline-flex items-center gap-1 text-primary"><Moon className="size-3" />深度唤醒 {res.data.meta.woken_count} 条沉睡记忆</span>
            )}
          </div>
          {res.data.meta.notes.map((n) => (
            <Callout key={n} tone="yellow" className="mt-2">{n}</Callout>
          ))}

          {/* L1: Summaries */}
          {(res.data.summaries.global?.summary || res.data.summaries.own?.summary) && (
            <section className="mt-5 rounded-2xl border bg-card/75 px-5 py-3.5 text-[13.5px]">
              <div className="text-[12px] text-faint">L1 · 背景摘要（常驻带入）</div>
              {res.data.summaries.global?.summary && (
                <p className="mt-1.5 text-foreground"><span className="text-muted-foreground">关于我：</span>{res.data.summaries.global.summary}</p>
              )}
              {res.data.summaries.own?.summary && (
                <p className="mt-1 text-foreground"><span className="text-muted-foreground">{name(res.who)}：</span>{res.data.summaries.own.summary}</p>
              )}
            </section>
          )}

          {/* L2: Memories */}
          <H2 right={<span className="text-[12.5px] text-faint">可读 {res.data.readable_namespaces.length} 个空间</span>}>
            长期记忆 · {res.data.memories.length} 条
          </H2>
          {res.data.memories.length ? (
            <ol className="flex flex-col">
              {res.data.memories.map((h, i) => {
                const e = h.explanation as Record<string, number | string> | undefined;
                return (
                  <li key={h.id} className="flex gap-4 border-b py-3 last:border-0">
                    <span className="w-5 pt-0.5 text-right text-[13px] tabular-nums text-faint">{i + 1}</span>
                    <div className="min-w-0 flex-1">
                      <button onClick={() => setPeek(h.id)} className="text-left text-[15.5px] leading-relaxed decoration-border underline-offset-4 hover:underline">{h.content}</button>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[12px] text-muted-foreground">
                        <NsTag kind={h.namespace_kind ?? ""} title={h.namespace_title} />
                        <span>{platformLabel(h.source_platform)}</span>
                        <span>· {kindLabel(h.kind)}</span>
                        <span>· {TEMPORAL[h.temporal] ?? h.temporal}</span>
                        {(h.epistemic === "ai_inferred" || h.epistemic === "speculative") && <Tag color="yellow">{EPISTEMIC[h.epistemic]}</Tag>}
                        {e?.semantic_similarity != null && <Tag color="blue">语义 {e.semantic_similarity}</Tag>}
                        {e?.rerank_score != null && <Tag color="green">重排 {e.rerank_score}</Tag>}
                      </div>
                    </div>
                    <div className="w-[82px] shrink-0 pt-1 text-right font-mono text-[12px] tabular-nums text-muted-foreground">{(h.score ?? 0).toFixed(3)}</div>
                  </li>
                );
              })}
            </ol>
          ) : <p className="py-3 text-[13.5px] text-muted-foreground">没有命中长期记忆。</p>}

          {/* L3: Knowledge Base */}
          <H2 right={<span className="text-[12.5px] text-faint">已授权 {res.data.readable_collections.length} 个文集</span>}>
            <span className="inline-flex items-center gap-2"><BookOpen className="size-4 text-muted-foreground" />知识库段落 · {res.data.knowledge.length} 条</span>
          </H2>
          {res.data.knowledge.length ? (
            <ul className="flex flex-col gap-2.5">
              {res.data.knowledge.map((kHit) => (
                <li key={kHit.id} className="rounded-xl border bg-card px-4 py-3 text-[13.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-faint">
                    <span>{kHit.collection_title} · <b className="font-medium text-foreground">{kHit.document_title}</b></span>
                    <span className="font-mono tabular-nums">
                      得分 {kHit.score.toFixed(3)}
                      {kHit.semantic_score ? ` · 语义 ${kHit.semantic_score.toFixed(2)}` : ""}
                      {kHit.rerank_score != null ? ` · 重排 ${kHit.rerank_score.toFixed(2)}` : ""}
                    </span>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-muted-foreground">{kHit.content}</p>
                </li>
              ))}
            </ul>
          ) : <p className="py-3 text-[13.5px] text-muted-foreground">没有命中授权知识库文档。</p>}

          {/* L4: Cross-Conversation History */}
          <H2 right={<span className="text-[12.5px] text-faint">即使尚未提炼为正式记忆，也可直接引用原话语境</span>}>
            <span className="inline-flex items-center gap-2"><History className="size-4 text-muted-foreground" />跨对话历史片段 · {res.data.history.length} 段</span>
          </H2>
          {res.data.history.length ? (
            <ul className="flex flex-col gap-2.5">
              {res.data.history.map((h) => (
                <li key={h.event_id} className="rounded-xl border bg-card px-4 py-3 text-[13.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-faint">
                    <span>{h.session_title} · {platformLabel(h.source_platform)} · {fmtTime(h.occurred_at)}</span>
                    <button onClick={() => go(`timeline/${h.session_id}`)} className="text-primary hover:underline">展开整段对话 →</button>
                  </div>
                  <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-muted-foreground">{h.snippet}</p>
                </li>
              ))}
            </ul>
          ) : <p className="py-3 text-[13.5px] text-muted-foreground">没有命中可访问的历史对话原话。</p>}

          {/* Permission isolation proof */}
          {res.who !== overview.owner_id && (
            <>
              <H2 right={<span className="text-[12.5px] text-faint">相关，但 {name(res.who)} 没有读取权限</span>}>
                <span className="flex items-center gap-2"><EyeOff className="size-4 text-muted-foreground" />被权限挡在外面 · {res.blocked.length} 条</span>
              </H2>
              {res.blocked.length ? (
                <ul>
                  {res.blocked.map((h) => (
                    <li key={h.id} className="flex flex-col gap-1 border-b py-2.5 last:border-0 sm:flex-row sm:items-center sm:gap-4">
                      <button onClick={() => setPeek(h.id)} className="min-w-0 flex-1 truncate text-left text-muted-foreground hover:text-foreground">{h.content}</button>
                      <span className="shrink-0 text-[13px]">在“{nsById.get(h.namespace_id)?.title ?? h.namespace_title}”里</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="py-2 text-[13.5px] text-muted-foreground">没有。</p>}
            </>
          )}
        </>
      )}
    </Page>
  );
}
