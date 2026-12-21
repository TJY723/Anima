import { useEffect, useState, type ReactNode } from "react";
import { BookOpen, Feather, LockKeyhole, Quote, RefreshCw, Settings2, Sparkles } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { useApp } from "../store";
import { fmtTime } from "../labels";
import { dispositions, type Disposition } from "../lib/feelings";
import { api } from "../api";
import type { Passage } from "./Memoirs";

type Role = "chat"|"extraction";
type Action = "once"|"auto"|"stop"|"discard";
type Target = {provider_name:string; base_url:string; model:string};
type Plan = {
  topic:string; offset:number; role:Role; token:string;
  target:Target|null; targets:Partial<Record<Role,Target>>;
  automatic:boolean; granted:boolean; paused:boolean; background_paused:boolean;
  mixed:boolean; latest:boolean; notice:string;
  sources:{id:string;version:string}[];
  material:{
    theme:string;
    voice:{personality?:string;speaking_style?:string;guidance:string;disposition:Disposition;avoid:string[]};
    records:{n:number;date:string;kind:string;text:string;corrected:boolean}[];
    confirmed:{phrase:string;meaning:string;scope:string}[];
  };
  draft:{
    at:string; model:string;
    paragraphs:{text:string;sources:number[]}[];
    metaphors:{phrase:string;meaning:string;source:number}[];
  }|null;
};

function check(plan:Plan, rows:Passage[]) {
  if (rows.length!==plan.sources.length || rows.some((r,i)=>r.id!==plan.sources[i].id || r.version!==plan.sources[i].version))
    throw new Error("回忆依据已经更新，请刷新后重新核对。");
  return plan;
}

function Material({plan}:{plan:Plan}) {
  const {voice,confirmed,records}=plan.material;
  return <div className="writer-preview" tabIndex={0} aria-label="本次发送的材料">
    <section>
      <h4>灵魂口吻</h4>
      <dl className="writer-voice">
        {voice.personality && <div><dt>性格</dt><dd>{voice.personality}</dd></div>}
        {voice.disposition!=="auto" && <div><dt>气质</dt><dd>{dispositions[voice.disposition]}</dd></div>}
        {voice.speaking_style && <div><dt>说话风格</dt><dd>{voice.speaking_style}</dd></div>}
        {voice.guidance && <div><dt>表达习惯</dt><dd>{voice.guidance}</dd></div>}
        {voice.avoid.length>0 && <div><dt>避用语</dt><dd className="writer-tags">
          {voice.avoid.map(word=><span key={word}>{word}</span>)}
        </dd></div>}
        {!voice.personality && !voice.speaking_style && !voice.guidance && voice.disposition==="auto" &&
          <div><dt>风格</dt><dd>自然叙述</dd></div>}
      </dl>
    </section>
    {confirmed.length>0 && <section>
      <h4>你解释过的说法</h4>
      {confirmed.map(m=><div className="writer-term" key={m.phrase+m.scope}>
        <div><strong>{m.phrase}</strong>{m.scope && <small>{m.scope}</small>}</div>
        <p>{m.meaning}</p>
      </div>)}
    </section>}
    <section>
      <h4>这次会发送的 {records.length} 条片段</h4>
      {records.map(r=><div className="writer-record" key={r.n}>
        <small><span>{r.n}</span><time>{r.date || "时间不详"}</time>{r.kind==="memory" ? "专属手记":"私聊"}{r.corrected && " · 已纠正"}</small>
        <p>{r.text}</p>
      </div>)}
    </section>
  </div>;
}

export function StoryWriter({path,topic,offset,rows,children,inspect,changed,revision,title,period,flow,toggleFlow}:{
  path:string; topic:string; offset:number; rows:Passage[]; children:ReactNode;
  inspect:(rows:Passage[],phrase?:string)=>void; changed:()=>void; revision:string;
  title:string; period:string; flow:boolean; toggleFlow?:()=>void;
}) {
  const {currentSoul,go}=useApp();
  const [plan,show]=useState<Plan>();
  const [open,dialog]=useState(false);
  const [local,timeline]=useState(false);
  const [error,report]=useState("");
  const [busy,wait]=useState(false);
  const [refresh,bump]=useState(0);
  const [discard,confirmDiscard]=useState(false);
  const identity=rows.map(r=>r.id+"."+r.version).join("/");
  const endpoint=path+"/writer";
  useEffect(()=>{
    if (open || busy) return;
    let live=true;
    let running=false;
    async function load() {
      if (running) return;
      running=true;
      try {
        const result=check(await api.get<Plan>(endpoint,{topic,offset}),rows);
        if (live) {show(result);report("");}
      } catch(e) {
        if (live) {show(undefined);report((e as Error).message);}
      } finally { running=false; }
    }
    void load();
    const timer=window.setInterval(()=>{ if(!document.hidden) void load(); },30000);
    return ()=>{live=false;window.clearInterval(timer);};
  },[endpoint,topic,offset,identity,revision,open,busy,refresh]);
  async function choose(role:Role) {
    wait(true);report("");
    try {show(check(await api.get<Plan>(endpoint,{topic,offset,role}),rows));}
    catch(e) {report((e as Error).message);}
    finally {wait(false);}
  }
  async function apply(action:Action) {
    if (!plan || busy) return;
    if (action==="discard" && !discard) {confirmDiscard(true);return;}
    report("");wait(true);
    try {
      const next=await api.post<Plan>(endpoint,{topic,offset,role:plan.role,token:plan.token,action});
      show(check(next,rows));timeline(false);dialog(false);confirmDiscard(false);changed();
    } catch(e) {report((e as Error).message);}
    finally {wait(false);}
  }
  const draft=plan?.draft;
  const reading=draft && !local;
  const paused=plan?.paused || plan?.background_paused;
  const settings = draft || plan?.granted;
  const state = plan?.automatic ? (paused ? "续写已暂停" : "自动续写") :
    plan?.granted ? "续写已停止" : draft ? "未开启续写" : "本地整理";
  return <>
    <header className="writer-heading">
      <h2>{title}</h2>
      <div className="writer-meta">
        <time>{period}</time>
        <span><LockKeyhole/>仅自己可见</span>
        {plan && <span data-active={plan.automatic && !paused}>{state}</span>}
        {reading && draft.metaphors.length > 0 && (
          <button
            type="button"
            className="writer-metaphor-pill"
            onClick={() => document.querySelector(".writer-meanings")?.scrollIntoView({ behavior: "smooth", block: "center" })}
          >
            {draft.metaphors.length} 处说法待核对
          </button>
        )}
      </div>
      <div className="writer-row">
        {draft && <div className="writer-switch">
          <button aria-pressed={!local} onClick={()=>timeline(false)}>{currentSoul?.name}的回忆</button>
          <button aria-pressed={local} onClick={()=>timeline(true)}>原始片段</button>
        </div>}
        {toggleFlow && <button className="writer-flow" aria-pressed={flow} onClick={toggleFlow}>
          {flow ? <><Quote/>显示出处</> : <><BookOpen/>纯阅读</>}
        </button>}
        {plan && <button className="writer-open" data-primary={!settings}
          onClick={()=>{report("");dialog(true);confirmDiscard(false);}}>
          {settings ? <><Settings2/>写作设置</> : <><Feather/>用灵魂口吻写</>}
        </button>}
      </div>
    </header>
    {!open && error && <button role="alert" onClick={()=>{changed();bump(v=>v+1);}}>{error}<RefreshCw/>重试</button>}
    {plan?.notice && <p className="writer-warning">{plan.notice}</p>}
    {reading ? <section className="writer-text" aria-label="灵魂写下的回忆">
      {draft.paragraphs.map((p,i)=>{
        const linked = p.sources.map(n=>rows[n-1]).filter((x): x is Passage => Boolean(x));
        return <div className="writer-paragraph" key={i}>
          <p>{p.text}</p>
          {linked.length > 0 && (
            <button onClick={()=>inspect(linked)}><Quote/>核对原话 · {linked.length} 条</button>
          )}
        </div>;
      })}
      <small className="writer-credit"><Sparkles/>模型撰写 · {draft.model} · <time>{fmtTime(draft.at,false)}</time></small>
      {draft.metaphors.length>0 && <div className="writer-meanings">
        <h3>可能的意思 · 待你核对</h3>
        {draft.metaphors.map((m,i)=>{
          const src = rows[m.source-1];
          if (!src) return null;
          return <button key={i} onClick={()=>inspect([src],m.phrase)}>
            <span>「{m.phrase}」{m.meaning}</span><span>核对与纠正</span>
          </button>;
        })}
      </div>}
    </section> : children}
    {plan && <Dialog open={open} onOpenChange={value=>{if(!busy)dialog(value);}}>
      <DialogContent showCloseButton={!busy} className="writer-dialog max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogTitle>让{currentSoul?.name}写下{plan.material.theme.startsWith("「") ? plan.material.theme : "「"+plan.material.theme+"」"}</DialogTitle>
        <DialogDescription>只发送当前灵魂在本主题下的材料。云端接口可能收费，成稿仅自己可见。</DialogDescription>
        {Object.keys(plan.targets).length>0 ? <>
          <div className="writer-target">
            <label htmlFor="story-model">写作模型</label>
            <Select disabled={busy} value={plan.role} onValueChange={value=>void choose(value as Role)}>
              <SelectTrigger id="story-model" className="w-full"><SelectValue/></SelectTrigger>
              <SelectContent position="popper" className="writer-models">
                {!plan.target && <SelectItem disabled value={plan.role}>原模型不可用，请重新选择</SelectItem>}
                {(["chat","extraction"] as Role[]).map(k=>plan.targets[k] && <SelectItem key={k} value={k}>
                  {k==="chat"?"辅助对话":"整理模型"} · {plan.targets[k].provider_name} / {plan.targets[k].model}
                </SelectItem>)}
              </SelectContent>
            </Select>
            {plan.target && <small>发送至 {plan.target.base_url}</small>}
          </div>
        </> : <Button variant="outline" onClick={()=>go("settings")}>去设置模型接口</Button>}
        <Material plan={plan}/>
        {plan.notice && <p className="writer-warning">{plan.notice}</p>}
        {plan.paused ? <p>已暂停学习，恢复后才能发送。</p> :
          plan.mixed ? <p>未归类的内容每次发送前都要确认。</p> :
          !plan.latest ? <p>只发送当前页。最后一页可开启自动续写。</p> :
          <p>自动续写会在本主题更新后发送最新一页，最多 36 条，包含之后的私聊和修订。{plan.background_paused && "当前后台整理暂停或不在运行时段。"}</p>}
        {draft && <small>重写成功后替换本页旧稿。撤下稿件会停止本主题续写，保留原话和纠正。</small>}
        {plan.granted && <small>选择「只写这次」也会停止本主题的自动续写。</small>}
        {error && <p role="alert" className="text-destructive">{error}</p>}
        {busy ? <p role="status">正在处理，请稍候…</p> : <>
          {(plan.granted || draft) && <div className="memoir-controls">
            {plan.granted && <Button size="sm" variant="outline" onClick={()=>void apply("stop")}>停止续写</Button>}
            {draft && <Button size="sm" variant="ghost" onClick={()=>void apply("discard")}>{discard?"确认撤下本页":"撤下稿件"}</Button>}
          </div>}
          {plan.target && !plan.paused && <div className="memoir-controls memoir-actions">
            {plan.latest && !plan.mixed && <Button variant="outline" onClick={()=>void apply("auto")}>写下并自动续写</Button>}
            <Button onClick={()=>void apply("once")}>只写这次</Button>
          </div>}
        </>}
      </DialogContent>
    </Dialog>}
  </>;
}
