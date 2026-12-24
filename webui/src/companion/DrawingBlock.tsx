import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { api, type SoulProfile } from "../api";
import { Block, Callout, ErrorNote, Loading, useAction } from "../bits";
import { DAILY, STYLES, type DrawingPage } from "../lib/pictures";
import { among } from "../lib/talk";
import { useDrawing } from "./chat/album";

/* Whether a companion may draw for you. Every picture costs something, so it starts switched off. */
export function DrawingBlock({ soul }: { soul: SoulProfile }) {
  const { page, keep, load } = useDrawing(soul);
  const act = useAction();
  const [looks, write] = useState<string>();
  const [style, type] = useState<string>();
  if (!page) return <Block title="画图"><Loading/></Block>;
  const { hand, eyes } = page, own = !STYLES.some(([key]) => key === page.style);
  const save = async (next: Partial<DrawingPage>) => {
    const saved = await act.run(() => api.put<DrawingPage>("/souls/" + soul.id + "/drawing", {
      enabled: page.enabled, looks: page.looks, style: page.style, daily: page.daily, ...next, target: hand?.key ?? "", revision: page.revision }));
    if (saved) keep(saved); else void load().catch(() => undefined);
    return saved;
  };
  return <Block title="画图" hint="在对话里说「给我画一张」，或者点回答下面的「画出来」。">
    {!hand && !page.enabled ? <p className="empty-line">还没有接上画图的服务。<a className="text-link" href="#/settings">去系统设置里选一个<ChevronRight/></a></p>
      : <label className="switch-line"><span>让 TA 画图{hand && <small>画面的描述会发给{among(hand.name)}（{hand.model}），一张一张收费。图只存在这台电脑上</small>}</span>
        <Switch checked={page.enabled} disabled={act.busy} onCheckedChange={enabled => void save({ enabled })}/></label>}
    {page.enabled && !page.ready && <Callout tone="blue">{hand ? <>画图的服务换成了{among(hand.name)}（{hand.model}）。
      <button type="button" className="text-link" disabled={act.busy} onClick={() => void save({})}>让它来画</button></> : "画图的服务已经移除，重新接上后要再确认一次。"}</Callout>}
    {page.enabled && page.ready && <>
      <div className="say-row"><span>TA 的样子<small>画面里有 TA 时用</small></span><div className="looks">
        <Textarea aria-label="TA 的样子" rows={2} maxLength={400} value={looks ?? page.looks} placeholder="例如，银色短发，灰蓝色长外套，总戴着一副旧耳机" onChange={e => write(e.target.value)}/>
        {looks !== undefined && looks.trim() !== page.looks ? <Button type="button" size="sm" disabled={act.busy} onClick={() => void save({ looks }).then(ok => { if (ok) write(undefined); })}>保存</Button>
          : !page.looks && <small>不写的话，TA 只画眼前的东西，不画自己的脸。</small>}
      </div></div>
      <div className="say-row"><span>画风</span><div>
        <div className="chips" role="group" aria-label="画风">
          {STYLES.map(([key, text]) => <button key={key} type="button" aria-pressed={style === undefined && page.style === key} disabled={act.busy} onClick={() => { type(undefined); void save({ style: key }); }}>{text}</button>)}
          <button type="button" aria-pressed={style !== undefined || own} disabled={act.busy} onClick={() => type(own ? page.style : "")}>自己写</button></div>
        {(style !== undefined || own) && <form className="inline-form" onSubmit={e => { e.preventDefault(); if (style?.trim()) void save({ style }).then(ok => { if (ok) type(undefined); }); }}>
          <Input aria-label="自己写的画风" maxLength={100} value={style ?? page.style} placeholder="例如，八十年代绘本，颗粒感" onChange={e => type(e.target.value)}/>
          <Button variant="outline" disabled={act.busy || !style?.trim()}>用它</Button></form>}
      </div></div>
      <div className="say-row"><span>一天最多</span><div>
        <div className="chips" role="group" aria-label="一天最多画几张">
          {[...new Set([...DAILY, page.daily])].sort((a, b) => a - b).map(n => <button key={n} type="button" aria-pressed={page.daily === n} disabled={act.busy} onClick={() => void save({ daily: n })}>{n} 张</button>)}</div>
        <small>{page.left ? "现在还能画 " + page.left + " 张。" : "这 24 小时已经画满了。"}</small>
      </div></div>
    </>}
    <ErrorNote error={act.error}/>
    <p className="part-hint voice-ear">{eyes ? <>你也可以发图给 TA。由{among(eyes.name)}看一眼，写成一句描述。</> : <>想发图给 TA 看，可以在<a className="text-link" href="#/settings">系统设置</a>里接上看图的模型。</>}</p>
  </Block>;
}
