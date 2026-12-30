import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Cloud, CloudFog, CloudLightning, CloudRain, CloudSun, Moon, Snowflake, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, type SoulProfile } from "../api";
import { ErrorNote, useAction } from "../bits";
import { cityWords, dayWords, MODES, nowWords, type City, type Look, type Mode, type Outside } from "../lib/outside";
import { zone } from "../lib/time";
import { useApp } from "../store";
import "./life.css";

const ICONS = { clear: Sun, cloud: CloudSun, grey: Cloud, fog: CloudFog, rain: CloudRain, snow: Snowflake, storm: CloudLightning, "": Cloud };

/* The weather in two short lines, with the name of whoever measured it. */
export function Sky({ look }: { look: Look }) {
  const hour = Number(look.clock.slice(0, 2));
  const Icon = look.now.look === "clear" && (hour < 6 || hour >= 19) ? Moon : ICONS[look.now.look] ?? Cloud;
  return <p className="sky"><Icon aria-hidden/><span>{look.name}<b>{nowWords(look)}</b></span>
    <small>{dayWords(look)}<a href="https://open-meteo.com/" target="_blank" rel="noreferrer" title="天气数据由 Open-Meteo 提供">Open-Meteo</a></small></p>;
}

/* Finding a city. The list on this computer comes first; only what is not on it is looked up. */
function Finder({ label, busy, pick, close, drop }: { label: string; busy: boolean; pick: (city: City) => void; close: () => void; drop?: () => void }) {
  const act = useAction();
  const [q, type] = useState("");
  const [found, show] = useState<City[]>();
  async function look(e: FormEvent) {
    e.preventDefault();
    if (!q.trim()) return;
    const next = await act.run(() => api.post<{ found: City[] }>("/outside/search", { q: q.trim() }));
    if (next) show(next.found);
  }
  return <div className="city-find">
    <form onSubmit={e => void look(e)}>
      <Input autoFocus aria-label={label} maxLength={40} value={q} placeholder="城市名，例如 杭州" onChange={e => { type(e.target.value); show(undefined); }}/>
      <Button size="sm" disabled={act.busy || !q.trim()}>{act.busy ? "在找…" : "查找"}</Button>
      <Button type="button" size="sm" variant="ghost" onClick={close}>取消</Button>
    </form>
    {found && (found.length ? <div className="chips" role="group" aria-label="找到的城市">{found.map(c =>
      <button key={cityWords(c) + c.lat + c.lon} type="button" disabled={busy} onClick={() => pick(c)}>{c.name}{c.region && <small>{c.region}</small>}</button>)}</div>
      : <p className="part-hint">没有找到「{q.trim()}」。写区县找不到时，换成它所在的城市试试。</p>)}
    <ErrorNote error={act.error}/>
    <p className="part-hint">常见城市在本机就能查到，查不到的才用你写的名字去问 Open-Meteo。选好以后，每几个小时用城市的大致位置取一次天气，不带你的其他信息；聊到天气时，城市名会随聊天一起交给对话模型。</p>
    {drop && <button type="button" className="text-link" disabled={busy} onClick={drop}>不再取天气</button>}
  </div>;
}

/* Your own city is one for everybody. Where a companion lives is up to each of them. */
export function OutsideRules({ soul }: { soul: SoulProfile }) {
  const { reload } = useApp();
  const act = useAction();
  const { run } = act;
  const [now, set] = useState<Outside>();
  const [finding, find] = useState<"yours" | "own">();
  const path = "/souls/" + soul.id + "/outside", tz = zone();
  const load = useCallback(() => run(() => api.get<Outside>(path, { tz })).then(next => { if (next) set(next); }), [run, path, tz]);
  useEffect(() => { void load(); }, [load]);
  if (!now) return act.error ? <ErrorNote error={act.error}/> : null;
  const yours = async (place: City | null) => {
    if (!await run(() => api.put("/outside", { place }))) return;
    find(undefined);
    await load();
    void reload();
  };
  const own = async (mode: Mode, place?: City) => {
    if (mode === "own" && !place && !now.place) { find("own"); return; }
    const next = await run(() => api.put<Outside>(path + "?tz=" + tz, { mode, ...(place && { place }), ...(mode === "own" && !place && { place: now.place }) }));
    if (next) { set(next); find(undefined); void reload(); }
  };
  const away = now.mode === "own" && now.weather.some(w => w.away && w.name === now.place?.name);
  return <div className="outside">
    <div className="switch-line"><span>外面的天气<small>{now.yours ? "你在" + cityWords(now.yours) + "，伙伴们都知道" : "选一座城市，TA 的安排和聊天就能对上今天的晴雨"}</small></span>
      {finding !== "yours" && <Button size="sm" variant="outline" disabled={act.busy} onClick={() => find("yours")}>{now.yours ? "换城市" : "选城市"}</Button>}</div>
    {finding === "yours" && <Finder label="你在哪座城市" busy={act.busy} pick={c => void yours(c)} close={() => find(undefined)} drop={now.yours ? () => void yours(null) : undefined}/>}
    {(now.yours || now.mode !== "same") && <>
      <h3>TA 住在哪里</h3>
      <div className="chips">{(Object.keys(MODES) as Mode[]).map(m => <button key={m} type="button" aria-pressed={(finding === "own" ? "own" : now.mode) === m} disabled={act.busy} onClick={() => void own(m)}>{MODES[m]}</button>)}</div>
      {now.mode === "own" && now.place && finding !== "own" && <p className="part-hint">TA 住在{cityWords(now.place)}。{away && "作息还是跟着你这边的时间。"}
        <button type="button" className="text-link" onClick={() => find("own")}>换一座</button></p>}
      {finding === "own" && <Finder label="TA 住在哪座城市" busy={act.busy} pick={c => void own("own", c)} close={() => find(undefined)}/>}
      {now.weather.map(w => <Sky key={w.name} look={w}/>)}
      {now.trouble && <p className="part-hint" role="status">{now.trouble}</p>}
    </>}
    <ErrorNote error={act.error}/>
  </div>;
}
