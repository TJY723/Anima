import { useState } from "react";
import { ChevronRight, FilePenLine } from "lucide-react";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Block, ErrorNote, Loading } from "../bits";
import { deadline } from "../lib/deadlines";
import { hand, fromTasks, nextWork, type Task } from "../lib/personal";
import { fmtRel } from "../labels";
import { useProjects } from "../lib/useProjects";
import { TaskEditor } from "../pages/Projects";
import { StageLine } from "../pages/StageLine";
import { useApp } from "../store";
import "../pages/work.css";

export default function NextProject() {
  const { go } = useApp();
  const { rows, error, refresh, today } = useProjects();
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
    <Block title="继续上次的事" action={<a className="text-link" href="#/projects">全部项目<ChevronRight/></a>}>
      <div className="task-panel">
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
                  {project.title}　·　完成 {task.progress}%　·　{hand(task)} {fmtRel(task.updated_at)}更新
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
    </Block>
  );
}
