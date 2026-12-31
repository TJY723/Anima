import { ChevronRight } from "lucide-react";
import { AppTile } from "../components/AppTile";
import { fmtRel } from "../labels";
import { hand, nextWork, projectPath } from "../lib/personal";
import { useProjects } from "../lib/useProjects";
import "./underway.css";

/* Filled from the left, column by column, so half done looks like half. */
function Dots({ of }: { of: number }) {
  return <svg className="dots" viewBox="0 0 152 32" aria-hidden="true">
    {Array.from({ length: 100 }, (_, i) => <circle key={i} cx={4 + Math.floor(i / 5) * 7.58} cy={4 + (i % 5) * 6} r="1.7" fill="currentColor" data-rest={i >= of || undefined}/>)}
  </svg>;
}

/* The work that is under way, and who last had it in hand. Nothing is shown while there is none. */
export function Underway() {
  const { rows } = useProjects();
  const at = rows && nextWork(rows);
  if (!at) return null;
  const { project, task } = at;
  const app = task.via || "";
  return <section className="underway tray-box">
    <header><h2>手上的事</h2><a className="text-link" href="#/projects">全部项目<ChevronRight/></a></header>
    <a className="sheet underway-task" href={"#/" + projectPath(project.id)}>
      <div><strong>{task.title}</strong>
        <span>{task.next_step ? "下一步，" + task.next_step : project.title}</span>
        <small>{app && <AppTile id={app} name={app}/>}{hand(task)}，{fmtRel(task.updated_at)}</small></div>
      <div><em>{task.progress}<i>%</i></em><Dots of={task.progress}/></div>
    </a>
  </section>;
}
