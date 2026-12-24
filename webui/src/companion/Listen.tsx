import { LoaderCircle, Square, Volume2 } from "lucide-react";
import { hush, type Line, type useSpeech } from "./voice";

/* Hear one line. The same button ends it. */
export function Listen({ speech, line, tell, label = true }: { speech: ReturnType<typeof useSpeech>; line: Line; tell: (problem: string) => void; label?: boolean }) {
  if (!speech.can) return null;
  const mine = speech.speaking?.key === line.key ? speech.speaking.phase : undefined;
  const text = mine ? "停下" : "听";
  return <button type="button" className="listen" data-phase={mine} aria-label={mine ? "停止播放" : "听 TA 说这句"} title={mine ? "停止播放" : "听 TA 说这句"}
    onClick={() => { if (mine) hush(); else { tell(""); void speech.say(line).then(p => { if (p) tell(p); }); } }}>
    {mine === "loading" ? <LoaderCircle/> : mine ? <Square/> : <Volume2/>}{label && text}</button>;
}
