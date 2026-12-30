import { useState } from "react";
import { ChevronRight, LoaderCircle, Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, type SoulProfile } from "../api";
import { Block, Callout, ErrorNote, Loading, useAction } from "../bits";
import { chineseVoices, pickVoice, SPEEDS, voiceName, type Engine, type SpeechPage, type SpeechSettings } from "../lib/speech";
import { among } from "../lib/talk";
import { AloudBlock } from "./AloudBlock";
import { hush, sayAloud, useSpeech } from "./voice";

const ENGINES: [Engine, string, string][] = [
  ["off", "不出声", "只看文字"], ["device", "电脑自带", "不联网，不花钱"], ["cloud", "云端", "更像真人，按字数收费"]];
const SAMPLE = "你回来啦。灯给你留着呢，先坐一会儿，慢慢说。";

/* What a companion sounds like. Every choice counts at once, and can be heard before it is made. */
export function VoiceBlock({ soul }: { soul: SoulProfile }) {
  const { page, keep, load, voices, speaking } = useSpeech(soul);
  const act = useAction();
  const [typed, type] = useState<string>();
  const [asked, ask] = useState(false);
  const [problem, tell] = useState("");
  if (!page) return <Block title="声音"><Loading/></Block>;
  const { cloud } = page, { local, online } = chineseVoices(voices);
  const engine: Engine = asked ? "cloud" : page.engine;
  const known = cloud?.voices.some(v => v.id === page.voice);
  const settings = (next: Partial<SpeechSettings>): SpeechSettings => ({ engine: page.engine, device: page.device, voice: page.voice, speed: page.speed,
    auto: page.auto, moods: page.moods, ...next });
  const save = async (next: Partial<SpeechSettings>) => {
    tell("");
    const saved = await act.run(() => api.put<SpeechPage>("/souls/" + soul.id + "/speech", { ...settings(next), target: cloud?.key ?? "", revision: page.revision }));
    if (saved) { keep(saved); ask(false); return saved; }
    void load().catch(() => undefined);
  };
  const choose = (next: Engine) => { hush(); if (next === "cloud") { if (page.engine !== "cloud") ask(true); } else { ask(false); void save({ engine: next }); } };
  const hear = async (from: SpeechPage) => { const p = await sayAloud(soul.id, from, { key: "sample", text: SAMPLE }); if (p) tell(p); };
  const pick = async (voice: string) => { const saved = await save({ engine: "cloud", voice }); if (saved) { type(undefined); void hear(saved); } };
  const playing = speaking?.key === "sample" ? speaking.phase : undefined;
  const audible = engine === "device" ? !!pickVoice(voices, page.device) : engine === "cloud" && page.engine === "cloud" && page.ready;

  return <><Block title="声音" hint="在 Anima 里听 TA 把话说出来。选了马上生效。"
    action={(audible || playing) && <Button type="button" size="sm" variant="ghost" onClick={() => { tell(""); if (playing) hush(); else void hear(page); }}>
      {playing === "loading" ? <LoaderCircle className="animate-spin"/> : playing ? <Square/> : <Volume2/>}{playing ? "停下" : "听一句"}</Button>}>
    <div className="choices thirds" role="group" aria-label="用什么声音">{ENGINES.map(([key, title, text]) =>
      <button key={key} type="button" aria-pressed={engine === key} disabled={act.busy} onClick={() => choose(key)}><strong>{title}</strong><span>{text}</span></button>)}</div>

    {engine === "device" && (local.length + online.length > 0 ? <div className="say-row"><span>用哪个声音</span>
      <Select value={page.device || "auto"} disabled={act.busy} onValueChange={v => void save({ device: v === "auto" ? "" : v }).then(next => { if (next) void hear(next); })}>
        <SelectTrigger aria-label="电脑自带的声音" className="voice-pick"><SelectValue/></SelectTrigger>
        <SelectContent>
          {local.length > 0 && <SelectItem value="auto">自动选一个</SelectItem>}
          {local.map(v => <SelectItem key={v.voiceURI} value={v.voiceURI}>{voiceName(v)}</SelectItem>)}
          {online.map(v => <SelectItem key={v.voiceURI} value={v.voiceURI}>{voiceName(v)}（联网，文字会发给浏览器厂商）</SelectItem>)}
          {page.device && !voices.some(v => v.voiceURI === page.device) && <SelectItem value={page.device}>这台电脑上没有的声音</SelectItem>}
        </SelectContent>
      </Select></div> : <p className="empty-line">这台电脑还没有中文声音。Windows 可以在「设置 → 时间和语言 → 语音」里添加。</p>)}

    {engine === "cloud" && !cloud && <p className="empty-line">还没有接上声音服务。<a className="text-link" href="#/settings">去系统设置里选一个<ChevronRight/></a></p>}
    {engine === "cloud" && cloud && <>
      {page.engine === "cloud" && !page.ready && <Callout tone="blue">声音服务换成了{among(cloud.name)}（{cloud.model}）。选一个声音，就由它来读。</Callout>}
      {cloud.voices.length > 0 && <div className="say-row"><span>用哪个声音</span><div className="chips" role="group" aria-label="云端的声音">
        {cloud.voices.map(v => <button key={v.id} type="button" aria-pressed={page.engine === "cloud" && page.ready && page.voice === v.id} disabled={act.busy} onClick={() => void pick(v.id)}>{v.label}</button>)}</div></div>}
      <div className="say-row"><span>{cloud.voices.length ? "其他声音" : "声音名称"}<small>服务里的音色名</small></span>
        <form className="inline-form" onSubmit={e => { e.preventDefault(); if (typed?.trim()) void pick(typed.trim()); }}>
          <Input aria-label="音色名" maxLength={200} value={typed ?? (page.engine === "cloud" && !known ? page.voice : "")} placeholder="例如，你在服务里复刻好的音色" onChange={e => type(e.target.value)}/>
          <Button variant="outline" disabled={act.busy || !typed?.trim()}>用它</Button></form></div>
      <p className="part-hint say-scope">要读的话会发给{among(cloud.name)}（{cloud.model}），可能产生费用。声音不保存。{asked && "选一个声音就算同意。"}</p>
    </>}

    {page.engine !== "off" && !asked && <>
      <div className="say-row"><span>语速</span><div className="chips" role="group" aria-label="语速">
        {SPEEDS.map(([n, text]) => <button key={n} type="button" aria-pressed={page.speed === n} disabled={act.busy} onClick={() => void save({ speed: n })}>{text}</button>)}</div></div>
      {page.engine === "cloud" && cloud?.feels && <label className="switch-line"><span>语气跟着心情变<small>此刻的心情会和那句话一起发给声音服务</small></span>
        <Switch checked={page.moods} disabled={act.busy} onCheckedChange={moods => void save({ moods })}/></label>}
      <label className="switch-line"><span>回复后自动读出来<small>只在对话页，随时可以停下</small></span>
        <Switch checked={page.auto} disabled={act.busy} onCheckedChange={auto => void save({ auto })}/></label>
    </>}
    {problem && <p className="words-note" role="alert">{problem}</p>}
    <ErrorNote error={act.error}/>
    <p className="part-hint voice-ear">{page.ear ? <>你也可以用说的。对话框里的麦克风由{among(page.ear.name)}听写。</> : <>想用说的来聊天，可以在<a className="text-link" href="#/settings">系统设置</a>里接上听写服务。</>}</p>
  </Block><AloudBlock soul={soul} stamp={page.revision + String(page.ready)}/></>;
}
