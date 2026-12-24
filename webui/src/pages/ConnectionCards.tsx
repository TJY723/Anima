import { useCallback, useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { ErrorNote, useAction } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { PLACES, deliveryWords, stateWords, type Connection, type Place } from "../lib/connections";
import { fmtRel } from "../labels";
import { useApp } from "../store";
import "./connections.css";

/* The four places people talk in. Tokens and protocols stay further down the page. */
export function ConnectionCards({ open, carry }: { open: (place: Place) => void; carry: () => void }) {
  const { overview } = useApp();
  const [cards, setCards] = useState<Connection[]>();
  const act = useAction();
  const { run } = act;
  const load = useCallback(() => api.get<Connection[]>("/connections").then(setCards).catch(() => undefined), []);
  useEffect(() => {
    void run(() => api.get<Connection[]>("/connections")).then(c => { if (c) setCards(c); });
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 12000);
    return () => window.clearInterval(timer);
  }, [run, load]);
  const deliver = async (token: string, on: boolean, soul: string) => {
    if (!await act.run(() => api.patch("/astrbot/links/" + token, { deliver: on }))) return;
    await load();
    toast(on ? soul + "想先开口时，会送到你的 QQ" : "以后只在 Anima 里等你");
  };
  return <>
    <ErrorNote error={act.error}/>
    <div className="places">{(cards ?? []).map(c => {
      const place = PLACES[c.key], on = c.state === "live" || c.state === "quiet";
      return <section key={c.key} data-state={c.state} aria-label={place.name}>
        <header>
          {on && c.soul ? <SoulAvatar id={c.soul.id} name={c.soul.name} size={44}/> : <span className="place-mark" aria-hidden="true">{place.name[0]}</span>}
          <div><h2>{place.name}</h2><p data-live={c.state === "live" || undefined}>{stateWords(c)}</p></div>
        </header>
        <p className="place-way">{place.way}{place.once && <>。{place.once}</>}</p>
        {on && <dl><div><dt>{c.key === "gemini" ? "上次使用" : "上次读取"}</dt><dd>{c.last_read_at ? fmtRel(c.last_read_at) : "还没有"}</dd></div>
          {c.key !== "gemini" && <div><dt>上次记下</dt><dd>{c.last_write_at ? fmtRel(c.last_write_at) : "还没有"}</dd></div>}</dl>}
        {c.delivery && <label className="switch-line"><span>送到 QQ<small>{deliveryWords(c.delivery)}</small></span>
          <Switch aria-label="把想说的话送到 QQ" checked={c.delivery.on} disabled={act.busy} onCheckedChange={v => void deliver(c.delivery!.token_id, v, c.delivery!.soul)}/></label>}
        <footer>
          <Button size="sm" variant={on || overview.preview_mode ? "outline" : "default"} disabled={overview.preview_mode} onClick={() => open(c.key)}>
            {on ? "管理" : c.state === "pending" ? "继续连接" : c.state === "expired" ? "重新连接" : "连接"}<ArrowRight/></Button>
          {place.once && <Button size="sm" variant="ghost" onClick={carry}>带一份记忆过去</Button>}
        </footer>
      </section>;
    })}</div>
    {overview.preview_mode && <p className="places-note">这是独立试用，不会碰你电脑上的应用。真正连接请用日常安装的 Anima。</p>}
  </>;
}
