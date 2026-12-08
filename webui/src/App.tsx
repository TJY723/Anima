import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { BookMarked, BookOpen, ChevronDown, CircleSlash, Cpu, FileUp, Flame, History, Menu, Moon, MoonStar, RotateCw, ScanSearch, Search, Settings2, Sparkles, Sun, Users, Waypoints } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Toaster } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { Kbd } from "./bits";
import { useApp } from "./store";
import { EASE } from "./motion";
import Home from "./pages/Home";
import SoulView from "./pages/SoulView";
import Memories from "./pages/Memories";
import { MemoryPeek, NewMemory } from "./pages/Peek";
import { CharacterList, CharacterPage } from "./pages/Characters";
import Recall from "./pages/Recall";
import Timeline from "./pages/Timeline";
import Import from "./pages/Import";
import Dream from "./pages/Dream";
import Settings from "./pages/Settings";
import Connect from "./pages/Connect";
import Knowledge from "./pages/Knowledge";

const NAV: { key: string; label: string; icon: ReactNode }[] = [
  { key: "home", label: "灵枢", icon: <Flame /> },
  { key: "soul", label: "灵境", icon: <Sparkles /> },
  { key: "memories", label: "记忆", icon: <BookMarked /> },
  { key: "knowledge", label: "知识库", icon: <BookOpen /> },
  { key: "characters", label: "角色", icon: <Users /> },
  { key: "vessels", label: "容器", icon: <Waypoints /> },
  { key: "dream", label: "梦境", icon: <MoonStar /> },
];
const TOOLS = [
  { key: "import", label: "导入聊天", icon: <FileUp /> },
  { key: "timeline", label: "时间线", icon: <History /> },
  { key: "recall", label: "召回测试", icon: <ScanSearch /> },
  { key: "settings", label: "模型与设置", icon: <Settings2 /> },
];
/* features the server reports as not built yet; shown, never clickable */
const CAP_NAME: Record<string, string> = { extraction: "自动提取记忆", dreaming: "梦境（后台整理）", knowledge: "知识库", backup: "完整备份与恢复" };

/* Anima Soul Mark: a serene breathing luminous droplet cradled inside a gentle halo */
export function Mark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden className="shrink-0">
      <defs>
        <radialGradient id="anima-bg" cx="50%" cy="42%" r="62%">
          <stop offset="0%" stopColor="#142834" />
          <stop offset="100%" stopColor="#080c15" />
        </radialGradient>
        <linearGradient id="anima-wisp" x1="50%" y1="12%" x2="50%" y2="92%">
          <stop offset="0%" stopColor="#f5e3be" />
          <stop offset="48%" stopColor="#7fd6ca" />
          <stop offset="100%" stopColor="#467ec4" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="10" fill="url(#anima-bg)" />
      <circle cx="16" cy="17" r="10.2" fill="none" stroke="#7fd6ca" strokeOpacity="0.26" strokeWidth="1" />
      <path
        d="M16 6.2 C19.8 11.4, 22.4 14.9, 22.4 18.6 C22.4 22.2, 19.6 25.2, 16 25.2 C12.4 25.2, 9.6 22.2, 9.6 18.6 C9.6 14.9, 12.2 11.4, 16 6.2 Z"
        fill="url(#anima-wisp)"
        fillOpacity="0.92"
      />
      <circle cx="16" cy="18.8" r="2.6" fill="#fffaf0" fillOpacity="0.92" />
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
  const { route, go, setCmd, dark, setDark, overview } = useApp();
  const [mob, setMob] = useState(false);
  /* Quiet by default: only surface a subtle top-nav dot when a real conflict needs human decision */
  const conflictCount = overview?.stats?.conflict_candidates ?? 0;
  const on = (k: string) => route.page === k || (k === "characters" && route.page === "character");
  const toolActive = TOOLS.some((t) => t.key === route.page);
  const to = (r: string) => { go(r); setMob(false); };
  return (
    <header className={cn("relative z-30 flex h-14 shrink-0 items-center gap-4 px-4 md:px-7", overlay ? "absolute inset-x-0 top-0" : "border-b")}>
      <button onClick={() => to("home")} className="flex items-center gap-2.5" aria-label="回到灵枢">
        <Mark size={26} />
        <span className="soul-serif text-[16px] font-medium tracking-wide">Anima</span>
        <span className="hidden text-[11.5px] text-faint sm:inline">灵息</span>
      </button>
      <nav className="mx-auto hidden items-center gap-6 text-[13.5px] lg:flex" aria-label="主导航">
        {NAV.map((x) => (
          <button key={x.key} onClick={() => to(x.key)} aria-current={on(x.key) ? "page" : undefined} className={cn("relative flex items-center gap-1.5 py-1.5 transition-colors", on(x.key) ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
            {x.label}
            {x.key === "dream" && conflictCount > 0 && (
              <span className="rounded-full bg-[#f0b45c]/20 px-1.5 font-mono text-[10.5px] leading-4 text-[#d9952b] dark:text-[#f0b45c]">{conflictCount}</span>
            )}
            {on(x.key) && <motion.span layoutId="nav-line" className="absolute inset-x-0 -bottom-0.5 h-px bg-primary shadow-[0_0_8px_var(--glow)]" transition={{ type: "spring", stiffness: 500, damping: 40 }} />}
          </button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger className={cn("flex items-center gap-1 py-1.5 outline-none transition-colors", toolActive ? "text-foreground" : "text-muted-foreground hover:text-foreground")}>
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
        <button aria-label={dark ? "切换到素瓷微光（浅色）" : "切换到幽夜灵息（深色）"} title={dark ? "切换到素瓷微光（浅色）" : "切换到幽夜灵息（深色）"} onClick={() => setDark(!dark)} className="grid size-8 place-items-center rounded-full border text-muted-foreground transition-colors hover:text-foreground">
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
  const { cmd, setCmd, go, mems, chars, agents, setPeek } = useApp();
  const pick = (f: () => void) => { setCmd(false); f(); };
  useEffect(() => {
    const f = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setCmd(true); } };
    addEventListener("keydown", f); return () => removeEventListener("keydown", f);
  }, [setCmd]);
  return (
    <CommandDialog open={cmd} onOpenChange={setCmd} title="搜索" description="搜索记忆、角色、工具和页面">
      <CommandInput placeholder="搜索记忆、角色、工具、页面……" />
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
        {agents.length > 0 && (
          <CommandGroup heading="工具与 Agent">
            {agents.map((a) => <CommandItem key={a.id} value={"工具 " + a.name + " " + a.platform} onSelect={() => pick(() => go(`memories/owners/${a.id}`))}><Cpu />{a.name}</CommandItem>)}
          </CommandGroup>
        )}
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
            <p className="mt-1 text-[13px] text-muted-foreground">Anima服务需要在这台电脑上运行（双击 start.bat）。</p>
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
  const full = ready && (route.page === "home" || route.page === "soul");
  let body: ReactNode;
  if (!ready) body = <Status />;
  else switch (route.page) {
    case "home": body = <Home />; break;
    case "soul": body = <SoulView />; break;
    case "memories": body = <Memories />; break;
    case "knowledge": body = <Knowledge />; break;
    case "dream": body = <Dream />; break;
    case "characters": body = <CharacterList />; break;
    case "character": body = <CharacterPage id={route.id} />; break;
    case "vessels": body = <Connect />; break;
    case "recall": body = <Recall />; break;
    case "timeline": body = <Timeline />; break;
    case "import": body = <Import />; break;
    case "settings": body = <Settings />; break;
    default: body = (
      <div className="mx-auto max-w-[680px] px-5 pt-16 text-center">
        <h1 className="text-[24px] font-light">没有这个页面</h1>
        <p className="mt-2 text-muted-foreground">地址“{route.page === "missing" ? route.path : ""}”不存在。</p>
        <button onClick={() => go("home")} className="mt-4 text-primary hover:underline">回到灵枢</button>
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
