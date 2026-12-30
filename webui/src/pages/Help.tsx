import { useState } from "react";
import { Bug, ChevronRight, Copy, Download, ExternalLink, Lightbulb, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { api } from "../api";
import { Block, ErrorNote, useAction } from "../bits";
import { checkUpdates, useUpdates, watchUpdates } from "../components/useUpdates";
import { newsWords } from "../lib/updates";
import { fmtRel } from "../labels";
import { useApp } from "../store";
import "./help.css";

const HOME = "https://github.com/TJY723/Anima";
type Answer = { ask: string; say: string; to?: string; go?: string };
const answers: Answer[] = [
  { ask: "TA 不回话，或者说密钥有问题", say: "多半是密钥失效、余额用完，或者模型改了名字。到「AI 模型」点一下「测试」，会告诉你是哪一种。", to: "settings", go: "看看模型" },
  { ask: "我说过的事，TA 没记住", say: "聊天会先原样存下，再由模型整理成记忆，中间要等一会儿。没接模型时不会整理，可以用「记一件事」直接写。", to: "dream", go: "看看整理进度" },
  { ask: "QQ 或微信里没反应", say: "先确认 AstrBot 自己能正常回话，再看插件有没有启用、配对有没有过期。只有配对时选中的账号会带上记忆。", to: "vessels/astrbot", go: "检查连接" },
  { ask: "换电脑，或者怕丢", say: "Anima 每天会自己备份一次，最好让它存到移动硬盘。换电脑时，下载一份备份，到新电脑上装好 Anima 再恢复，密钥要重新填一次。", to: "settings/data", go: "去备份" },
  { ask: "怎么彻底退出", say: "关掉网页后 Anima 还在运行。在屏幕右下角的托盘里右键 Anima 图标，选退出。" },
];

function News() {
  const state = useUpdates();
  const act = useAction();
  if (!state) return null;
  return <Block title="版本">
    <div className="help-version" data-new={state.newer || undefined}>
      <div><strong>{newsWords(state)}</strong><small>现在用的是 {state.current}{state.checked_at && "，" + fmtRel(state.checked_at) + "查过"}</small></div>
      {state.newer ? <Button size="sm" asChild><a href={state.url} target="_blank" rel="noreferrer">去下载<ExternalLink/></a></Button>
        : <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void act.run(checkUpdates)}><RefreshCw/>{act.busy ? "正在查…" : "现在查一次"}</Button>}
    </div>
    <ErrorNote error={act.error}/>
    {state.newer && <p className="part-hint">下载后直接运行安装程序，记忆和设置都会留着。</p>}
    <label className="switch-line"><span>有新版本时提醒我<small>每天向 GitHub 查一次版本号，不带任何个人内容，也不会自己安装。</small></span>
      <Switch checked={state.watch} disabled={act.busy} onCheckedChange={on => void act.run(() => watchUpdates(on))}/></label>
  </Block>;
}

function Report() {
  const [text, setText] = useState("");
  const act = useAction();
  const save = () => {
    const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
    const link = document.createElement("a");
    link.download = "Anima-问题信息.txt"; link.href = url; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };
  return <Block title="遇到问题" hint="把下面的信息一起发来，会好查很多。里面只有版本、数量、模型名和报错，没有聊天内容、名字和密钥。">
    {!text ? <Button size="sm" variant="outline" disabled={act.busy}
      onClick={async () => { const got = await act.run(() => api.get<{ text: string }>("/support/report")); if (got) setText(got.text); }}>生成问题信息</Button> : <>
      <textarea className="help-report scroll-thin" readOnly rows={12} aria-label="问题信息" value={text}/>
      <div className="help-actions">
        <Button size="sm" onClick={async () => {
          try { await navigator.clipboard.writeText(text); toast("已复制"); } catch { toast("请选中文字，手动复制"); }
        }}><Copy/>复制</Button>
        <Button size="sm" variant="ghost" onClick={save}><Download/>存成文件</Button>
      </div>
    </>}
    <ErrorNote error={act.error}/>
  </Block>;
}

const Out = ({ icon, title, hint, href }: { icon: React.ReactNode; title: string; hint: string; href: string }) =>
  <a className="general-link" href={href} target="_blank" rel="noreferrer">{icon}<span>{title}</span><small>{hint}</small><ExternalLink aria-hidden="true"/></a>;

export default function Help() {
  const { go } = useApp();
  return <div className="split">
    <div>
      <Block title="常见问题">
        <div className="help-answers">{answers.map(a => <details key={a.ask}><summary>{a.ask}<ChevronRight aria-hidden="true"/></summary>
          <p>{a.say}</p>{a.to && <button type="button" className="text-link" onClick={() => go(a.to!)}>{a.go}</button>}</details>)}</div>
      </Block>
      <Report/>
    </div>
    <aside>
      <News/>
      <Block title="告诉我们">
        <Out icon={<Bug/>} title="反馈问题" hint="在 GitHub" href={HOME + "/issues/new?template=problem.yml"}/>
        <Out icon={<Lightbulb/>} title="说说想要的功能" hint="在 GitHub" href={HOME + "/issues/new?template=idea.yml"}/>
        <p className="general-hint">需要 GitHub 账号。那里的内容所有人都能看到，请不要贴聊天记录和密钥。</p>
      </Block>
    </aside>
  </div>;
}
