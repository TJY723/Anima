import { useMemo } from "react";
import { ChevronRight } from "lucide-react";
import type { SoulProfile } from "../api";
import { Block } from "../bits";
import { kindLabel, platformLabel } from "../labels";
import { asYou, personalMemories } from "../lib/personal";
import { daysAgo, levelOf, stampOf, dateWords, dayNumber, type Home, type Place } from "../lib/time";
import { useApp } from "../store";

const nameOf = (p: Place) => p.label || platformLabel(p.platform);
const when = (iso: string) => stampOf(iso) + (daysAgo(iso) === 0 ? "" : " ");
/* What really happened there, never just that a setting exists. */
export function placeWords(p: Place) {
  if (p.heard_at && p.heard_at >= (p.read_at ?? "")) return when(p.heard_at) + (daysAgo(p.heard_at) ? "记下" : " 记下");
  if (p.read_at) return when(p.read_at) + (daysAgo(p.read_at) ? "想起过" : " 想起过");
  return "已连接，还没说过话";
}

/* What stays for good. Anything the companion may know about you belongs here too. */
export function Engraved({ soul, add }: { soul: SoulProfile; add: () => void }) {
  const { mems, overview, setPeek } = useApp();
  const global = overview.global_namespace_id;
  const rows = useMemo(() => personalMemories(mems, soul, global, true).filter(m => levelOf(m) === "core"), [mems, soul, global]);
  return <Block tile="warm" title="铭刻" action={rows.length > 0 ? <button type="button" className="text-link" onClick={add}>添加</button> : undefined}>
    {rows.length ? <ul className="rail-rows" data-serif>
      {rows.slice(0, 5).map(m => <li key={m.id}><button type="button" onClick={() => setPeek(m.id)}>
        <span>{asYou(m.content.split("\n", 1)[0])}</span><small>{m.namespace_id === global ? "关于我" : m.kind === "note" || m.kind === "fact" ? "" : kindLabel(m.kind)}</small></button></li>)}
    </ul> : <><p className="empty-line">写在这里的事，TA 永远不会忘。</p><button type="button" className="text-link" onClick={add}>写下第一件<ChevronRight/></button></>}
    {rows.length > 5 && <a className="text-link" href={"#/shared/" + soul.id + "/core"}>全部 {rows.length} 件<ChevronRight/></a>}
  </Block>;
}

/* One line under the name: how long, what is next, and where the last word was. */
export function Facts({ home }: { home?: Home }) {
  if (!home) return <p className="soul-facts" aria-hidden="true">&nbsp;</p>;
  const next = home.dates.find(d => d.days >= 0), place = home.places.find(p => p.heard_at);
  return <p className="soul-facts">
    <span>相识第 {dayNumber(home.met_at)} 天</span>
    {next && <span>{next.title}，{dateWords(next)}</span>}
    {place && <span data-live>{nameOf(place)} {placeWords(place)}</span>}
  </p>;
}
