import { useState } from "react";
import { ArrowRight, Copy, Smartphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useApp } from "../store";
import { useProjects } from "../lib/useProjects";
import { mobileTask } from "../lib/capsule";
import { ErrorNote } from "../bits";

const hosts = {
  "DSH": "在 DSH 使用已信任的私聊 Bot 桥接。Anima 原生插件会跳过外部会话。给 Bot 单独配置 Anima MCP 应用，独立工作区只允许本人私聊。",
  "Codex": "在电脑端连接 Anima MCP，手机用 Codex Remote 选择这台电脑和工作区。使用第三方 Bot 时，单独配置仅本人可用的工作区。",
  "WorkBuddy": "电脑端配置 Anima MCP。手机登录同一账号，选「连接电脑」和对应工作区。云端工作模式无法直接访问本机库。",
};
const select = "h-10 min-w-0 w-full truncate rounded-lg border bg-card px-2 text-sm";

export function MobileTasks({ setup, active }: { setup: (slug?: string) => void; active: string[] }) {
  const { go, agents } = useApp();
  const [open, setOpen] = useState(false);
  const { rows, error } = useProjects(open);
  const [host, choose] = useState<keyof typeof hosts>("DSH");
  const [id, project] = useState("");
  const [app, pick] = useState("");
  const [update, edit] = useState(false);
  const [task, change] = useState("接着上次的进度，看看下一步该做什么。");
  const current = rows?.find(p => p.id === id);
  const agent = agents.find(a => a.id === app);
  const grant = current?.members.find(m => m.principal_id === agent?.id);
  const canRead = !error && !!grant?.can_read;
  const write = canRead && !!grant?.can_write && update;
  const message = canRead && current ? mobileTask(task, write, current.title) : "";
  return <details open={open} onToggle={e => setOpen(e.currentTarget.open)} className="mb-4 rounded-2xl border bg-card p-4 sm:p-5">
    <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium">
      <Smartphone className="size-4 text-primary"/>手机发任务
      <span className="ml-auto text-xs text-primary">{open ? "收起" : "DSH · Codex · WorkBuddy →"}</span>
    </summary>
    {open && <div className="mt-4 grid gap-4 text-sm leading-relaxed">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(hosts) as (keyof typeof hosts)[]).map(h => <button key={h} aria-pressed={host === h}
          className="rounded-full border px-4 py-2 aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary"
          onClick={() => { choose(h); pick(""); edit(false); }}>{h}</button>)}
      </div>
      <div className="grid gap-2 rounded-xl bg-muted/50 p-4">
        <strong>手机发消息 → 电脑端助手执行 → Anima 记录项目交接</strong>
        <p>{hosts[host]}</p>
        <p className="text-xs leading-relaxed text-muted-foreground">电脑和助手需保持在线。先在电脑端限制发送人并保留操作审批，关闭「关于我」授权。所有持有同一凭据的会话共用权限，Anima 无法识别手机发件人。切勿把令牌发给 Bot。</p>
        <button className="justify-self-start text-primary" onClick={() => setup(agent?.slug)}>查看 MCP 连接配置 →</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid min-w-0 gap-1">交给哪个应用
          <select className={select} value={app} onChange={e => { pick(e.target.value); edit(false); }}>
            <option value="">选择已添加的 MCP 应用</option>
            {agents.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1">接手哪个项目
          <select className={select} value={id} onChange={e => { project(e.target.value); edit(false); }}>
            <option value="">请选择项目</option>
            {rows?.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
          </select>
        </label>
      </div>
      {error && <ErrorNote error={error}/>}
      <div className="flex flex-wrap items-center gap-3 text-xs">
        {agent && current && !error && <span>项目权限 · {grant?.can_write ? "可更新" : canRead ? "只读" : "尚未授权"}</span>}
        <button className="text-primary" onClick={() => go("projects/" + (current?.id ?? ""))}>管理项目与协作权限 →</button>
        {agent && !active.includes(agent.id) && <span>尚未发现有效凭据，请在下方的已登记应用中签发令牌。</span>}
        {!agents.length && <span>请先点本页的「手动添加应用」。</span>}
      </div>
      {agent?.share_global && <p className="text-sm text-destructive">所选应用还能读取「关于我」。建议改用独立应用。</p>}
      {canRead && <><label className="grid gap-1">想让助手做什么
        <Textarea rows={2} maxLength={600} value={task} onChange={e => change(e.target.value)}/>
      </label>
      {Boolean(grant?.can_write) && <label className="flex items-center gap-2"><input type="checkbox" checked={write}
        onChange={e => edit(e.target.checked)}/>在消息中要求执行任务并回写进度</label>}
      <p className="text-xs text-muted-foreground">下方是要发给助手的消息，只包含项目名、请求和操作说明。只读措辞不会改变应用的实际权限。</p>
      <Textarea readOnly aria-label="要发给助手的消息" rows={6} value={message}/>
      <Button disabled={!message} className="justify-self-end" onClick={async () => {
        try { await navigator.clipboard.writeText(message); toast("已复制，请发给自己的助手"); }
        catch { toast("浏览器不允许复制，请手动选择上方消息"); }
      }}><Copy/>复制任务消息<ArrowRight/></Button></>}
    </div>}
  </details>;
}
