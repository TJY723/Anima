import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { BookMarked, ChevronDown, CircleSlash, FileUp, History, Menu, Moon, Orbit, RotateCw, ScanSearch, Search, Sparkles, Sun, Users } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { Kbd } from "./bits";
import { useApp } from "./store";
import { EASE } from "./motion";
import Home from "./pages/Home";
import Star from "./pages/Star";
import Memories from "./pages/Memories";
import { MemoryPeek, NewMemory } from "./pages/Peek";
import { CharacterList, CharacterPage } from "./pages/Characters";
import Recall from "./pages/Recall";
import Timeline from "./pages/Timeline";
import Import from "./pages/Import";

const NAV: { key: string; label: string; icon: ReactNode }[] = [
  { key: "home", label: "中枢", icon: <Orbit /> },
  { key: "graph", label: "星图", icon: <Sparkles /> },
  { key: "memories", label: "记忆", icon: <BookMarked /> },
  { key: "characters", label: "角色", icon: <Users /> },
  { key: "timeline", label: "时间线", icon: <History /> },
  { key: "import", label: "导入", icon: <FileUp /> },
];
const TOOLS = [{ key: "recall", label: "召回测试", icon: <ScanSearch /> }];
/* features the server reports as not built yet; shown, never clickable */
const CAP_NAME: Record<string, string> = { extraction: "自动提取记忆", dreaming: "梦境（后台整理）", knowledge: "知识库", backup: "完整备份与恢复" };

/* the mark: 久 inside an orbit, one memory travelling on it */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <defs><linearGradient id="mk" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#9cc6ff" /><stop offset="1" stopColor="#3d6fd6" /></linearGradient></defs>
      <rect width="32" height="32" rx="9" fill="#0c1220" />
      <ellipse cx="16" cy="16" rx="12.5" ry="6.2" fill="none" stroke="url(#mk)" strokeWidth="1" transform="rotate(-24 16 16)" />
      <circle cx="26.2" cy="10.8" r="1.7" fill="#cfe2ff" />
      <text x="16" y="21.3" textAnchor="middle" fontSize="15" fill="#e6ebf2">久</text>
    </svg>
  );
}

function Unbuilt() {
  const { overview } = useApp();
  const off = Object.entries(overview?.capabilities ?? {}).filter(([, c]) => !c.available);
  if (!off.length) return null;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-[12px] font-normal text-faint">还没有实现</DropdownMenuLabel>
      {off.map(([k, c]) => (
        <DropdownMenuItem key={k} disabled className="flex-col items-start gap-0">
          <span className="flex items-center gap-2"><CircleSlash className="size-3.5" />{CAP_NAME[k] ?? k}</span>
          {c.reason && <span className="pl-[22px] text-[11.5px]">{c.reason}</span>}
        </DropdownMenuItem>
      ))}
    </>
  );
}

/* top navigation: one line of words; the active one carries a thin underline that glides */
function TopNav({ overlay }: { overlay: boolean }) {
  const { route, go, setCmd, dark, setDark } = useApp();
  const [mob, setMob] = useState(false);
  const on = (k: string) => route.page === k || (k === "characters" && route.page === "character");
  const to = (r: string) => { go(r); setMob(false); };
  return (
    <header className={cn("relative z-30 flex h-14 shrink-0 items-center gap-4 px-4 md:px-7", overlay ? "absolute inset-x-0 top-0" : "border-b")}>
      <button onClick={() => to("home")} className="flex items-center gap-2.5" aria-label="回到中枢">
        <Mark size={26} />
        <span className="text-[15px] font-semibold tracking-wide">久忆</span>
        <span className="hidden font-mono text-[11px] text-faint sm:inline">JiuRecall</span>
      </button>
      <nav className="mx-auto hidden items-center gap-6 text-[13.5px] lg:flex" aria-label="主导航">
        {NAV.map((x) => (
          <button key={x.key} onClick={() => to(x.key)} aria-current={on(x.key) ? "page" : undefined} className={cn("relative py-1.5 transition-colors", on(x.key) ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {x.label}
            {on(x.key) && <motion.span layoutId="nav-line" className="absolute inset-x-0 -bottom-0.5 h-px bg-primary shadow-[0_0_8px_var(--glow)]" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger className={cn("flex items-center gap-1 py-1.5 outline-none transition-colors", route.page === "recall" ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            工具<ChevronDown className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" className="w-64">
            {TOOLS.map((t) => <DropdownMenuItem key={t.key} onSelect={() => to(t.key)}>{t.icon}{t.label}</DropdownMenuItem>)}
            <Unbuilt />
          </DropdownMenuContent>
        </DropdownMenu>
      </nav>
      <div className="ml-auto flex items-center gap-2 lg:ml-0">
        <button onClick={() => setCmd(true)} className="hidden h-8 items-center gap-2 rounded-full border bg-[var(--hover)] pl-3 pr-1.5 text-[13px] text-muted-foreground transition-colors hover:text-foreground sm:flex">
          <Search className="size-3.5" />搜索记忆<Kbd>Ctrl K</Kbd>
        </button>
        <button aria-label={dark ? "切换到银白（浅色）" : "切换到夜档（深色）"} title={dark ? "切换到银白（浅色）" : "切换到夜档（深色）"} onClick={() => setDark(!dark)} className="grid size-8 place-items-center rounded-full border text-muted-foreground transition-colors hover:text-foreground">
          <motion.span key={String(dark)} initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} className="block">{dark ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}</motion.span>
        </button>
        <button className="grid size-8 place-items-center rounded-full border lg:hidden" aria-label="打开导航" onClick={() => setMob(true)}><Menu className="size-4" /></button>
      </div>
      <AnimatePresence>
        {mob && (
          <motion.div className="fixed inset-0 z-40 lg:hidden" onClick={() => setMob(false)} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
            <div className="absolute inset-0 bg-black/60" />
            <motion.nav className="absolute inset-y-0 right-0 flex w-[260px] flex-col gap-0.5 border-l bg-background p-4 text-foreground" onClick={(e) => e.stopPropagation()} initial={{ x: 280 }} animate={{ x: 0 }} exit={{ x: 280 }} transition={{ duration: 0.28, ease: EASE }} aria-label="导航">
              {[...NAV, ...TOOLS].map((x, i) => (
                <button key={x.key} onClick={() => to(x.key)} className={cn("flex h-10 items-center gap-3 rounded-lg px-3 text-left text-[14.5px] [&>svg]:size-4", i === NAV.length && "mt-4", on(x.key) ? "bg-[var(--pill)] text-foreground" : "text-muted-foreground")}>
                  {x.icon}{x.label}
                </button>
              ))}
              <button onClick={() => { setMob(false); setCmd(true); }} className="mt-4 flex h-10 items-center gap-3 rounded-lg border px-3 text-[14px] text-muted-foreground"><Search className="size-4" />搜索记忆</button>
            </motion.nav>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}

function CommandMenu() {
  const { cmd, setCmd, go, mems, chars, setPeek } = useApp();
  const pick = (f: () => void) => { setCmd(false); f(); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd(true); } };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [setCmd]);
  return (
    <CommandDialog open={cmd} onOpenChange={setCmd} title="搜索" description="搜索记忆、角色和页面">
      <CommandInput placeholder="搜索记忆、角色、页面……" />
      <CommandList>
        <CommandEmpty>没有找到。</CommandEmpty>
        <CommandGroup heading="记忆">
          {mems.slice(0, 400).map((m) => (
            <CommandItem key={m.id} value={m.content + " " + m.id} onSelect={() => pick(() => setPeek(m.id))}><BookMarked /><span className="truncate">{m.content}</span></CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="角色">
          {chars.map((c) => <CommandItem key={c.id} value={"角色 " + c.name} onSelect={() => pick(() => go(`characters/${c.id}`))}><Users />{c.name}</CommandItem>)}
        </CommandGroup>
        <CommandGroup heading="页面">
          {[...NAV, ...TOOLS].map((n) => <CommandItem key={n.key} value={"页面 " + n.label} onSelect={() => pick(() => go(n.key))}>{n.icon}{n.label}</CommandItem>)}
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
            <p className="mt-1 text-[13px] text-muted-foreground">久忆服务需要在这台电脑上运行（双击 start.bat）。</p>
            <button onClick={() => void reload()} className="mx-auto mt-4 flex h-8 items-center gap-1.5 rounded-full border px-3.5 text-[13px] hover:bg-hover"><RotateCw className="size-3.5" />重试</button>
          </>
        ) : !ready && <p className="mt-4 text-[13.5px] text-muted-foreground">正在读取记忆……</p>}
      </div>
    </div>
  );
}

export default function App() {
  const { route, ready, go } = useApp();
  const key = route.page === "character" ? "c/" + route.id : route.page;
  const full = ready && (route.page === "home" || route.page === "graph");
  let body: ReactNode;
  if (!ready) body = <Status />;
  else switch (route.page) {
    case "home": body = <Home />; break;
    case "graph": body = <Star />; break;
    case "memories": body = <Memories />; break;
    case "characters": body = <CharacterList />; break;
    case "character": body = <CharacterPage id={route.id} />; break;
    case "recall": body = <Recall />; break;
    case "timeline": body = <Timeline />; break;
    case "import": body = <Import />; break;
    default: body = (
      <div className="mx-auto max-w-[680px] px-5 pt-16 text-center">
        <h1 className="text-[24px] font-light">没有这个页面</h1>
        <p className="mt-2 text-muted-foreground">地址“{route.page === "missing" ? route.path : ""}”不存在。</p>
        <button onClick={() => go("home")} className="mt-4 text-primary hover:underline">回到中枢</button>
      </div>
    );
  }
  return (
    <MotionConfig reducedMotion="user">
      <TooltipProvider delayDuration={200}>
        <div className="relative flex h-full flex-col">
          <TopNav overlay={full} />
          <main className={cn("scroll-thin min-h-0 flex-1", full || !ready ? "overflow-hidden" : "overflow-y-auto")}>
            {/* the loading screen sits outside the page transition, so data shows the moment it arrives */}
            {!ready ? body : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div key={key} className={full ? "h-full" : undefined} initial={{ opacity: 0, y: full ? 0 : 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.22, ease: EASE }}>{body}</motion.div>
              </AnimatePresence>
            )}
          </main>
        </div>
        {ready && <><CommandMenu /><MemoryPeek /><NewMemory /></>}
        <Toaster position="bottom-left" />
      </TooltipProvider>
    </MotionConfig>
  );
}
