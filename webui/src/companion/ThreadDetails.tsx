import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { api, ApiError } from "../api";
import { isReceiptFor, leftWords, placeOf, sharedWords, watchHandoffs, type Continued, type Thread, type ThreadDetail } from "../lib/handoff";
import { stampOf } from "../lib/time";

type Props = { soul: string; children?: ReactNode } & (
  | { from: Continued; answer?: string; preview?: false }
  | { from: Thread; answer?: never; preview: true }
);

/* An answer can only display its own receipt. The full list is an explicit request on the home page. */
export function ThreadDetails(props: Props) {
  const { soul, from, answer } = props;
  return <Details key={[soul, from.item_id, from.source, from.expires_at, answer].join("/")} {...props}/>;
}

function Details({ soul, from, answer, preview, children }: Props) {
  const [thread, set] = useState<ThreadDetail | null | "offline">();
  const [tries, retry] = useState(0);
  const receipt = !preview;
  const path = "/souls/" + soul + "/continuity/" + from.item_id;
  useEffect(() => {
    const expiry = Date.parse(from.expires_at);
    if (receipt && !answer || !(expiry > Date.now())) { set(null); return; }
    let generation = 0, stopped = false;
    const expire = () => { stopped = true; ++generation; set(null); };
    const load = async () => {
      if (stopped) return;
      if (Date.now() >= expiry) { expire(); return; }
      const request = ++generation;
      try {
        const next = await api.get<ThreadDetail>(path, receipt ? { answer_id: answer } : undefined);
        if (generation === request) set(isReceiptFor(from, next) ? next : null);
      } catch (err) {
        if (generation !== request) return;
        set(err instanceof ApiError && [401, 403, 404].includes(err.status) ? null : "offline");
      }
    };
    const reload = () => { set(undefined); void load(); };
    reload();
    const stop = watchHandoffs(load, reload);
    const timer = window.setTimeout(expire, expiry - Date.now());
    const refresh = window.setInterval(() => { if (!document.hidden) void load(); }, 60000);
    window.addEventListener("anima-lock", expire);
    return () => {
      stopped = true; ++generation; stop(); clearTimeout(timer); clearInterval(refresh);
      window.removeEventListener("anima-lock", expire);
    };
  }, [path, answer, from, receipt, tries]);

  if (thread === null) return <p>这条线索已失效。已保存的聊天仍保留。</p>;
  if (thread === "offline") return <p role="status">暂时没读到线索。<Button type="button" variant="link" onClick={() => retry(n => n + 1)}>重试</Button></p>;
  if (!thread) return <p className="late">正在读取…</p>;
  return <>
    {receipt && <p>{thread.title === "选项" ? "几个选项" : thread.title}，{stampOf(thread.created_at)}聊的。{leftWords(thread.expires_at)}</p>}
    {!!thread.options.length && <ol className="along">{thread.options.map(o =>
      <li className="break-all" key={o.position} value={o.position} aria-current={o.position === thread.selected || undefined}>
        {o.label}{o.position === thread.selected && <small>你选的</small>}
      </li>)}</ol>}
    <p>{receipt ? sharedWords(thread) :
      "接到" + placeOf(thread.source === "qq" ? "webui" : "qq") + "时只带话题名称" +
      (thread.options.length ? "、上面的选项和已确认的选择" : "") + "。原话和附件不会带过去。"}</p>
    {children}
  </>;
}
