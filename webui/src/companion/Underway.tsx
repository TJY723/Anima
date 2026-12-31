import { ChevronRight } from "lucide-react";
import { fmtRel } from "../labels";
import { hand, nextWork, projectPath } from "../lib/personal";
import { useProjects } from "../lib/useProjects";
import "./underway.css";

/* The work that is under way, and who last had it in hand. Nothing is shown while there is none. */
export function Underway() {
  const { rows } = useProjects();
  const at = rows && nextWork(rows);
  if (!at) return null;
  const { project, task } = at;
  return <section className="underway">
    <header><h2>手上的事</h2><a className="text-link" href="#/projects">全部项目<ChevronRight/></a></header>
    <a className="underway-task" href={"#/" + projectPath(project.id)}>
      <strong>{task.title}</strong><em>{task.progress}%</em>
      <span>{task.next_step ? "下一步，" + task.next_step : project.title}</span>
      <small>{hand(task)}，{fmtRel(task.updated_at)}</small>
      <i aria-hidden="true"><b style={{ width: task.progress + "%" }}/></i>
    </a>
  </section>;
}
