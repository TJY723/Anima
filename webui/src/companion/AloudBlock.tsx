import { useCallback, useEffect, useState } from "react";
import { ChevronRight, LoaderCircle, Square, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type SoulProfile } from "../api";
import { Block, Callout, ErrorNote, useAction } from "../bits";
import { hurdle, OFTEN, reader, type AloudPage, type Source } from "../lib/aloud";
import { hush, playSound, useSpeaking } from "./voice";

/* Whether TA also speaks in QQ. The voice is the one chosen above, unless the bot brings a better one. */
export function AloudBlock({ soul, stamp }: { soul: SoulProfile; stamp: string }) {
  const [page, setPage] = useState<AloudPage>();
  const [problem, tell] = useState("");
  const act = useAction(), path = "/souls/" + soul.id + "/aloud", speaking = useSpeaking();
  const load = useCallback(() => api.get<AloudPage>(path).then(setPage, () => undefined), [path]);
  useEffect(() => { void load(); }, [load, stamp]);
  if (!page) return null;
  const save = async (next: Partial<Pick<AloudPage, "often" | "source">>) => {
    tell("");
    const saved = await act.run(() => api.put<AloudPage>(path, { often: page.often, source: page.source, revision: page.revision, ...next }));
    if (saved) setPage(saved); else void load();
  };
  const playing = speaking?.key === "aloud" ? speaking.phase : undefined, stuck = hurdle(page), on = page.often !== "off";
  const sources: [Source, string][] = [["own", "上面选的声音"], ["bot", "AstrBot 里的声音"]];
  const hear = async () => { tell(""); if (playing) return hush(); const p = await playSound("aloud", signal => api.sound(path + "/sample", {}, signal)); if (p) tell(p); };

  return <Block title="在 QQ 里发语音" hint={"和你私聊时，" + soul.name + "可以不打字，直接说给你听。发不出去的时候会改成文字。"}
    action={on && page.source === "own" && page.own.can && <Button type="button" size="sm" variant="ghost" onClick={() => void hear()}>
      {playing === "loading" ? <LoaderCircle className="animate-spin"/> : playing ? <Square/> : <Volume2/>}{playing ? "停下" : "听一句"}</Button>}>
    <div className="choices pairs" role="group" aria-label="什么时候发语音">{OFTEN.map(([key, title, text]) =>
      <button key={key} type="button" aria-pressed={page.often === key} disabled={act.busy} onClick={() => void save({ often: key })}><strong>{title}</strong><span>{text}</span></button>)}</div>
    {on && (page.bot || page.source === "bot") && <div className="say-row"><span>用谁的声音</span><div className="chips" role="group" aria-label="用谁的声音">
      {sources.map(([key, text]) => <button key={key} type="button" aria-pressed={page.source === key} disabled={act.busy} onClick={() => void save({ source: key })}>{text}</button>)}</div></div>}
    {stuck ? <Callout>{stuck}{page.where === "none" && <a className="text-link" href="#/vessels/qq">去连接<ChevronRight/></a>}</Callout>
      : on && <p className="part-hint say-scope">{reader(page)}{page.source === "own" && page.own.note && " " + page.own.note + "。"}</p>}
    {on && !stuck && page.trouble && <p className="words-note" role="status">上一次没说出来：{page.trouble}</p>}
    {problem && <p className="words-note" role="alert">{problem}</p>}
    <ErrorNote error={act.error}/>
  </Block>;
}
