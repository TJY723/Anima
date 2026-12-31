import type { Grant, Memory, SoulProfile } from "../api";
import type { PathDraft } from "../pages/StageEditor";

export type Task = {
  id: string;
  project_id: string;
  title: string;
  stage: string;
  requirements: string;
  progress: number;
  start_on: string | null;
  due_on: string | null;
  handoff: string;
  next_step: string;
  completed_at: string | null;
  author: string;
  via?: string;
  updated_at: string;
  revision: number;
};
export type Plan = PathDraft & { revision: number; updated_at: string; author: string };
export type Project = { id: string; title: string; tasks: Task[]; members: Grant[]; plan: Plan | null };

// Personal feeds never mix another assistant's private space, project records or character lore.
// Scope is private by default. Reader views may include explicitly granted owner notes.
export function personalMemories(records: Memory[], soul: SoulProfile | undefined, globalId: string, includeAbout = false) {
  const target = soul ? (soul.character_namespace_id ?? soul.namespace_id ?? soul.own_namespace_ids[0]) : globalId;
  return records
    .filter((m) => m.temporal !== "expired")
    .filter((m) => m.namespace_id === target || (includeAbout && soul?.share_global && m.namespace_id === globalId))
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.created_at.localeCompare(a.created_at));
}

export function byDeadline(a: Task, b: Task) {
  return (a.due_on ?? "z").localeCompare(b.due_on ?? "z") || b.updated_at.localeCompare(a.updated_at);
}

/* One companion can be at work in several apps, so the app is named beside them. */
export const byline = (task: Task) => task.via ? task.author + " · " + task.via : task.author;

/* The same on the owner's own pages. */
export const hand = (task: Task) => task.author === "项目主人" ? "你" : byline(task);

/* The last few hands a task went through. Several updates in a row by the same one count once. */
export function relay(history: Task[], most = 4): Task[] {
  const legs: Task[] = [];
  for (const v of [...history].sort((a, b) => a.revision - b.revision)) {
    if (legs.length && byline(legs[legs.length - 1]) === byline(v)) legs[legs.length - 1] = v;
    else legs.push(v);
  }
  return legs.slice(-most);
}

export function nextWork(projects: Project[]) {
  return projects
    .flatMap((project) => project.tasks.filter((t) => !t.completed_at).map((task) => ({ project, task })))
    .sort((a, b) => byDeadline(a.task, b.task))[0];
}

export function fromTasks(tasks: Task[]) {
  const active = tasks.filter((t) => !t.completed_at).sort(byDeadline);
  const start = tasks.flatMap((t) => (t.start_on ? [t.start_on] : [])).sort()[0] ?? null;
  const end =
    tasks
      .flatMap((t) => (t.due_on ? [t.due_on] : []))
      .sort()
      .at(-1) ?? null;
  const stage = active.length > 1 ? "多项任务进行中" : active[0]?.stage || "推进任务";
  const steps = [
    { name: "项目启动", on: start },
    { name: stage, on: null },
    { name: "全部完成", on: end },
  ];
  const current = !tasks.length ? 0 : !active.length ? 2 : active.some((t) => t.progress || t.stage) ? 1 : 0;
  return { steps, current };
}

function taskText(t: Task) {
  return [t.title, t.stage, t.next_step, t.requirements, t.handoff].join(" ");
}

export function projectTerms(p: Project) {
  return [p.title, ...(p.plan?.steps.map((s) => s.name) ?? []), ...p.tasks.map(taskText)].join(" ");
}

export function matchProject(p: Project, term: string) {
  const query = term.trim().toLowerCase();
  if (query && !projectTerms(p).toLowerCase().includes(query)) return null;
  if (p.tasks.length && p.tasks.every((t) => t.completed_at)) return "archive";
  const titleMatch = [p.title, ...(p.plan?.steps.map((s) => s.name) ?? [])].some((s) =>
    s.toLowerCase().includes(query),
  );
  return titleMatch || p.tasks.some((t) => !t.completed_at && taskText(t).toLowerCase().includes(query))
    ? "active"
    : "archive";
}

export function projectPath(id?: string, archived = false) {
  return "projects" + (id ? "/" + encodeURIComponent(id) : "") + (archived ? "/archive" : "");
}

export function projectRoute(item?: string, group?: string) {
  return {
    page: "projects" as const,
    projectId: item === "archive" ? undefined : item || undefined,
    archive: item === "archive" || group === "archive",
  };
}

export function handoffText(project: Project, task: Task, updated: string): string {
  const plan = project.plan;
  const route = plan?.steps.map((s, i) => [
    i === plan.current && "〔当前〕", s.name, s.on,
  ].filter(Boolean).join(" ")).join(" → ");
  return [
    project.title + " / " + task.title + " · 完成 " + task.progress + "%",
    task.next_step && "下一步　" + task.next_step,
    task.handoff && "交接记录　" + task.handoff,
    task.requirements && "要求与约束　" + task.requirements,
    task.stage && "任务阶段　" + task.stage,
    task.due_on && "截止日期　" + task.due_on,
    route && "项目路线　" + route,
    "上次更新　" + byline(task) + " · " + updated,
    "\n项目 ID " + project.id,
    "任务 ID " + task.id + " · 版本 " + task.revision,
  ].filter(Boolean).join("\n");
}

/* Memories are kept in the third person, so that any app can read them. On a page about the two of you, "用户" is you.
   Other people's users stay users: "300 个用户", "新用户", "老年用户". When in doubt the text is left as it was written. */
const OTHERS = "[个位名批类种些新老多少每\\d百千万亿的]|[\\d百千万亿] |[老青中少成]年|付费|免费|活跃|目标|注册|潜在|忠实|普通|真实|种子|核心|早期|所有|全部|部分|其他|其它|任何|大量|多数|产品|网站|软件|平台|应用|游戏|企业|个人|商业|终端|最终|手机|移动|电脑|安卓|苹果|海外|国内|学生|女性|男性|内测|测试|匿名|陌生|基本|日本";
const YOU = new RegExp("(?<!" + OTHERS + ")(?:(?<!应)该|(?<![原基日根])本)?用户(?!名|界面|体验|协议|手册|反馈|研究|画像|群|量|数|端|们|增长|调研|需求|行为|访谈|留存|流失|权限|中心|旅程)", "g");
export const asYou = (text: string) => text.replace(YOU, "你");

/* A search goes through a memory both as it was written and as the pages show it. */
export function searchable(text: string) {
  const shown = asYou(text);
  return (shown === text ? text : text + "\n" + shown).toLowerCase();
}
