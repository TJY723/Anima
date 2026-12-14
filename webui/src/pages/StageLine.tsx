import { useState } from "react";
import { Check, Flag } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { deadline, localDate } from "@/lib/deadlines";
import type { PathDraft } from "./StageEditor";

// Dates describe milestones. Looking ahead never changes the current stage.
export function StageLine({ steps, current }: PathDraft) {
  const [selected, setSelected] = useState<number>();
  const last = steps.length - 1;
  const item = selected === undefined ? undefined : steps[selected];
  const label = (i: number) =>
    i === current ? "当前阶段" : i < current ? "已完成" : i === current + 1 ? "下一站" : "待开始";
  const edge = (i: number) => (i === 0 ? " · 起点" : i === last ? " · 终点" : "");
  return (
    <div className="stage-container">
      <ol
        aria-label="项目阶段"
        className={cn("stage-track", steps.length > 6 && "stage-long", steps.length === 6 && "stage-six")}
      >
        {steps.map((step, i) => {
          const here = i === current;
          const done = i < current;
          const shortDate = step.on?.slice(0, 4) === steps[0].on?.slice(0, 4);
          return (
            <li key={i} className={cn(done && "passed", here && "here")} aria-current={here ? "step" : undefined}>
              <button
                type="button"
                aria-label={"查看" + step.name + "，" + label(i) + edge(i) + (step.on ? "，" + step.on : "")}
                onClick={() => setSelected(i)}
              >
                <span className="node" aria-hidden>
                  {here ? (
                    <img className="soul-mark" width="19" height="19" src="/anima-small.svg" alt="" />
                  ) : done ? (
                    <Check strokeWidth={2.5} />
                  ) : i === last ? (
                    <Flag />
                  ) : null}
                </span>
                <span className="stage-name">{step.name}</span>
                {step.on && (
                  <time dateTime={step.on}>{shortDate ? step.on.slice(5).replace("-", "/") : step.on}</time>
                )}
              </button>
            </li>
          );
        })}
      </ol>
      <Dialog
        open={!!item}
        onOpenChange={(open) => {
          if (!open) setSelected(undefined);
        }}
      >
        {item && selected !== undefined && (
          <DialogContent className="bg-card sm:max-w-sm">
            <DialogTitle className="break-all pr-5">{item.name}</DialogTitle>
            <DialogDescription>
              第 {selected + 1} / {steps.length} 站 · {label(selected)}
              {edge(selected)}
            </DialogDescription>
            <p>{item.on ? "计划日期 " + item.on : "未设置计划日期"}</p>
            {item.on && selected > current && (
              <p className="text-primary">{deadline(null, item.on, localDate()).label}</p>
            )}
            <p className="break-all text-sm text-muted-foreground">当前位置 · {steps[current].name}</p>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
