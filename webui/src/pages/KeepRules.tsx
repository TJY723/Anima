import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { DreamPolicy } from "../api";
import { Block } from "../bits";
import "./habits.css";

const WAYS = [["less", "精简", "聊多了再整理，每次带三条。省用量", 40, 3], ["even", "均衡", "聊一会就整理，每次带五条", 10, 5], ["more", "详细", "一停下来就整理，每次带八条。更费用量", 0, 8]] as const;
const GATHER = [0, 10, 20, 40, 60, 100], RECALL = [1, 2, 3, 4, 5, 6, 8, 10, 12];
const withOwn = (all: number[], own: number) => all.includes(own) ? all : [...all, own].sort((a, b) => a - b);

/* What the sorting model should look for, in the owner's words, and how much of it. */
export function KeepRules({ policy, busy, save }: { policy: DreamPolicy; busy: boolean; save: (changes: Partial<DreamPolicy>) => Promise<void> }) {
  const [yes, setYes] = useState(policy.remember_own ?? ""), [no, setNo] = useState(policy.forget_own ?? "");
  const gather = policy.gather ?? 0, recall = policy.recall_count ?? 5;
  const changed = yes.trim() !== (policy.remember_own ?? "") || no.trim() !== (policy.forget_own ?? "");
  return <>
    <Block title="记什么，不记什么" hint="用自己的话写，整理的时候会照着做。">
      <form className="keep-rules" onSubmit={e => { e.preventDefault(); void save({ remember_own: yes.trim(), forget_own: no.trim() }); }}>
        <label className="field">特别留意<Textarea rows={2} maxLength={400} value={yes} placeholder="例如，我提到的歌名和写歌的进度，和家里人有关的事" onChange={e => setYes(e.target.value)}/></label>
        <label className="field">别记下来<Textarea rows={2} maxLength={400} value={no} placeholder="例如，工作上的客户名字，一时的气话" onChange={e => setNo(e.target.value)}/></label>
        {changed && <div><Button size="sm" disabled={busy}>保存</Button></div>}
      </form>
    </Block>
    <Block title="记多细">
      <div className="choices thirds" role="group" aria-label="记多细">{WAYS.map(([key, title, text, g, r]) => <button key={key} type="button" disabled={busy} aria-pressed={gather === g && recall === r}
        onClick={() => void save({ gather: g, recall_count: r })}><strong>{title}</strong><span>{text}</span></button>)}</div>
      <div className="keep-counts">
        <label><span>攒够多少句再整理<small>没攒够的，停下来半小时后也会整理</small></span>
          <select value={gather} disabled={busy} onChange={e => void save({ gather: +e.target.value })}>{withOwn(GATHER, gather).map(n => <option key={n} value={n}>{n ? n + " 句" : "不用等"}</option>)}</select></label>
        <label><span>每次说话最多想起几条<small>带触发词的排在最前面</small></span>
          <select value={recall} disabled={busy} onChange={e => void save({ recall_count: +e.target.value })}>{withOwn(RECALL, recall).map(n => <option key={n} value={n}>{n} 条</option>)}</select></label>
      </div>
    </Block>
  </>;
}
