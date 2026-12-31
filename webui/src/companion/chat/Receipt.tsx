import { ownWords } from "../../lib/pictures";
import { useState } from "react";
import { ChevronLeft, ChevronRight, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import type { Audience, SoulProfile } from "../../api";
import { ErrorNote } from "../../bits";
import { fmtTime, platformLabel } from "../../labels";
import { modelDestinations, type RecallMode } from "../../lib/playground";
import { among, leftOut, mended, recalledIn, retrySource, type RetrySource, type Turn, type UndoEdit } from "../../lib/talk";
import { LEVEL } from "../../lib/time";
import { asYou } from "../../lib/personal";
import { useApp } from "../../store";
import { MemoryWords } from "../RawWords";
import { checkWords } from "../../lib/handoff";
import { Along, Fix } from "./Ground";

export const PLACES: Record<Audience, { label: string; line: string }> = {
  dm: { label: "私聊", line: "你和 TA 单独说话，可以提起只有你们知道的事。" },
  group: { label: "群聊", line: "看看 TA 在群里会怎么说。只用可以分享的回忆，不保存。" },
  public: { label: "公开场合", line: "看看 TA 面对陌生人会怎么说。只用公开的回忆，不保存。" },
};
export const WAYS: Record<RecallMode, { label: string; line: string }> = {
  auto: { label: "自动", line: "平时快速想，问到往事时再仔细想。" },
  eco: { label: "快速想", line: "只看最相关的几件事，用量最少。" },
  deep: { label: "仔细想", line: "连快要淡忘的事和以前的聊天一起翻，用量更多。" },
};

function Pick<T extends string>({ label, value, of, change, busy }: {
  label: string; value: T; of: Record<T, { label: string; line: string }>; change: (v: T) => void; busy: boolean;
}) {
  return <div className="receipt-pick">
    <h3>{label}</h3>
    <div className="chips" role="group" aria-label={label}>
      {(Object.keys(of) as T[]).map(k => <button type="button" key={k} disabled={busy} aria-pressed={k === value} onClick={() => change(k)}>{of[k].label}</button>)}
    </div>
    <p>{of[value].line}</p>
  </div>;
}

/* The question opens at the very end of a long drawer. */
const asked = (el: HTMLElement | null) => el?.scrollIntoView({ block: "nearest" });

/* What one answer rested on, in ordinary words first and in full underneath. */
export function Receipt({ soul, turns, chosen, choose, close, audience, setAudience, mode, setMode, targets, busy, withdraw, again, change }: {
  soul: SoulProfile; turns: Turn[]; chosen?: string; choose: (key: string) => void; close: () => void;
  audience: Audience; setAudience: (a: Audience) => void; mode: RecallMode; setMode: (m: RecallMode) => void;
  targets: ReturnType<typeof modelDestinations>; busy: boolean; withdraw: (turn: Turn) => Promise<string | undefined>;
  again?: { key: string; go: (source?: RetrySource, undo?: UndoEdit) => void }; change: (each: (turn: Turn) => Turn) => void;
}) {
  const { setPeek } = useApp();
  const [words, setWords] = useState("");
  const [fixing, fix] = useState("");
  const [omitting, omit] = useState<RetrySource>();
  const [asking, ask] = useState("");
  const [problem, setProblem] = useState("");
  const [taking, take] = useState(false);
  const at = Math.max(0, chosen ? turns.findIndex(t => t.key === chosen) : turns.length - 1);
  const turn = turns[at];
  const step = (by: number) => { setProblem(""); ask(""); fix(""); setWords(""); omit(undefined); choose(turns[at + by].key); };
  const r = turn?.result;
  const items = turn ? recalledIn(turn) : [];
  const missed = r ? leftOut(r) : [];
  const has = (id: string) => new Set(r?.compiled_context.sections.find(s => s.id === id)?.refs ?? []);
  const chats = r?.history.filter(h => has("history").has(h.event_id)) ?? [];
  const papers = r?.knowledge.filter(k => has("knowledge").has(k.id)) ?? [];
  const call = turn?.receipt;
  const checked = checkWords(r?.evidence_check);
  const retry = again?.key === turn?.key ? again : undefined;
  const remarks = r?.meta.notes.filter(n => !/沉睡的记忆|私密内容|只展示记忆检查/.test(n)) ?? [];
  return <Sheet open onOpenChange={open => { if (!open) close(); }}>
    <SheetContent className="receipt w-full gap-0 overflow-y-auto p-0 sm:max-w-[460px]" onOpenAutoFocus={e => e.preventDefault()}>
      <header>
        <SheetTitle>这句话的依据</SheetTitle>
        <SheetDescription>{among(soul.name).trimStart()}回这句话时真正用到的东西。哪条不对，就在这里改。</SheetDescription>
      </header>
      {turn ? <>
        <section className="receipt-turn">
          <div>
            <blockquote>{ownWords(turn.said, turn.shots) || (turn.shots?.length ? "（图片）" : turn.reply)}</blockquote>
            <p>{fmtTime(turn.at)}{turn.state === "look" ? "，只是看看" : turn.saved ? "" : "，没有保存"}</p>
          </div>
          <nav aria-label="换一轮对话">
            <button type="button" className="quiet-icon" disabled={!at} onClick={() => step(-1)} aria-label="上一轮"><ChevronLeft/></button>
            <button type="button" className="quiet-icon" disabled={at >= turns.length - 1} onClick={() => step(1)} aria-label="下一轮"><ChevronRight/></button>
          </nav>
        </section>
        {turn.continuity && <Along key={turn.key} soul={soul.id} from={turn.continuity} answer={turn.answer}
          cleared={() => { const gone = turn.continuity!.item_id; change(t => t.continuity?.item_id === gone ? { ...t, continuity: undefined } : t); }}/>}
        <section>
          <h3>{items.length ? "想起了 " + items.length + " 件事" : "长期记忆"}</h3>
          {items.length > 0 && <ul className="receipt-list">{items.map(m => <li key={m.id}>
            <button type="button" className="receipt-memory" onClick={() => setPeek(m.id)}>{asYou(m.content)}</button>
            {m.corrected && fixing !== m.id && <p className="mended">这条后来改过。TA 说这句话时，记的还是原来的。</p>}
            <p>{LEVEL[m.level]}<button type="button" className="text-link" aria-expanded={words === m.id} onClick={() => setWords(words === m.id ? "" : m.id)}>
              {words === m.id ? "收起原话" : "看原话"}</button>
              {fixing !== m.id && <button type="button" className="text-link" onClick={() => { omit(undefined); fix(m.id); }}>改正</button>}
              {!fixing && retry && audience === "dm" && retrySource(turn, m.id) &&
                <button type="button" className="text-link" aria-expanded={omitting?.memory_id === m.id} onClick={() => omit(retrySource(turn, m.id))}>这次不用</button>}</p>
            {retry && omitting?.answer_id === turn.answer && omitting?.memory_id === m.id && <div className="fix" ref={asked}>
              <p>用原问题和这份依据里其余可读的记忆重答。不会带上旧对话、摘要或其他资料。这条记忆会保留。再次调用模型可能产生费用。</p>
              <div><Button size="sm" onClick={() => retry.go(omitting)}>不用这条，重新回答</Button>
                <Button size="sm" variant="ghost" onClick={() => omit(undefined)}>算了</Button></div>
            </div>}
            {fixing === m.id && <Fix key={m.id} soul={soul} id={m.id} close={() => fix("")} saved={now => change(mended(now))}
              again={retry ? undo => retry.go(undefined, undo) : undefined}/>}
            {words === m.id && <MemoryWords id={m.id}/>}
          </li>)}</ul>}
          {!items.length && <p>{call?.gone ? "当时想起的 " + call.gone + " 件事，后来都删掉了。" : turn.saved && !r && !call ? "这一轮没有留下依据。" : "这句话没有牵出以前的事。"}</p>}
          {items.length > 0 && !!call?.gone && <p>还有 {call.gone} 件，后来删掉了。</p>}
          {(chats.length > 0 || papers.length > 0) && <details className="more"><summary>还参考了{[chats.length && " " + chats.length + " 段以前的聊天", papers.length && " " + papers.length + " 段资料"].filter(Boolean).join("和")}</summary>
            {chats.map(h => <blockquote key={h.event_id}><small>{platformLabel(h.source_platform)}，{fmtTime(h.occurred_at)}</small>{h.snippet}</blockquote>)}
            {papers.map(k => <blockquote key={k.id}><small>{k.document_title}</small>{k.content}</blockquote>)}
          </details>}
        </section>
        {checked && <section>
          <h3>说之前核对过吗</h3>
          <p>{checked}</p>
        </section>}
        {r && <section>
          <h3>没有带上的</h3>
          {missed.length ? <ul className="receipt-missed">{missed.map(l => <li key={l}>{l}</li>)}</ul> : <p>没有需要略过的。</p>}
        </section>}
      </> : <section><p>还没有说过话。说一句之后，这里会写明 TA 凭什么这么说。</p></section>}
      <section>
        <Pick label="场合" value={audience} of={PLACES} change={setAudience} busy={busy}/>
        <Pick label="怎么想" value={mode} of={WAYS} change={setMode} busy={busy}/>
      </section>
      {(call || r || targets.length > 0) && <section>
        <h3>用量与完整内容</h3>
        <dl>
          {call && <><div><dt>回复的模型</dt><dd>{call.provider} / {call.model}</dd></div>
            {call.tokens_in !== null && <div><dt>用量</dt><dd>读入 {call.tokens_in}，写出 {call.tokens_out ?? 0} tokens</dd></div>}
            {call.duration_ms !== null && <div><dt>等了</dt><dd>{(call.duration_ms / 1000).toFixed(1)} 秒</dd></div>}</>}
          {r && <div><dt>这次怎么想</dt><dd>{r.runtime_mode === "deep" ? "仔细想" : "快速想"}{r.decision.auto_escalated && "（问到了往事）"}</dd></div>}
        </dl>
        {remarks.map(n => <p key={n}>{n}</p>)}
        {targets.length > 0 && <details className="more"><summary>话会发给谁</summary>
          {targets.map(t => <p key={t.role}>{t.role}：{t.name} / {t.model}，{t.url}</p>)}</details>}
        {r && <details className="more"><summary>交给模型的全部参考</summary><pre>{r.compiled_context.text || "这次没有带上任何参考。"}</pre></details>}
        {turn && !r && call && <p>完整的参考内容只在当时显示，不会保存。</p>}
      </section>}
      {turn?.saved && turn.state !== "waiting" && (turn.mine || turn.answer) && <section>
        {asking !== turn.key ? <button type="button" className="text-link receipt-take" onClick={() => ask(turn.key)}><Undo2/>收回这一轮</button> : <>
          <h3>收回这一轮？</h3>
          <p>这几句原话会从 Anima 里删掉，只由它们得出的记忆会移到回收站。已经发给模型的内容收不回来。</p>
          <ErrorNote error={problem}/>
          <div className="receipt-ask" ref={asked}>
            <Button size="sm" variant="outline" disabled={taking} onClick={() => ask("")}>留着</Button>
            <Button size="sm" variant="destructive" disabled={taking} onClick={() => {
              take(true); setProblem("");
              void withdraw(turn).then(p => { take(false); setProblem(p ?? ""); if (!p) ask(""); });
            }}>收回</Button>
          </div>
        </>}
      </section>}
    </SheetContent>
  </Sheet>;
}
