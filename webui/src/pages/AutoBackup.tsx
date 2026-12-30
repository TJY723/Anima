import { useCallback, useEffect, useState } from "react";
import { Download } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { Callout, ErrorNote, useAction } from "../bits";
import { copyWords, keepOf, KEEPS, lastWords, sizeWords, type AutoCopy, type AutoPage } from "../lib/backups";
import { dayWords, local } from "../lib/time";
import "./backup.css";

const two = (n: number) => String(n).padStart(2, "0");
export const moment = (iso: string) => { const d = local(iso); return dayWords(iso) + " " + two(d.getHours()) + ":" + two(d.getMinutes()); };

/* The daily copy: whether it runs, what is there to go back to, how long it stays and where. */
export function AutoBackup({ locked, restore }: { locked: boolean; restore?: (copy: AutoCopy) => void }) {
  const [page, set] = useState<AutoPage>();
  const [days, write] = useState("");
  const [folder, point] = useState("");
  const [saving, making] = useState(false);
  const act = useAction();
  const { run } = act;
  const show = useCallback((next?: AutoPage) => { if (next) { set(next); point(next.folder); write(""); } }, []);
  useEffect(() => { void run(() => api.get<AutoPage>("/archive/auto")).then(show); }, [run, show]);
  if (!page) return act.error ? <ErrorNote error={act.error}/> : null;

  const change = async (more: Partial<Pick<AutoPage, "on" | "keep" | "folder">>, word?: string) => {
    const next = await run(() => api.put<AutoPage>("/archive/auto", { on: page.on, keep: page.keep, folder: page.folder, ...more }));
    if (next) { show(next); if (word) toast(word); }
    return next;
  };
  const now = async () => {
    making(true);
    const next = await run(() => api.post<AutoPage>("/archive/auto"));
    making(false);
    if (next) { show(next); toast("存好了，也检查过了"); }
    else void api.get<AutoPage>("/archive/auto").then(set).catch(() => undefined);
  };
  const move = async (to: string) => { if (await change({ folder: to }, to ? "以后存到那里" : "以后存在这台电脑上") && page.on) await now(); };
  const save = (copy: AutoCopy) => void run(() => api.download("/archive/auto/" + copy.name, copy.name));
  const row = (copy: AutoCopy) => <li key={copy.name}>
    <span>{moment(copy.at)}<small>{copyWords(copy)}</small></span>
    <button type="button" className="quiet-icon" aria-label={"下载" + moment(copy.at) + "的备份"} title="下载" disabled={act.busy} onClick={() => save(copy)}><Download/></button>
    {restore && <Button size="sm" variant="outline" disabled={act.busy || locked} onClick={() => restore(copy)}>恢复</Button>}
  </li>;
  const wanted = keepOf(days), place = folder.trim();
  return <div className="autosave">
    <label className="switch-line"><span>每天自动备份<small>{lastWords(page, moment)}</small></span>
      <Switch checked={page.on} disabled={act.busy} onCheckedChange={on => void change({ on })}/></label>
    {page.broken ? <Callout tone="red">记忆库里有读不出来的地方，可能是断电或硬盘出错。{page.items.length ? "以前的备份是好的，请从下面挑一份恢复。" : "还没有能换回的备份。请先不要删除任何文件，把数据文件夹整个复制一份。"}</Callout>
      : page.on && page.error && !act.error && <Callout tone="red">上次没存成：{page.error}。过一会儿会再试。</Callout>}
    {page.aside && <p className="part-hint" role="status">{page.aside} 上次没连上，先存在了这台电脑上。接上以后会继续存过去。</p>}
    {page.items.length > 0 && <ul className="lines">{page.items.slice(0, 3).map(row)}</ul>}
    {page.items.length > 3 && <details className="more"><summary>更早的 {page.items.length - 3} 份</summary><ul className="lines">{page.items.slice(3).map(row)}</ul></details>}
    <div className="autosave-do">
      <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void now()}>{saving ? "正在备份…" : "现在备份一次"}</Button>
      <ErrorNote error={act.error}/>
    </div>
    <details className="more"><summary>留多久，存在哪里</summary>
      <h3>每天的留几天</h3>
      <div className="chips">{(KEEPS.includes(page.keep) ? KEEPS : [...KEEPS, page.keep].sort((a, b) => a - b)).map(n =>
        <button key={n} type="button" aria-pressed={page.keep === n} disabled={act.busy} onClick={() => void change({ keep: n })}>{n} 天</button>)}</div>
      <form className="inline-form" onSubmit={e => { e.preventDefault(); if (wanted) void change({ keep: wanted }); }}>
        <Input inputMode="numeric" aria-label="自己写留几天" placeholder="自己写几天，最多 60" value={days} onChange={e => write(e.target.value)}/>
        <Button size="sm" variant="outline" disabled={act.busy || !wanted}>保存</Button>
      </form>
      <p className="part-hint">再往前每周留一份，留 {page.weeks} 周。{page.items.length > 0 && "现在共 " + page.items.length + " 份，占 " + sizeWords(page.total) + "。"}</p>
      <h3>存在哪里</h3>
      {page.elsewhere ? <>
        <div className="chips">
          <button type="button" aria-pressed={!page.folder} disabled={act.busy} onClick={() => { if (page.folder) void move(""); }}>这台电脑，和记忆放一起</button>
          {[...new Set([...(page.folder ? [page.folder] : []), ...page.drives])].map(d =>
            <button key={d} type="button" aria-pressed={page.folder === d} disabled={act.busy} onClick={() => { if (page.folder !== d) void move(d); }}>{d}</button>)}
        </div>
        <form className="inline-form" onSubmit={e => { e.preventDefault(); void move(place); }}>
          <Input aria-label="备份文件夹的位置" placeholder="也可以自己写文件夹的位置" maxLength={300} value={folder} onChange={e => point(e.target.value)}/>
          <Button size="sm" variant="outline" disabled={act.busy || !place || place === page.folder}>用这里</Button>
        </form>
        <p className="part-hint">这块硬盘坏了或电脑丢了，只有存在别处的还在，移动硬盘最稳。备份没有加密，放进网盘同步的文件夹会一起传上去。以前存的不会搬走，到时候照样清理。</p>
      </> : <p className="part-hint">和记忆放在同一个数据卷里。请另外定期下载一份，存到别的机器上。</p>}
      <p className="part-hint autosave-path">{page.folder || page.home}</p>
    </details>
  </div>;
}
