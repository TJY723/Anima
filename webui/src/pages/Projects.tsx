import { useEffect, useState } from "react";
import { Archive, ArrowRight, CalendarDays, Check, ClipboardCopy, FolderKanban, FolderPlus, History, Layers3, Pencil, Plus, RefreshCw, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { deadline, localDate } from "@/lib/deadlines";
import { api } from "../api";
import { Empty, ErrorNote, Loading, Tag, useAction } from "../bits";
import { fmtTime } from "../labels";
import { useApp } from "../store";
import { StageLine } from "./StageLine";
import { StageEditor, type PathDraft } from "./StageEditor";

import { AppTile } from "../components/AppTile";
import { byDeadline, fromTasks, hand, handoffText, projectPath, relay, type Plan, type Project, type Task } from "../lib/personal";
import { useProjects } from "../lib/useProjects";
import "./work.css";

type Panel = { kind: "new" } | { kind: "access" | "plan" | "versions"; project: Project } | { kind: "task"; task?: Task } | { kind: "history"; task: Task };
const selectStyle = "h-9 w-full min-w-0 rounded-lg border border-input bg-card px-2 text-sm";
const labels = [
  ["requirements", "要求与约束", "要达到什么效果？哪些地方不能改？", 8000],
  ["handoff", "交接记录", "已完成的工作、分支、文件、验证结果与阻塞点", 8000],
  ["next_step", "下一步", "接手后先做什么？", 2000],
] as const;
const base = (pid: string) => "/projects/" + pid + "/tasks";
const planUrl = (pid: string) => "/projects/" + pid + "/plan";

export default function Projects({ projectId, archive }: { projectId?: string; archive?: boolean }) {
  const { go, reload } = useApp();
  const { rows, today, error, refresh } = useProjects();
  const [panel, setPanel] = useState<Panel>();
  const archived = !!archive;

  const all = rows ?? [];
  const selected = all.find(p => p.id === projectId);
  const tasks = (selected ? [selected] : all).flatMap(p => p.tasks);
  const pending = tasks.filter(t => !t.completed_at);
  const visible = archived
    ? tasks.filter(t => t.completed_at).sort((a,b) => b.completed_at!.localeCompare(a.completed_at!))
    : [...pending].sort(byDeadline);
  const projects = new Map(all.map(p => [p.id, p]));
  const groups = new Map<string, Task[]>();
  for (const task of visible) {
    if (!groups.has(task.project_id)) groups.set(task.project_id, []);
    groups.get(task.project_id)!.push(task);
  }
  if (selected && !groups.has(selected.id)) groups.set(selected.id, []);
  if (!selected && !archived) {
    for (const p of all) {
      if (!groups.has(p.id) && (!p.tasks.length || (p.plan && p.plan.current < p.plan.steps.length - 1))) groups.set(p.id, []);
    }
  }
  const close = () => setPanel(undefined);
  const pick = (p?: Project) => go(projectPath(p?.id, archived));
  const addTask = () => setPanel(all.length ? { kind: "task" } : { kind: "new" });

  return <div className="page page-body">
    <div className="page-head">
      <div><h1>项目</h1></div>
      <div className="page-actions">
        <span className="mr-3 hidden items-center gap-2 text-sm text-muted-foreground md:flex"><CalendarDays className="size-4" />{today}</span>
        <Button variant="outline" onClick={() => setPanel({ kind: "new" })}><FolderPlus />新建项目</Button>
        {all.length > 0 && <Button onClick={addTask}><Plus />新建任务</Button>}
      </div>
    </div>
    <ErrorNote error={error} />
    {!rows && !error && <Loading />}
    {rows && !all.length && <div className="flex flex-col items-center rounded-2xl border bg-card px-6 py-14 text-center shadow-xs">
      <FolderKanban className="mb-5 size-12 text-primary" strokeWidth={1.3} />
      <h2 className="text-lg font-semibold">换个 AI，也能接着做</h2>
      <p className="mb-6 mt-2 max-w-md text-sm leading-6 text-muted-foreground">把要求和进度放进项目。一个助手做到一半，换另一个接着做，不用从头讲。内容存在你的电脑里，谁能看、谁能改由你定。</p>
      <Button onClick={() => setPanel({ kind: "new" })}><Plus />创建第一个项目</Button>
    </div>}
    {all.length > 0 && <div className="grid items-start gap-5 md:grid-cols-[minmax(210px,23%)_minmax(0,1fr)] md:gap-8">
      <aside className="min-w-0">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="inline-flex text-sm">
            {[false, true].map(flag => <button key={String(flag)} aria-pressed={flag === archived} onClick={() => go(projectPath(selected?.id, flag))}
              className={cn("flex items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-2", flag === archived ? "bg-primary/10 font-semibold text-primary" : "text-muted-foreground")}>
              {flag && <Archive className="size-3.5" />}{flag ? "已归档" : "进行中"}
              <span className="text-xs tabular-nums">{flag ? tasks.length - pending.length : pending.length}</span>
            </button>)}
          </div>
          <Button variant="ghost" size="icon-sm" aria-label="刷新项目" title="刷新项目" onClick={() => void refresh()}><RefreshCw /></Button>
        </div>
        <div className="flex items-center gap-3 text-sm md:hidden">
          <span className="shrink-0 text-muted-foreground">切换项目</span>
          <Select value={selected?.id ?? "__all__"} onValueChange={v => pick(v === "__all__" ? undefined : projects.get(v))}>
            <SelectTrigger aria-label="切换项目" className="h-9 flex-1 bg-card text-sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">全部项目</SelectItem>
              {all.map(p => <SelectItem key={p.id} value={p.id}>{p.title}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="hidden gap-1 overflow-auto md:flex md:max-h-[66vh] md:flex-col">
          {[undefined, ...all].map(p => <button key={p?.id ?? "all"} aria-pressed={selected === p} onClick={() => pick(p)}
            className={cn("flex shrink-0 items-center gap-2.5 rounded-xl border px-3 py-3 text-left text-sm",
              selected === p ? "border-transparent bg-primary/10 font-semibold text-primary" : "border-transparent hover:bg-card/70")}>
            {p ? <FolderKanban className="size-4 shrink-0" /> : <Layers3 className="size-4 shrink-0" />}
            <span className="grid gap-0.5">
              <span className="truncate">{p?.title ?? "全部项目"}</span>
              {p && <span className="truncate text-xs font-normal text-muted-foreground">
                {p.plan?.steps[p.plan.current].name || (p.tasks.find(t => !t.completed_at)?.stage || (p.tasks.length ? "任务概览" : "待添加任务"))}
                {p.tasks.length === 1 && " · " + p.tasks[0].progress + "%"}
              </span>}
            </span>
            <span className="ml-auto text-xs tabular-nums text-faint">{p ? p.tasks.filter(t => !t.completed_at).length : all.reduce((n, v) => n + v.tasks.filter(t => !t.completed_at).length, 0)}</span>
          </button>)}
        </div>
        <p className="mt-4 hidden px-3 text-xs leading-5 text-muted-foreground md:block">右侧数字为进行中的任务数。完成度达到 100% 时自动归档。</p>
      </aside>
      <section className="min-w-0">
        <div className="space-y-4">
          {Array.from(groups, ([pid, items]) => {
            const project = projects.get(pid)!;
            return <section key={pid} aria-label={project.title} className="min-w-0 overflow-hidden rounded-2xl border bg-card shadow-xs">
              <ProjectHeader focus={!archived && items.length === 1 ? items[0] : undefined} project={project} pick={pick} open={setPanel} today={today} refresh={refresh} />
              {items.map(task => <TaskCard key={task.id} focused={!archived && items.length === 1} task={task} project={project} today={today} open={setPanel} refresh={refresh} />)}
            </section>;
          })}
          {!visible.length && <Empty title={archived ? "还没有归档记录" : "没有进行中的任务"}>
            {archived ? "完成的任务和全部修改记录会保留在这里。" : <Button variant="link" onClick={addTask}>添加任务与截止日期</Button>}
          </Empty>}
        </div>
      </section>
    </div>}
    {panel && <Dialog open onOpenChange={o => { if (!o) close(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card sm:max-w-xl [&>*]:min-w-0">
        {panel.kind === "new" && <CreateProject done={async p => { close(); await refresh(); go(projectPath(p.id)); void reload(); }} />}
        {panel.kind === "task" && <TaskEditor task={panel.task} projects={all} initial={selected ?? all[0]} refresh={refresh}
          done={async task => { close(); await refresh(); go(projectPath(selected ? task.project_id : undefined, !!task.completed_at)); }} />}
        {panel.kind === "history" && <HistoryView task={panel.task} />}
        {(panel.kind === "plan" || panel.kind === "versions") && <PlanDialog initial={panel.project} history={panel.kind === "versions"}
          latest={projects.get(panel.project.id) ?? panel.project} refresh={refresh} close={close} />}
        {panel.kind === "access" && <Access project={projects.get(panel.project.id) ?? panel.project} refresh={refresh} />}
      </DialogContent>
    </Dialog>}
  </div>;
}

function ProjectHeader({ project, pick, open, today, refresh, focus }: {
  focus?: Task;
  project: Project; pick: (p: Project) => void; open: (p: Panel) => void; today: string; refresh: () => Promise<void>;
}) {
  const { currentSoul, mems, setPeek, setCreating } = useApp();
  const membership = project.members.find(m => m.principal_id === currentSoul?.id);
  const notes = mems.filter(m => m.namespace_id === project.id && m.temporal !== "expired");
  const { steps, current } = project.plan ?? fromTasks(project.tasks);
  const upcoming = steps[current + 1];
  const due = upcoming?.on ? deadline(null, upcoming.on, today) : null;
  const act = useAction();
  async function advance() {
    if (!project.plan || !upcoming) return;
    const saved = await act.run(() => api.put<Plan>(planUrl(project.id), {
      steps, current: current + 1, revision: project.plan!.revision,
    }));
    await refresh();
    if (saved) toast("项目已进入「" + upcoming.name + "」，任务完成度单独记录");
  }
  const next = focus ?? project.tasks.filter(t => !t.completed_at && t.next_step).sort(byDeadline)[0];
  return <header className="px-3 pt-4 sm:px-6 sm:pt-5">
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b pb-3">
      <div className="min-w-0">
        <h2 className="font-semibold"><button className="break-all text-left hover:text-primary" onClick={() => pick(project)}>{project.title}</button></h2>
        <p className="mt-0.5 text-xs text-muted-foreground">完成 {project.tasks.filter(t => t.completed_at).length} / {project.tasks.length} 项任务 · {project.members.length ? project.members.length + " 个协作伙伴" : "仅自己可见"}</p>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {project.plan && <Button variant="ghost" size="sm" title={"当前第 " + project.plan.revision + " 版"}
          onClick={() => open({ kind: "versions", project })}><History />阶段记录</Button>}
        <Button size="sm" variant="ghost" onClick={() => open({ kind: "access", project })}><Users />协作权限</Button>
        <Button size="sm" variant="outline" onClick={() => open({ kind: "plan", project })}><Pencil />编辑阶段</Button>
      </div>
    </div>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="min-w-0 break-all text-muted-foreground">项目归你所有 · 换灵魂保留　{currentSoul && <span className="text-primary">{currentSoul.name} {membership?.can_write ? "可更新" : membership?.can_read ? "只读" : "尚未获权"}</span>}</span>
      <Button size="sm" variant="outline" onClick={() => { pick(project); setCreating(true, "fact", project.id); }}><Plus/>项目笔记</Button>
    </div>
    {!!notes.length && <details className="mb-4 rounded-xl border px-3 py-2 text-sm">
      <summary className="cursor-pointer break-all">共用笔记 · {notes.length}　<span className="text-muted-foreground">{notes[0].content.slice(0, 26)}</span></summary>
      <div className="mt-2 grid max-h-56 overflow-auto">{notes.map(note =>
        <button className="break-all border-t py-2 text-left hover:text-primary" key={note.id} onClick={() => setPeek(note.id)}>{note.content}</button>)}</div>
    </details>}
    {focus && <div className="mb-5"><TaskHeading task={focus} today={today} /></div>}
    <StageLine steps={steps} current={current} />
    <div className="mt-5 mb-3 flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl bg-primary/[0.07] px-4 py-3 text-sm leading-6">
      <div className="min-w-0 flex-1 basis-52">
        {project.plan && <p className="break-all font-medium">
          {upcoming ? "下一站 · " + upcoming.name : "已到达项目终点"}
          {due && <span className={cn("ml-2 inline-block tabular-nums", due.left < 0 ? "text-destructive" : "text-primary")}>{due.label}</span>}
        </p>}
        {next?.next_step && <p className={cn("break-all", (project.tasks.length > 1 || next.next_step.length > 48) && "line-clamp-2")}><span className="mr-2 font-medium text-primary">下一步</span>
          {project.tasks.length > 1 && next.title + " · "}{next.next_step}</p>}
        {!next?.next_step && !project.plan && <p className="text-muted-foreground">阶段随任务进度更新。点「编辑阶段」自定义路线。</p>}
      </div>
      <div className="flex flex-wrap gap-1.5">
        {project.plan && upcoming && <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => void advance()}>进入下一站<ArrowRight /></Button>}
        {focus && <Button onClick={() => open({ kind: "task", task: focus })}><Pencil />更新进度</Button>}
      </div>
    </div>
    <ErrorNote error={act.error} />
  </header>;
}

function PlanDialog({ initial, latest, history, refresh, close }: {
  initial: Project; latest: Project; history: boolean; refresh: () => Promise<void>; close: () => void;
}) {
  const [versions, setVersions] = useState<Plan[]>();
  const [problem, setProblem] = useState("");
  const [revision, setRevision] = useState(initial.plan?.revision ?? 0);
  const act = useAction();
  useEffect(() => {
    if (history) api.get<Plan[]>(planUrl(initial.id) + "/history").then(setVersions).catch(e => setProblem(e.message));
  }, [initial.id, history]);
  const stale = (latest.plan?.revision ?? 0) !== revision;
  async function save({ steps, current }: PathDraft) {
    if (stale) return;
    const saved = await act.run(() => api.put<Plan>(planUrl(initial.id), { steps, current, revision }));
    await refresh();
    if (saved) { close(); toast(history ? "已恢复阶段，历史版本会保留" : "项目阶段已保存"); }
  }
  return <>
    {history ? <>
      <DialogTitle>项目阶段记录</DialogTitle>
      <DialogDescription className="break-all">「{initial.title}」的计划版本。恢复只改变阶段与当前位置，不影响任务。</DialogDescription>
      <ErrorNote error={problem || act.error} />
      {!versions && !problem && <Loading />}
      {versions?.map(plan => <section key={plan.revision} className="grid gap-2 border-t pt-3 text-sm">
        <p className="break-all text-muted-foreground">第 {plan.revision} 版 · {plan.author} · {fmtTime(plan.updated_at)}</p>
        <p className="break-all">{plan.steps.map((s, i) => <span key={i} className={cn(i === plan.current && "font-bold text-primary")}>
          {i > 0 && " → "}{s.name}{s.on && " (" + s.on + ")"}{i === plan.current && "〔当时位置〕"}</span>)}</p>
        {plan.revision !== revision && <Button className="justify-self-start" size="sm" variant="outline" disabled={stale || act.busy}
          onClick={() => void save(plan)}>恢复此版</Button>}
      </section>)}
    </> : <StageEditor title={initial.title} initial={initial.plan ?? fromTasks(initial.tasks)}
      save={save} busy={act.busy || stale} error={act.error} />}
    {stale && latest.plan && <div role="alert" className="grid gap-2 rounded-xl bg-secondary p-3 text-sm">
      <p>阶段已更新至第 {latest.plan.revision} 版，当前位置为「{latest.plan.steps[latest.plan.current].name}」。</p>
      <p className="break-all">{latest.plan.steps.map(s => [s.name,s.on].filter(Boolean).join(" ")).join(" → ")}</p>
      <Button size="sm" variant="outline" onClick={() => { setRevision(latest.plan!.revision); act.setError(null); }}>已核对，继续编辑</Button>
    </div>}
  </>;
}

function CreateProject({ done }: { done: (project: Project) => Promise<void> }) {
  const { souls } = useApp();
  const companions = souls.filter(s => s.soul_type === "character");
  const [members, setMembers] = useState<string[]>([]);
  const [title, setTitle] = useState("");
  const act = useAction();
  async function submit() {
    const project = await act.run(() => api.post<Project>("/namespaces/projects", { title: title.trim(), member_soul_ids: members }));
    if (project) await done(project);
  }
  return <>
    <DialogTitle>新建项目</DialogTitle>
    <DialogDescription>项目默认仅自己可见。创建后点「编辑阶段」设定路线，再添加任务和协作伙伴。</DialogDescription>
    <form onSubmit={e => { e.preventDefault(); void submit(); }} className="grid gap-4">
      <Input aria-label="项目名称" required maxLength={100} value={title} placeholder="项目名称，例如「期末复习」" onChange={e => setTitle(e.target.value)} />
      {!!companions.length && <fieldset className="grid gap-2 rounded-xl border p-3 text-sm">
        <legend className="px-1">一起工作的灵魂</legend>
        <p className="text-xs text-muted-foreground">勾选后可读写项目，专属记忆仍各自独立。DSH 需单独配对。</p>
        <button type="button" className="justify-self-start text-primary" onClick={() => setMembers(members.length === companions.length ? [] : companions.map(s => s.id))}>{members.length === companions.length ? "取消全选" : "选择全部角色"}</button>
        {companions.map(s => <label key={s.id} className="flex items-center gap-2"><input type="checkbox" checked={members.includes(s.id)} onChange={e => setMembers(e.target.checked ? [...members,s.id] : members.filter(id => id !== s.id))}/>{s.name}</label>)}
      </fieldset>}
      <ErrorNote error={act.error} />
      <Button className="justify-self-end" disabled={!title.trim() || act.busy}>创建项目</Button>
    </form>
  </>;
}

function Meter({ value, time = false }: { value: number; time?: boolean }) {
  return <div className="min-w-0">
    <div className="mb-2 flex justify-between text-sm text-muted-foreground">
      <span>{time ? "时间已过" : "任务完成"}</span><strong className={cn("text-base tabular-nums", time ? "text-muted-foreground" : "text-foreground")}>{value}%</strong>
    </div>
    <div className="h-1.5 overflow-hidden rounded-full bg-secondary" role="progressbar" aria-label={time ? "时间已过" : "任务完成"} aria-valuenow={value}>
      <div className={cn("h-full rounded-full", time ? "bg-[var(--faint)]" : "bg-foreground")} style={{ width: value + "%" }} />
    </div>
  </div>;
}

function Notes({ task, hideNext = false }: { task: Task; hideNext?: boolean }) {
  return <dl className="grid gap-2 text-sm leading-6">
    {labels.map(([key, label]) => task[key] && !(hideNext && key === "next_step") && <div key={key} className="grid gap-x-3 sm:grid-cols-[78px_1fr]">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">{task[key]}</dd>
    </div>)}
  </dl>;
}

function TaskHeading({ task, today }: { task: Task; today: string }) {
  const { completed_at, due_on, start_on } = task;
  const time = due_on && !completed_at ? deadline(start_on, due_on, today) : null;
  return <div className="task-head task-detail-head">
    <div>
      <h3>{task.title}</h3>
      <p>{task.stage && "任务阶段 · " + task.stage + "　"}完成 {task.progress}%</p>
    </div>
    {completed_at ? <Tag color="green">{fmtTime(completed_at, false)} 完成</Tag> : time &&
      <div className="task-date">
        <strong className={time.left < 0 ? "text-destructive" : "text-primary"}>{time.label}</strong>
        <time dateTime={due_on!}>{start_on ? start_on + " 至 " : "截止 "}{due_on}</time>
      </div>}
  </div>;
}

function TaskCard({ task, project, today, open, refresh, focused }: {
  focused: boolean;
  task: Task; project: Project; today: string; open: (p: Panel) => void; refresh: () => Promise<void>;
}) {
  const { completed_at, due_on, start_on, progress } = task;
  const time = due_on && !completed_at ? deadline(start_on, due_on, today) : null;
  const act = useAction();
  async function finish() {
    const result = await act.run(() => api.patch<Task>(base(project.id) + "/" + task.id, { revision: task.revision, progress: 100 }));
    if (result) { await refresh(); toast("任务已归档，可在「已归档」中重新打开"); }
  }
  const [preview, setPreview] = useState(false);
  const { mems } = useApp();
  const [include, setInclude] = useState(false);
  const notes = mems.filter(m => m.namespace_id === project.id && m.temporal !== "expired").slice(0, 5);
  const text = handoffText(project, task, fmtTime(task.updated_at)) + (include ? "\n\n项目笔记\n" + notes.map(n => "· " + n.content).join("\n") : "");
  async function copy() {
    const ok = await act.run(async () => {
      if (!navigator.clipboard?.writeText) throw new Error("浏览器不支持自动复制，请选择上面的文本手动复制。");
      await navigator.clipboard.writeText(text); return true;
    });
    if (ok) { setPreview(false); toast("交接内容已复制到剪贴板"); }
  }
  return <article className={cn("min-w-0 p-4 sm:px-6", focused ? "pt-0" : "border-t")}>
    {!focused && <TaskHeading task={task} today={today} />}
    <div className={cn("my-5 grid gap-4 sm:gap-7", time?.elapsed != null && "sm:grid-cols-2")}>
      <Meter value={progress} />
      {time?.elapsed != null && <Meter value={time.elapsed} time />}
    </div>
    <div className="mb-3 flex items-center justify-between gap-2 border-t pt-3">
      <h3 className="font-semibold">项目交接</h3>
      <Button variant="ghost" size="sm" onClick={() => { act.setError(null); setInclude(false); setPreview(true); }}><ClipboardCopy />复制交接</Button>
    </div>
    <Relay task={task}/>
    <Notes task={task} hideNext={!completed_at && project.tasks.length === 1 && task.next_step.length <= 48} />
    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
      <button title="查看修改记录" className="flex max-w-full items-center gap-1.5 text-xs text-muted-foreground hover:text-primary" onClick={() => open({ kind: "history", task })}>
        <History className="size-3.5 shrink-0" /><span className="truncate">{hand(task)} · {fmtTime(task.updated_at)} · {task.revision} 版</span>
      </button>
      <div className="flex flex-wrap gap-1">
        {!focused && <Button variant="outline" size="sm" onClick={() => open({ kind: "task", task })}><Pencil />{completed_at ? "重新打开" : "更新进度"}</Button>}
        {!completed_at && <Button size="sm" disabled={act.busy} onClick={() => void finish()}><Check />完成</Button>}
      </div>
    </div>
    {!preview && <ErrorNote error={act.error} />}
    <Dialog open={preview} onOpenChange={v => { setPreview(v); act.setError(null); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto bg-card">
        <DialogTitle>预览项目交接</DialogTitle>
        <DialogDescription>核对后复制到剪贴板，由你选择粘贴位置。末尾的编号可供获授权的助手查询最新进度。</DialogDescription>
        {!!notes.length && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={include} onChange={e => setInclude(e.target.checked)}/>附上最近 {notes.length} 条项目笔记</label>}
        <Textarea aria-label="交接摘要" readOnly value={text} onFocus={e => e.target.select()} className="min-h-56 max-h-[48dvh] overflow-auto" />
        <ErrorNote error={act.error} />
        <Button disabled={act.busy} onClick={() => void copy()}><ClipboardCopy />确认复制</Button>
      </DialogContent>
    </Dialog>
  </article>;
}

export function TaskEditor({ task, initial, projects, refresh, done }: {
  task?: Task; initial: Project; projects: Project[]; refresh: () => Promise<void>; done: (t: Task) => Promise<void>;
}) {
  const [pid, setPid] = useState(task?.project_id ?? initial.id);
  const [progress, setProgress] = useState(String(task?.completed_at ? 0 : task?.progress ?? 0));
  const [historyError, setHistoryError] = useState("");
  const [reading, setReading] = useState(!!task?.completed_at);
  useEffect(() => {
    if (!task?.completed_at) return;
    let active = true;
    api.get<Task[]>(base(task.project_id) + "/" + task.id + "/history").then(history => {
      if (active) setProgress(String(history.find(t => t.revision < task.revision && t.progress < 100)?.progress ?? 0));
    }).catch(e => { if (active) setHistoryError("无法读取上次进度，请手动填写。" + e.message); })
      .finally(() => { if (active) setReading(false); });
    return () => { active = false; };
  }, [task]);
  const [start, setStart] = useState(task ? task.start_on ?? "" : localDate());
  const [due, setDue] = useState(task?.due_on ?? "");
  const [baseTask, setBaseTask] = useState(task);
  const latest = projects.find(p => p.id === pid)?.tasks.find(t => t.id === task?.id);
  const conflict = latest && baseTask && latest.revision !== baseTask.revision;
  const act = useAction();
  async function submit(data: FormData) {
    if (conflict || reading) return;
    const fields = { ...Object.fromEntries(data), progress: Number(progress), start_on: start || null, due_on: due || null };
    const saved = await act.run(async () => {
      if (!task || !baseTask) return api.post<Task>(base(pid), fields);
      // Keep simultaneous edits to fields the user did not touch.
      const delta = Object.fromEntries(Object.entries(fields).filter(([k, v]) => v !== task[k as keyof Task]));
      if (!Object.keys(delta).length) return baseTask;
      return api.patch<Task>(base(pid) + "/" + task.id, { ...delta, revision: baseTask.revision });
    });
    if (!saved && task) await refresh();
    if (saved) { await done(saved); toast(saved.completed_at ? "已归档" : "任务已保存在本地"); }
  }
  return <>
    <DialogTitle>{task ? task.completed_at ? "重新打开任务" : "更新任务" : "新建任务"}</DialogTitle>
    <DialogDescription>{task?.completed_at ? "默认恢复完成前的进度，可以修改。历史版本会保留。" : "进度达到 100% 时自动归档。"}
      {projects.find(p => p.id === pid)?.plan && "任务阶段独立记录，项目路线在「编辑阶段」调整。"}</DialogDescription>
    <form className="grid gap-4 text-sm [&_label]:grid [&_label]:min-w-0 [&_label]:gap-1.5" onSubmit={e => {
      e.preventDefault(); void submit(new FormData(e.currentTarget));
    }}>
      {!task && <label>所在项目<select className={selectStyle} value={pid} onChange={e => setPid(e.target.value)}>
        {projects.map(p => <option key={p.id} value={p.id}>{p.title}</option>)}
      </select></label>}
      <ErrorNote error={historyError} />
      <label>任务名称<Input name="title" required maxLength={140} defaultValue={task?.title} placeholder="例如 数学期末考试" /></label>
      <div className="grid grid-cols-[minmax(0,1fr)_7rem] gap-3">
        <label>任务阶段<Input name="stage" maxLength={100} defaultValue={task?.stage} placeholder="如 第二轮复习" /></label>
        <label>完成度 (%)<Input disabled={reading} type="number" required min="0" max={task?.completed_at ? 99 : 100} value={progress} onChange={e => setProgress(e.target.value)} /></label>
      </div>
      <input disabled={reading} aria-label="滑动调整完成度" className="w-full accent-primary" type="range" min={0} max={task?.completed_at ? 99 : 100}
        value={progress || "0"} onChange={e => setProgress(e.target.value)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label>开始日期<Input type="date" max={due || "9999-12-31"} value={start} onChange={e => setStart(e.target.value)} /></label>
        <label>截止或考试日期<Input type="date" min={start} max="9999-12-31" value={due} onChange={e => setDue(e.target.value)} /></label>
      </div>
      {labels.map(([key, label, hint, limit]) => <label key={key}>{label}
        <Textarea className="max-h-40" name={key} maxLength={limit} defaultValue={task?.[key]} placeholder={hint} />
      </label>)}
      <ErrorNote error={act.error} />
      {conflict && <div className="space-y-3 rounded-xl bg-secondary p-4" role="alert">
        <p className="break-all font-medium">{hand(latest)} 已更新至第 {latest.revision} 版。你的输入还在，先核对最新内容。</p>
        <p className="break-all">{latest.title} · {latest.stage} · {latest.progress}%</p>
        <p>{latest.start_on ?? "未设开始日期"} 至 {latest.due_on ?? "未设截止日期"}</p>
        <Notes task={latest} />
        <Button type="button" size="sm" variant="outline" onClick={() => { setBaseTask(latest); act.setError(null); }}>已核对，只提交我改过的字段</Button>
      </div>}
      <Button className="justify-self-end" disabled={act.busy || conflict || reading}>{Number(progress) === 100 ? "保存并归档" : "保存任务"}</Button>
    </form>
  </>;
}

/* Who had this in hand, one after the other, and how far each of them brought it. */
function Relay({ task }: { task: Task }) {
  const [legs, setLegs] = useState<Task[]>([]);
  useEffect(() => {
    if (task.revision < 2) return;
    let active = true;
    api.get<Task[]>(base(task.project_id) + "/" + task.id + "/history").then(all => { if (active) setLegs(relay(all)); }).catch(() => undefined);
    return () => { active = false; };
  }, [task.id, task.project_id, task.revision]);
  if (legs.length < 2) return null;
  return <ol className="relay" aria-label="接力经过">{legs.map(leg => <li key={leg.revision}>
    <strong>{leg.via && <AppTile id={leg.via} name={leg.via}/>}{hand(leg)}</strong><span>{leg.progress}%</span><small>{fmtTime(leg.updated_at)}</small></li>)}</ol>;
}

function HistoryView({ task }: { task: Task }) {
  const [versions, setVersions] = useState<Task[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    api.get<Task[]>(base(task.project_id) + "/" + task.id + "/history").then(setVersions).catch(e => setError(e.message));
  }, [task]);
  return <>
    <DialogTitle>修改记录</DialogTitle>
    <DialogDescription className="break-all">{task.title} · 每次修改均保留当时的要求与交接</DialogDescription>
    <ErrorNote error={error} />
    {!versions && !error && <Loading />}
    {versions?.map(v => <article key={v.revision} className="space-y-2 border-l-2 border-primary/30 py-1 pl-4">
      <p className="break-all text-xs text-muted-foreground">第 {v.revision} 版 · {hand(v)} · {fmtTime(v.updated_at)}</p>
      <p className="break-all font-semibold">{v.title} · {v.progress}% {v.stage}</p>
      <p className="text-xs text-muted-foreground">{v.start_on ?? "未设开始日期"} 至 {v.due_on ?? "未设截止日期"}</p>
      <Notes task={v} />
    </article>)}
  </>;
}

function Access({ project, refresh }: { project: Project; refresh: () => Promise<void> }) {
  const { everyone, go, reload } = useApp();
  const act = useAction();
  async function change(id: string, value: string) {
    const result = await act.run(() => api.put("/grants", {
      principal_id: id, namespace_id: project.id, read: value !== "none", write: value === "edit",
    }));
    if (result) { await Promise.all([refresh(), reload()]); toast("项目权限已更新"); }
  }
  return <>
    <DialogTitle>协作权限</DialogTitle>
    <DialogDescription className="break-all">授权后可查看「{project.title}」的项目记忆、阶段与任务。可以更新的伙伴能写回任务进度。更改立即生效。</DialogDescription>
    <div className="divide-y">
      {everyone.map(s => {
        const grant = project.members.find(g => g.principal_id === s.id);
        return <label key={s.id} className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-center gap-2 py-3">
          <span className="min-w-0 text-sm"><strong className="block truncate">{s.name}</strong>
            <span className="text-xs text-muted-foreground">{s.soul_type === "character" ? "角色" : "应用 · " + s.platform}</span>
          </span>
          <select className={selectStyle} disabled={act.busy} value={grant?.can_write ? "edit" : grant?.can_read ? "read" : "none"} onChange={e => void change(s.id, e.target.value)}>
            <option value="none">未授权</option><option value="read">只读</option><option value="edit">可以更新</option>
          </select>
        </label>;
      })}
    </div>
    <ErrorNote error={act.error} />
    <div className="rounded-xl bg-secondary/65 p-4 text-sm leading-6">
      <strong>让 Codex 或 Claude Code 接着做</strong>
      <p className="mt-1 text-muted-foreground">先到「连接应用」接上它们，再回来把上面的权限改为「可以更新」。带着伙伴过去的应用，给那位伙伴授权就行。之后新开对话，说一句：接着做「{project.title}」。</p>
      <Button variant="link" size="sm" className="mt-2 px-0" onClick={() => go("vessels")}>前往连接应用 →</Button>
    </div>
  </>;
}
