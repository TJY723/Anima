import { Component, Suspense, lazy, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { MotionConfig, motion, useReducedMotion } from "motion/react";
import { lockSession } from "./access";
import { LockKeyhole, Settings as Cog, ContactRound, FolderOpen, Feather, Plus, Check } from "lucide-react";
import { BookMarked, BookOpen, ChevronDown, CircleSlash, Cpu, FileUp, Flame, History, Moon, MoonStar, RotateCw, ScanSearch, Search, Settings2, Sun, Users, Waypoints } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { Kbd } from "./bits";
import { useApp } from "./store";
import { EASE } from "./motion";
import { OverviewPage, SharedPage } from "./pages/Overview";
import { personalMemories, matchProject } from "./lib/personal";
import { useProjects } from "./lib/useProjects";
import { moodLabel } from "./lib/soulHome";
import { SoulAvatar, toneOf } from "./components/SoulAvatar";
import "./soul.css";
import "./home-nav.css";
import "./setup.css";
import Setup, { setupState } from "./pages/Setup";
import { MemoryPeek, NewMemory } from "./pages/Peek";
import Import from "./pages/Import";
import Projects from "./pages/Projects";

const Home = lazy(() => import("./pages/Home"));
const Memories = lazy(() => import("./pages/Memories"));
const Recall = lazy(() => import("./pages/Recall"));
const Timeline = lazy(() => import("./pages/Timeline"));
const Dream = lazy(() => import("./pages/Dream"));
const General = lazy(() => import("./pages/General"));
const Connect = lazy(() => import("./pages/Connect"));
const Knowledge = lazy(() => import("./pages/Knowledge"));
const People = lazy(() => import("./pages/People"));
const CharacterList = lazy(() => import("./pages/Characters").then(m => ({ default: m.CharacterList })));
const CharacterPage = lazy(() => import("./pages/Characters").then(m => ({ default: m.CharacterPage })));

class PageBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div role="alert" className="mx-auto max-w-md px-6 py-16 text-center">
      <h1 className="text-xl font-medium">这个页面暂时无法打开</h1>
      <p className="mt-3 text-sm text-muted-foreground">请确认 Anima 正在运行。如果刚刚升级了应用，请重新加载窗口。</p>
      <button onClick={() => location.reload()} className="mt-5 rounded-full bg-primary px-4 py-2 text-sm text-primary-foreground">重新加载</button>
    </div>;
  }
}

const NAV = [
  { key: "me", label: "灵魂", icon: <Feather /> },
  { key: "shared", label: "共同记忆", icon: <BookOpen /> },
  { key: "projects", label: "我的项目", icon: <FolderOpen /> },
  { key: "vessels", label: "连接应用", icon: <Waypoints /> },
];
const TOOLS = [
  { key: "workbench", label: "伙伴档案", icon: <Flame /> },
  { key: "people", label: "人物与友人档案", icon: <ContactRound /> },
  { key: "memories", label: "全部记忆管理", icon: <BookMarked /> },
  { key: "characters", label: "角色档案与人格", icon: <Users /> },
  { key: "knowledge", label: "资料库", icon: <BookOpen /> },
  { key: "dream", label: "自动整理", icon: <MoonStar /> },
  { key: "import", label: "导入聊天记录", icon: <FileUp /> },
  { key: "timeline", label: "对话时间线", icon: <History /> },
  { key: "recall", label: "召回效果对比", icon: <ScanSearch /> },
  { key: "general", label: "系统设置", icon: <Cog /> },
  { key: "settings", label: "模型与备份", icon: <Settings2 /> },
  { key: "setup", label: "新手引导", icon: <Flame /> },
];

function Mark({ size = 34 }: { size?: number }) {
  return <img src="/anima.svg" width={size} height={size} alt="" className="soul-mark shrink-0" />;
}

/* features the server reports as not built yet; shown, never clickable */
const CAP_NAME: Record<string, string> = { extraction: "自动提取记忆", dreaming: "梦境（后台整理）", knowledge: "知识库", backup: "完整备份与恢复" };

function Unbuilt() {
  const { overview } = useApp();
  const off = Object.entries(overview?.capabilities ?? {}).filter(([, c]) => !c.available);
  if (!off.length) return null;
  return (
    <>
      <h3>还没有实现</h3>
      {off.map(([k, c]) => (
        <div key={k} className="text-sm text-muted-foreground">
          <span className="flex items-center gap-2"><CircleSlash className="size-3.5" />{CAP_NAME[k] ?? k}</span>
          {c.reason && <span className="pl-[22px] text-[11.5px]">{c.reason}</span>}
        </div>
      ))}
    </>
  );
}

function useDestination() {
  const { currentSoul, go } = useApp();
  return (page: string) => go(currentSoul && ["people", "workbench", "shared", "me"].includes(page)
    ? page + "/" + currentSoul.id : page);
}

const toolSections = [
  { title: "伙伴与人物", keys: ["workbench", "people", "characters"] },
  { title: "记忆与资料", keys: ["memories", "knowledge", "import", "timeline", "recall"] },
];

function SystemTools() {
  const { overview } = useApp();
  const to = useDestination();
  const conflicts = overview.stats.conflict_candidates ?? 0;
  return <div className="system-menu">
    {toolSections.map(group => <section key={group.title}>
      <h3>{group.title}</h3>
      <div>{TOOLS.filter(tool => group.keys.includes(tool.key)).map(tool =>
        <button key={tool.key} onClick={() => to(tool.key)}>{tool.icon}{tool.label}</button>
      )}</div>
    </section>)}
    <Unbuilt />
    {conflicts > 0 && <button onClick={() => to("dream")}>{conflicts} 条记忆冲突待确认</button>}
  </div>;
}

function SystemMenu() {
  const { overview, route, go } = useApp();
  const active = route.page === "general" || route.page === "settings" ? "page" : undefined;
  const gear = <><Cog/>{overview.stats.conflict_candidates > 0 && <i className="alert-dot"/>}</>;
  return <>
    <button className="nav-general" aria-current={active} aria-label="系统设置" title="系统设置"
      onClick={() => go("general")}>{gear}</button>
    <DropdownMenu>
      <DropdownMenuTrigger className="mobile-settings" aria-label="更多" title="系统设置">{gear}</DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>系统设置</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => go("general")}><Cog/>常规与外观</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go("settings")}><Settings2/>模型与备份</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => go("setup")}><Flame/>新手引导</DropdownMenuItem>
        <DropdownMenuSeparator/>
        <DropdownMenuItem onSelect={() => void lockSession()}><LockKeyhole/>锁定当前窗口</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  </>;
}

function TopNav() {
  const { route, go, ready, currentSoul, souls, setCreating, setCmd, overview, selectSoul, dark, setDark } = useApp();
  const to = useDestination();
  const active = route.page === "overview" ? "me" : route.page;
  function switchTo(id: string) {
    if (route.page === "projects") selectSoul(id);
    else if (route.page === "people") go("people/" + id + (route.personId ? "/" + route.personId : ""));
    else if (route.page === "home") go("workbench/" + id + (route.playground ? "/playground" : ""));
    else go((route.page === "shared" ? "shared/" : "me/") + id);
  }
  const links = NAV.map(n => <button key={n.key} onClick={() => to(n.key)} aria-current={active === n.key ? "page" : undefined}>
    {n.icon}<span>{n.label}</span>
  </button>);
  return <>
    <header className="soul-nav" data-home={active === "me"}>
      <div className="soul-wrap nav-inner">
        <div className="nav-brand">
          <button onClick={() => to("me")} className="wordmark" aria-label="回到首页"><Mark />Anima{ready && overview.preview_mode &&
            <small className="trial-mark" title="独立保存，与日常记忆库分开">试用</small>}</button>
          {ready && <DropdownMenu>
            <DropdownMenuTrigger className="nav-switch" aria-label={"切换灵魂，当前" + (currentSoul?.name || "尚未创建")}>
              {currentSoul && <SoulAvatar name={currentSoul.name} />}
              <span className="truncate">{currentSoul?.name || "选择灵魂"}</span><ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" sideOffset={10} className="w-60 rounded-xl">
              <DropdownMenuLabel>切换灵魂</DropdownMenuLabel>
              {souls.map(s => <DropdownMenuItem key={s.id} onSelect={() => switchTo(s.id)}>
                <SoulAvatar name={s.name} /><span className="truncate">{s.name}</span>
                <span className="max-w-20 shrink-0 truncate text-xs text-muted-foreground">{s.modules.affect ? moodLabel(s.affect.mood) : "记忆"}</span>
                {currentSoul?.id === s.id && <Check className="ml-auto" />}
              </DropdownMenuItem>)}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => go("new-soul")}><Plus />新建灵魂</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => go("workbench/owner_card")}><ContactRound />我的基础名片</DropdownMenuItem>
              <DropdownMenuItem onSelect={() => to("workbench")}><Flame />伙伴档案</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>}
        </div>
        {ready && <><nav className="nav-tabs" aria-label="主导航">{links}</nav>
          <div className="nav-actions">
            <button className="nav-search" aria-label="搜索记忆和项目" title="搜索记忆和项目 (Ctrl K)" onClick={() => setCmd(true)}>
              <Search /><span>搜索</span><Kbd>Ctrl K</Kbd>
            </button>
            {!["shared","me"].includes(active) && <button className="nav-add" aria-label="记一件事" onClick={() => setCreating(true)}><Plus /><span>记一件事</span></button>}
            <button className="nav-theme" aria-label="切换主题" title={dark ? "切换到浅色模式" : "切换到深色模式"}
              onClick={() => setDark(!dark)}>{dark ? <Sun /> : <Moon />}</button>
            <SystemMenu />
          </div>
        </>}
      </div>
    </header>
    {ready && <nav className="nav-bottom" aria-label="移动导航">{links}</nav>}
  </>;
}

function CommandMenu() {
  const { cmd, setCmd, go, mems, chars, agents, setPeek, currentSoul, overview, route } = useApp();
  const { rows, error } = useProjects(cmd);
  const to = useDestination();
  const [term, setTerm] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!cmd) { setTerm(""); setAll(false); }
    else if (route.page === "memories") setAll(true);
  }, [cmd, route.page]);
  const query = term.trim().toLowerCase();
  const pool = !cmd ? [] : all ? mems : personalMemories(mems, currentSoul, overview.global_namespace_id, true);
  const matches = pool.filter(m => m.content.toLowerCase().includes(query));
  const pick = (f: () => void) => { setCmd(false); f(); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd(true); } };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [setCmd]);
  return (
    <CommandDialog open={cmd} onOpenChange={setCmd} title="搜索" description="搜索记忆、项目、角色、工具和页面">
      <CommandInput value={term} onValueChange={setTerm} placeholder="搜索记忆、项目、角色、工具或页面…" />
      <label className="flex items-center gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
        <input type="checkbox" className="accent-primary" checked={all} onChange={e => setAll(e.target.checked)} />
        搜索所有空间的记忆
        <span className="ml-auto truncate">{all ? "管理视图" : currentSoul?.name || "关于我"} · {matches.length} 条</span>
      </label>
      {error && <p role="alert" className="px-4 text-destructive">项目加载失败 · {error}</p>}
      <CommandList>
        <CommandEmpty>没有找到。</CommandEmpty>
        <CommandGroup heading={matches.length > 60 ? "记忆 · 前 60 条，输入更多文字缩小范围" : "记忆"}>
          {matches.slice(0, 60).map((m) => (
            <CommandItem key={m.id} value={m.content + " " + m.id} onSelect={() => pick(() => setPeek(m.id))}><BookMarked /><span className="truncate">{m.content}</span></CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="我的项目">
          {cmd && rows?.map(p => {
            const group = matchProject(p, query);
            if (!group) return null;
            // cmdk re-indexes on value changes. Register the matched query, not the private handoff text.
            return <CommandItem key={p.id} value={["项目",p.title,p.id,query].join(" ")}
              onSelect={() => pick(() => go("projects/" + p.id + (group === "archive" ? "/archive" : "")))}>
              <FolderOpen /><span className="truncate">{p.title}</span>
              {group === "archive" && <span className="ml-auto text-xs">已归档</span>}
            </CommandItem>;
          })}
        </CommandGroup>
        <CommandGroup heading="角色">
          {chars.map((c) => <CommandItem key={c.id} value={"角色 " + c.name} onSelect={() => pick(() => go(`characters/${c.id}`))}><Users />{c.name}</CommandItem>)}
        </CommandGroup>
        {agents.length > 0 && (
          <CommandGroup heading="工具与 Agent">
            {agents.map((a) => <CommandItem key={a.id} value={"工具 " + a.name + " " + a.platform} onSelect={() => pick(() => go(`memories/owners/${a.id}`))}><Cpu />{a.name}</CommandItem>)}
          </CommandGroup>
        )}
        <CommandGroup heading="页面">
          {[...NAV, ...TOOLS].map((n) => <CommandItem key={n.key} value={"页面 " + n.label} keywords={n.key === "general" ? ["通用设置", "常规与外观", "开机自启动", "登录自启", "静默启动", "托盘", "外观", "深色模式", "服务状态"] : undefined} onSelect={() => pick(() => to(n.key))}>{n.icon}{n.label}</CommandItem>)}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}

function Status() {
  const { ready, error, reload } = useApp();
  return (
    <div className="grid h-full place-items-center px-6 text-center">
      <div>
        <Mark size={40} />
        {error ? (
          <>
            <p className="mt-4 text-[15px]">{error}</p>
            <p className="mt-1 text-[13px] text-muted-foreground">请从开始菜单或托盘重新打开 Anima，再试一次。</p>
            <button onClick={() => void reload()} className="mx-auto mt-4 flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-[13px] hover:bg-hover"><RotateCw className="size-3.5" />重试</button>
          </>
        ) : !ready && <p className="mt-4 text-[13.5px] text-muted-foreground">正在读取记忆……</p>}
      </div>
    </div>
  );
}

export default function App() {
  const { route, ready, go, currentSoul: appSoul, error, reload, overview, souls } = useApp();
  // Radix menus and dialogs are mounted outside the app shell.
  useLayoutEffect(() => {
    const html = document.documentElement;
    if (appSoul) html.dataset.tone = toneOf(appSoul.name);
    return () => { delete html.dataset.tone; };
  }, [appSoul?.name]);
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
  const key = intro ? "setup" : route.page === "settings" ? "general" : route.page === "character" ? "c/" + route.id : route.page === "home"
    ? ["workbench", route.soulId, route.playground, route.create, route.panel].join("/") : route.page === "shared" ? "shared/" + (route.topic ?? (route.notes ? "notes" : "all")) : route.page;
  const reduced = useReducedMotion();
  let body: ReactNode;
  if (!ready || showIntro === undefined) body = <Status />;
  else if (intro) body = <Setup onLeave={() => setIntro(false)} />;
  else switch (route.page) {
    case "overview": body = <OverviewPage />; break;
    case "shared": body = <SharedPage />; break;
    case "home": body = <Home initialSoulId={route.soulId || appSoul?.id} playground={route.playground} panel={route.panel} create={route.create} />; break;
    case "memories": body = <Memories />; break;
    case "knowledge": body = <Knowledge />; break;
    case "people": body = <People initialSoul={route.soulId} initialPerson={route.personId} />; break;
    case "projects": body = <Projects projectId={route.projectId} archive={route.archive} />; break;
    case "dream": body = <Dream />; break;
    case "characters": body = <CharacterList />; break;
    case "character": body = <CharacterPage id={route.id} />; break;
    case "vessels": body = <Connect />; break;
    case "recall": body = <Recall />; break;
    case "timeline": body = <Timeline />; break;
    case "import": body = <Import />; break;
    case "general":
    case "settings": body = <General><SystemTools/></General>; break;
    default: body = (
      <div className="mx-auto max-w-[680px] px-5 pt-16 text-center">
        <h1 className="text-[24px] font-light">没有这个页面</h1>
        <p className="mt-2 text-muted-foreground">地址“{route.page === "missing" ? route.path : ""}”不存在。</p>
        <button onClick={() => go("me")} className="mt-4 text-primary hover:underline">回到灵魂首页</button>
      </div>
    );
  }
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={200}>
        <div className="anima-shell relative flex h-full flex-col">
          {!intro && showIntro !== undefined && <TopNav />}
          {ready && error && <div className="bg-card p-2 text-center text-sm text-destructive" role="alert">
            数据未能刷新 · {error} <button onClick={() => void reload()} className="underline">重试</button>
          </div>}
          <main className={cn("scroll-thin min-h-0 flex-1", !ready ? "overflow-hidden" : "overflow-y-auto")}>
            {/* Swap routes synchronously. An interrupted exit must never restore a stale page. */}
            {!ready ? body : (
              <motion.div key={key} initial={reduced ? false : { opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18, ease: EASE }}>
                <PageBoundary>
                  <Suspense fallback={<p role="status" className="py-16 text-center text-sm text-muted-foreground">正在打开页面…</p>}>
                    {body}
                  </Suspense>
                </PageBoundary>
              </motion.div>
            )}
          </main>
        </div>
        {ready && !intro && <><CommandMenu /><MemoryPeek /><NewMemory /></>}
        <Toaster position={route.page === "memories" ? "top-right" : "bottom-left"} closeButton />
      </TooltipProvider>
    </MotionConfig>
  );
}
