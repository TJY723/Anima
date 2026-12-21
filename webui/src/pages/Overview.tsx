import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  AtSign,
  BookOpen,
  ChevronRight,
  Feather,
  FilePenLine,
  FolderOpen,
  LockKeyhole,
  Plus,
  Search,
} from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ErrorNote, Loading } from "../bits";
import { fmtRel, fmtTime, kindLabel, KIND } from "../labels";
import { useApp } from "../store";
import { api, type DetectedVessel, type Memory } from "../api";
import { deadline } from "../lib/deadlines";
import { fromTasks, nextWork, personalMemories, type Task } from "../lib/personal";
import { useProjects } from "../lib/useProjects";
import { PairMemory } from "./RelationshipPanel";
import { StageLine } from "./StageLine";
import { TaskEditor } from "./Projects";

function usePersonalNotes() {
  const { mems, currentSoul, overview } = useApp();
  return useMemo(
    () => personalMemories(mems, currentSoul, overview.global_namespace_id, true),
    [mems, currentSoul, overview],
  );
}

function NoteRow({ note }: { note: Memory }) {
  const { setPeek, overview } = useApp();
  const Icon =
    note.kind === "preference" ? Feather : ["relationship", "address"].includes(note.kind) ? AtSign : BookOpen;
  return (
    <button className="note-row" onClick={() => setPeek(note.id)}>
      <span className="note-icon">
        <Icon />
      </span>
      <span className="note-body">
        <span>
          {note.namespace_id === overview.global_namespace_id ? "关于我" : "专属"} · {kindLabel(note.kind)}
          <time dateTime={note.updated_at} title={fmtTime(note.updated_at)}>
            {fmtRel(note.updated_at)}
          </time>
        </span>
        <strong className="line-clamp-2">{note.content}</strong>
      </span>
      <ChevronRight />
    </button>
  );
}

function NextProject({ projects }: { projects: ReturnType<typeof useProjects> }) {
  const { go } = useApp();
  const { rows, error, refresh, today } = projects;
  const [editing, edit] = useState<Task>();
  const item = rows && nextWork(rows);
  const project = item?.project;
  const task = item?.task;
  const plan = project?.plan ?? fromTasks(project?.tasks ?? []);
  const next = plan.steps[plan.current + 1];
  const date = task?.due_on && deadline(task.start_on, task.due_on, today);
  const due = next?.on && deadline(null, next.on, today);
  const target = rows?.find((p) => p.id === editing?.project_id);
  const pending = rows?.find((p) => !p.tasks.length || (p.plan && p.plan.current < p.plan.steps.length - 1));
  return (
    <section className="front-project">
      <div className="section-title">
        <h2>
          <FolderOpen />
          继续上次的事
        </h2>
        <button onClick={() => go("projects")}>
          全部项目
          <ArrowRight />
        </button>
      </div>
      <div className="front-panel task-panel">
        {error && (
          <div role="alert">
            <ErrorNote error={error} />
            <Button variant="outline" onClick={() => void refresh()}>
              重新加载
            </Button>
          </div>
        )}
        {!rows && !error && <Loading />}
        {rows && project && task && (
          <>
            <div className="task-head">
              <div>
                <h3>
                  <button
                    className="text-left hover:text-primary"
                    title={project.title}
                    onClick={() => go("projects/" + project.id)}
                  >
                    {task.title}
                  </button>
                </h3>
                <p>
                  {project.title}　·　完成 {task.progress}%
                </p>
              </div>
              {date && (
                <div className="task-date">
                  <strong className={date.left < 0 ? "text-destructive" : "text-primary"}>{date.label}</strong>
                  <time>
                    {task.due_on?.slice(0, 4) === today.slice(0, 4)
                      ? task.due_on.slice(5).replace("-", " 月 ") + " 日"
                      : task.due_on}
                    截止
                  </time>
                </div>
              )}
            </div>
            <StageLine steps={plan.steps} current={plan.current} />
            <div className="next-action">
              <div>
                <strong>
                  {next ? "下一站 · " + next.name : "已到达项目终点"}
                  {due && (
                    <span className={due.left < 0 ? "text-destructive" : ""}>
                      {due.left > 0 ? due.left + " 天后" : due.label}
                    </span>
                  )}
                </strong>
                <p className="line-clamp-2">{task.next_step || "更新任务进度时可以填入下一步。"}</p>
              </div>
              <Button onClick={() => edit(task)}>
                <FilePenLine />
                更新进度
              </Button>
            </div>
          </>
        )}
        {rows && !item && (
          <div className="quiet-empty">
            {pending ? (
              <>
                <h3>{pending.title}</h3>
                {pending.plan && <StageLine {...pending.plan} />}
                <Button variant="outline" onClick={() => go("projects/" + pending.id)}>
                  管理项目与任务
                </Button>
              </>
            ) : (
              <>
                <h3>{rows.length ? "进行中的任务都完成了" : "从一件想做的事开始"}</h3>
                <p>设置起点、下一站和截止日期，随时回来接着做。</p>
                <Button variant="outline" onClick={() => go("projects")}>
                  {rows.length ? "查看项目" : "创建第一个项目"}
                </Button>
              </>
            )}
          </div>
        )}
      </div>
      {target && editing && rows && (
        <Dialog
          open
          onOpenChange={(show) => {
            if (!show) edit(undefined);
          }}
        >
          <DialogContent className="max-h-[90dvh] overflow-auto bg-card sm:max-w-xl">
            <TaskEditor
              task={editing}
              initial={target}
              projects={rows}
              refresh={refresh}
              done={async () => {
                edit(undefined);
                await refresh();
              }}
            />
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}

export function OverviewPage() {
  const { currentSoul: soul, overview, go, setCreating } = useApp();
  const notes = usePersonalNotes();
  const projects = useProjects();
  const active = projects.rows && !projects.error ? nextWork(projects.rows) : undefined;
  const [legacy, setLegacy] = useState<string[]>([]);
  useEffect(() => {
    if (overview.remote_mode) return;
    void api.get<DetectedVessel[]>("/vessels/detect")
      .then(list => setLegacy(list.filter(v => v.connection === "legacy").map(v => v.name)))
      .catch(() => setLegacy([]));
  }, [overview.remote_mode]);
  return (
    <>
      {legacy.length > 0 && (
        <div className="soul-wrap mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 text-sm">
          <p><strong>{legacy.join("、")} 需要重新授权</strong><br />
            <span className="text-muted-foreground">记忆仍在。升级后，每个应用需要自己的令牌才能继续访问。</span>
          </p>
          <Button onClick={() => go("vessels")}>检查连接 <ArrowRight /></Button>
        </div>
      )}
      <div className={soul ? "soul-main" : "soul-intro"}>
        {soul ? (
          <PairMemory
            featured
            key={soul.id}
            person="我"
            soul={soul.name}
            path={"/people/" + overview.owner_id + "/relationships/" + soul.id}
            chat={() => go("workbench/" + soul.id + "/playground")}
          />
        ) : (
          <div className="soul-wrap first-meeting">
            <div className="eyebrow">
              <Feather />
              灵魂与记忆
            </div>
            <h1>想让谁记住你？</h1>
            <p>给你的第一个灵魂取个名字。每个灵魂都有独立的记忆，也会在私聊中慢慢了解你。</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => go("new-soul")}>
                <Plus />
                新建灵魂
              </Button>
              <Button variant="outline" onClick={() => go("workbench")}>
                已有灵魂，去导入
              </Button>
            </div>
          </div>
        )}
      </div>
      <details className="soul-wrap soul-recent">
      <summary>
        <span><FolderOpen/>项目进度</span>
        {active ? <>
          <strong>{active.project.title} · {active.task.title}</strong>
          <span className="soul-progress"><progress value={active.task.progress} max={100} aria-label="任务完成度"/>{active.task.progress}%</span>
          {active.task.next_step && <span className="soul-next">下一步　{active.task.next_step}</span>}
        </> : <span>{projects.error ? "读取失败，展开重试" : "最近任务与记忆"}</span>}
        <ChevronRight/>
      </summary>
      <div className="front-grid">
        <NextProject projects={projects} />
        <section className="front-notes">
          <div className="section-title">
            <h2>
              <BookOpen />
              最近记忆
            </h2>
            <button onClick={() => go("shared/" + (soul?.id ?? ""))}>
              全部记忆
              <ArrowRight />
            </button>
          </div>
          <div className="front-panel">
            {notes.slice(0, 3).map((m) => (
              <NoteRow note={m} key={m.id} />
            ))}
            {!notes.length && (
              <div className="quiet-empty">
                <h3>{soul ? "还没有共同记忆" : "还没有关于我的记忆"}</h3>
                <p>{soul ? "写下一件希望这个灵魂记住的事。" : "关于我的记忆只供获授权的灵魂读取。"}</p>
                <Button variant="outline" onClick={() => setCreating(true)}>
                  <Plus />
                  记第一件事
                </Button>
              </div>
            )}
          </div>
        </section>
      </div>
      </details>
      <footer className="soul-wrap front-foot">
        <span>
          <LockKeyhole />
          {soul?.share_global ? "当前灵魂的专属记忆和已授权的「关于我」" : soul ? "当前灵魂的专属记忆" : "关于我的记忆"}
        </span>
        <div className="flex flex-wrap items-center gap-4">
          <button onClick={() => go("shared/" + (soul?.id ?? ""))}>共同记忆<ArrowRight /></button>
          <button onClick={() => go("vessels")}>连接应用<ArrowRight /></button>
          <button onClick={() => go("vessels/dsh")}>连接 DSH <ArrowRight /></button>
          <button onClick={() => go("workbench/" + (soul?.id ?? ""))}>
            灵魂工作台 <ArrowRight />
          </button>
        </div>
      </footer>
    </>
  );
}

export function SharedPage() {
  const { currentSoul, overview, go, setCreating } = useApp();
  const notes = usePersonalNotes();
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState("");
  const [limit, setLimit] = useState(40);
  useEffect(() => {
    setKind("");
    setQuery("");
    setLimit(40);
  }, [currentSoul?.id]);
  const matches = notes.filter(
    (n) => (!kind || n.kind === kind) && n.content.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="soul-wrap shared-page">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1>共同记忆</h1>
          <p className="break-all text-muted-foreground">
            {currentSoul ? "我与" + currentSoul.name : "关于我"} · {notes.length} 条
          </p>
        </div>
        <Button variant="outline" onClick={() => go("memories")}>
          管理全部空间
          <ArrowRight />
        </Button>
      </div>
      <div className="journal">
        <section className="journal-notes">
          <label className="relative block">
            <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
            <Input
              aria-label="搜索共同记忆"
              placeholder="按内容查找…"
              value={query}
              className="bg-card pl-9"
              onChange={(e) => {
                setQuery(e.target.value);
                setLimit(40);
              }}
            />
          </label>
          <div className="front-panel">
            <div className="note-filters" role="group" aria-label="记忆类型">
              {[...new Set(["", "preference", "habit", "address", "note", ...notes.map((m) => m.kind)])].map(
                (k) => (
                  <button
                    key={k}
                    aria-pressed={kind === k}
                    onClick={() => {
                      setKind(k);
                      setLimit(40);
                    }}
                  >
                    {k ? kindLabel(k) : "全部"}
                  </button>
                ),
              )}
            </div>
            {matches.slice(0, limit).map((n) => (
              <NoteRow key={n.id} note={n} />
            ))}
            {!matches.length && (
              <div className="quiet-empty">
                <p>{query.trim() ? "没有符合条件的记忆" : kind ? "还没有这类记忆" : "还没有记忆"}</p>
                <Button
                  onClick={() => {
                    setQuery("");
                    setCreating(true, kind in KIND ? kind : "fact");
                  }}
                >
                  <Plus />
                  记一件事
                </Button>
              </div>
            )}
          </div>
          {limit < matches.length && (
            <Button className="my-4" variant="outline" onClick={() => setLimit((n) => n + 40)}>
              加载更多
            </Button>
          )}
        </section>
        {currentSoul && (
          <aside>
            <PairMemory
              featured="aside"
              key={currentSoul.id}
              soul={currentSoul.name}
              person="我"
              path={"/people/" + overview.owner_id + "/relationships/" + currentSoul.id}
              chat={() => go("workbench/" + currentSoul.id + "/playground")}
            />
            <button
              className="flex items-center gap-2 py-4 text-sm text-primary"
              onClick={() => go("people/" + currentSoul.id)}
            >
              <AtSign className="size-4" />
              设置不同场合的称呼
              <ArrowRight className="size-4" />
            </button>
          </aside>
        )}
      </div>
    </div>
  );
}
