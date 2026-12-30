import { Component, Suspense, lazy, useEffect, useState, type ComponentType, type ReactNode } from "react";
import { MotionConfig } from "motion/react";
import { RotateCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { AskHost } from "./components/Ask";
import { Tips } from "./components/Tips";
import { Ringing } from "./shell/Ringing";
import { Frame, Loading } from "./bits";
import { setupState } from "./lib/setup";
import { Mark, Shell } from "./shell/Shell";
import { LIBRARY, LIBRARY_TOOLS } from "./shell/places";
import { useApp } from "./store";

/* Pages arrive as separate files. The rest are fetched while the window is idle, and a page that
   is already here renders in the same frame, so moving around never shows an empty one. */
const waiting: (() => Promise<unknown>)[] = [];
function page<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> {
  let ready: ComponentType<P> | undefined;
  const ask = () => load().then(m => { ready = m.default; return m; });
  const later = lazy(ask) as unknown as ComponentType<P>;
  waiting.push(ask);
  return function Page(props: P) {
    const [Body] = useState<ComponentType<P>>(() => ready ?? later);
    return <Body {...props}/>;
  };
}

const Now = page(() => import("./companion/Now"));
const Shared = page(() => import("./companion/Shared"));
const Companion = page(() => import("./companion/Companion"));
const About = page(() => import("./pages/About"));
const NewCompanion = page(() => import("./companion/NewCompanion"));
const Together = page(() => import("./companion/together/Together"));
const World = page(() => import("./pages/World"));
const Setup = page(() => import("./pages/Setup"));
const Import = page(() => import("./pages/Import"));
const Projects = page(() => import("./pages/Projects"));
const Memories = page(() => import("./pages/Memories"));
const Recall = page(() => import("./pages/Recall"));
const Timeline = page(() => import("./pages/Timeline"));
const Dream = page(() => import("./pages/Dream"));
const General = page(() => import("./pages/General"));
const Connect = page(() => import("./pages/Connect"));
const Knowledge = page(() => import("./pages/Knowledge"));
const People = page(() => import("./pages/People"));
const CommandMenu = lazy(() => import("./shell/CommandMenu"));
const MemoryPeek = lazy(() => import("./pages/Peek").then(m => ({ default: m.MemoryPeek })));
const NewMemory = lazy(() => import("./pages/Peek").then(m => ({ default: m.NewMemory })));

class PageBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="mx-auto max-w-md px-6 py-16 text-center">
      <h1 className="text-xl font-semibold">这个页面暂时无法打开</h1>
      <p className="mb-5 mt-3 text-muted-foreground">请确认 Anima 正在运行。如果刚刚升级了应用，请重新加载窗口。</p>
      <Button onClick={() => location.reload()}>重新加载</Button>
    </div>;
  }
}

function Status() {
  const { ready, error, reload } = useApp();
  return <div className="grid h-full place-items-center px-6 text-center">
    <div className="grid justify-items-center gap-4">
      <Mark size={40}/>
      {error ? <>
        <p>{error}</p>
        <p className="text-sm text-muted-foreground">请从开始菜单或托盘重新打开 Anima，再试一次。</p>
        <Button variant="outline" onClick={() => void reload()}><RotateCw/>重试</Button>
      </> : !ready && <p className="text-sm text-muted-foreground">正在读取记忆…</p>}
    </div>
  </div>;
}

/* Ctrl K and the memory dialogs load on first use, then stay mounted for their closing motion. */
function Overlays() {
  const { cmd, setCmd, peek, creating } = useApp();
  const [used, use] = useState({ cmd: false, peek: false, creating: false });
  useEffect(() => {
    use(u => ({ cmd: u.cmd || cmd, peek: u.peek || !!peek, creating: u.creating || creating }));
  }, [cmd, peek, creating]);
  useEffect(() => {
    const open = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd(true); }
    };
    addEventListener("keydown", open);
    return () => removeEventListener("keydown", open);
  }, [setCmd]);
  return <Suspense fallback={null}>
    {used.cmd && <CommandMenu/>}{used.peek && <MemoryPeek/>}{used.creating && <NewMemory/>}
  </Suspense>;
}

function Library({ page, children }: { page: string; children: ReactNode }) {
  const { overview, mems } = useApp();
  const conflicts = overview.stats.conflict_candidates;
  return <Frame title="记忆库" note={<small>{mems.length} 条</small>} active={page} tabs={LIBRARY}
    tools={LIBRARY_TOOLS.map(t => t.key === "dream" ? { ...t, badge: conflicts } : t)}>{children}</Frame>;
}

export default function App() {
  const { route, ready, go, currentSoul, error, reload, overview, souls } = useApp();
  const [showIntro, setIntro] = useState<boolean>();
  useEffect(() => {
    if (ready && showIntro === undefined) {
      const saved = setupState(overview.owner_id);
      const first = !souls.length && !overview.stats.memories && !overview.stats.events;
      setIntro(!location.hash && (saved ? saved !== "done" : first));
    }
  }, [ready, showIntro, overview, souls]);
  const intro = route.page === "setup" || (showIntro && route.page === "overview" && !location.hash);
  // Both settings URLs share a page so drafts survive in-page navigation.
  const key = intro ? "setup" : route.page === "settings" ? "general"
    : route.page === "companion" ? ["companion", currentSoul?.id, route.tab, route.panel].join("/")
    : route.page === "shared" ? "shared/" + (route.topic ?? (route.level ? "notes" : "all")) : route.page;
  const started = ready && showIntro !== undefined;
  useEffect(() => {
    if (!started) return;
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 300));
    idle(() => { for (const ask of waiting.splice(0)) void ask().catch(() => {}); });
  }, [started]);
  let body: ReactNode;
  if (!started) body = <Status/>;
  else if (intro) body = <Setup onLeave={() => setIntro(false)}/>;
  else switch (route.page) {
    case "overview": body = <Now/>; break;
    case "shared": body = <Shared/>; break;
    case "companion": body = <Companion tab={route.tab} panel={route.panel}/>; break;
    case "together": body = <Together id={route.id}/>; break;
    case "world": body = <World soulId={route.id}/>; break;
    case "new": body = <NewCompanion/>; break;
    case "about": body = <About/>; break;
    case "memories": body = <Library page="memories"><Memories/></Library>; break;
    case "timeline": body = <Library page="timeline"><Timeline/></Library>; break;
    case "dream": body = <Library page="dream"><Dream/></Library>; break;
    case "import": body = <Library page="import"><Import/></Library>; break;
    case "recall": body = <Library page="recall"><Recall/></Library>; break;
    case "knowledge": body = <Knowledge/>; break;
    case "people": body = <People initialSoul={route.soulId} initialPerson={route.personId}/>; break;
    case "projects": body = <Projects projectId={route.projectId} archive={route.archive}/>; break;
    case "vessels": body = <Connect/>; break;
    case "general":
    case "settings": body = <General/>; break;
    default: body = <div className="page page-body text-center">
      <h1 className="mt-10 text-2xl font-semibold">没有这个页面</h1>
      <p className="mb-5 mt-2 text-muted-foreground">地址“{route.page === "missing" ? route.path : ""}”不存在。</p>
      <Button variant="outline" onClick={() => go("me")}>回到首页</Button>
    </div>;
  }
  const notice = ready && error && <div className="border-b bg-card p-2 text-center text-sm text-destructive" role="alert">
    数据未能刷新 · {error} <button onClick={() => void reload()} className="underline">重试</button>
  </div>;
  return <MotionConfig reducedMotion="user">
    <TooltipProvider delayDuration={200}>
      <Shell bare={!started || !!intro} notice={notice}>
        <main className={cn("scroll-thin", started ? "overflow-y-auto" : "overflow-hidden")}>
          {/* Swap routes synchronously. An interrupted exit must never restore a stale page. */}
          {!started ? body : <div key={key} className="leaf">
            <PageBoundary>
              <Suspense fallback={<div className="page page-body"><Loading>正在打开页面…</Loading></div>}>{body}</Suspense>
            </PageBoundary>
          </div>}
        </main>
      </Shell>
      {started && !intro && <Overlays/>}
      {started && !intro && <Ringing/>}
      <AskHost/><Tips/>
      <Toaster position="top-center" offset={14} closeButton/>
    </TooltipProvider>
  </MotionConfig>;
}
