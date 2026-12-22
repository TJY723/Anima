import { useState, type ReactNode } from "react";
import { BookHeart, ChevronDown, Check, Ellipsis, Feather, LockKeyhole, Moon, Plus, Search, Settings2, Sun } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { lockSession } from "../access";
import type { SoulProfile } from "../api";
import { Kbd } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { moodLabel } from "../lib/soulHome";
import { useApp } from "../store";
import { PLACES, companionTab, companionTabs } from "./places";
import "./shell.css";
import "./parts.css";

export function Mark({ size = 30 }: { size?: number }) {
  return <img src="/anima.svg" width={size} height={size} alt="" className="soul-mark shrink-0" />;
}

/* Changing companion keeps the page that is open, when the other one has it too. */
function useSwitch() {
  const { route, go } = useApp();
  return (soul: SoulProfile) => {
    const tabs = companionTabs(soul), open = companionTab(route);
    go((tabs.find(t => t.key === open) ?? tabs[0]).to);
  };
}

const moodOf = (soul: SoulProfile) => soul.modules.affect ? moodLabel(soul.affect.mood) : "记忆";

function Brand() {
  const { go, currentSoul, overview } = useApp();
  return <button className="brand" aria-label="回到首页" onClick={() => go(currentSoul ? "me/" + currentSoul.id : "me")}>
    <Mark/>Anima{overview.preview_mode && <small className="trial-mark" title="独立保存，与日常记忆库分开">试用</small>}
  </button>;
}

function Menu({ done }: { done?: () => void }) {
  const { route, go, souls, currentSoul, overview, dark, setDark, setCreating, setCmd } = useApp();
  const change = useSwitch();
  const inside = !!companionTab(route);
  const conflicts = overview.stats.conflict_candidates ?? 0;
  const visit = (path: string) => { done?.(); go(path); };
  return <>
    <div className="side-tools">
      <button className="side-search" onClick={() => { done?.(); setCmd(true); }} title="搜索记忆和项目 (Ctrl K)" aria-label="搜索记忆和项目">
        <Search/><span>搜索</span><Kbd>Ctrl K</Kbd>
      </button>
      <button className="side-add" onClick={() => { done?.(); setCreating(true); }}><Feather/>记一件事</button>
    </div>
    <nav aria-label="主导航" className="side-nav">
      <h2>伙伴<button aria-label="新建伙伴" title="新建伙伴" onClick={() => visit("new-soul")}
        aria-current={route.page === "new" ? "page" : undefined}><Plus/></button></h2>
      <div className="side-souls scroll-thin">
        {souls.map(s => <button key={s.id} title={s.name} aria-current={inside && s.id === currentSoul?.id ? "page" : undefined}
          onClick={() => { done?.(); change(s); }}>
          <SoulAvatar name={s.name}/><strong>{s.name}</strong><small>{moodOf(s)}</small>
        </button>)}
        {!souls.length && <button onClick={() => visit("new-soul")}><Plus/><strong>新建第一个伙伴</strong></button>}
      </div>
      <h2>我的</h2>
      {PLACES.map(p => <button key={p.key} aria-current={p.pages.includes(route.page) ? "page" : undefined}
        onClick={() => visit(p.key === "people" && currentSoul ? "people/" + currentSoul.id : p.key)}>
        {p.icon}<strong>{p.label}</strong>
        {p.key === "memories" && conflicts > 0 && <i title={conflicts + " 条记忆等你确认"}>{conflicts}</i>}
      </button>)}
    </nav>
    <div className="side-foot">
      <button className="nav-general" aria-label="系统设置" aria-current={["general", "settings"].includes(route.page) ? "page" : undefined}
        onClick={() => visit("general")}><Settings2/><span>系统设置</span></button>
      <button aria-label="切换主题" title={dark ? "切换到浅色模式" : "切换到深色模式"} onClick={() => setDark(!dark)}>{dark ? <Sun/> : <Moon/>}</button>
      <button aria-label="锁定当前窗口" title="锁定当前窗口" onClick={() => void lockSession()}><LockKeyhole/></button>
    </div>
  </>;
}

function PhoneBar() {
  const { currentSoul, souls, go, setCmd, setCreating, overview } = useApp();
  const change = useSwitch();
  return <header className="phone-bar">
    <DropdownMenu>
      <DropdownMenuTrigger className="phone-switch" aria-label={"切换伙伴，当前" + (currentSoul?.name || "尚未创建")}>
        {currentSoul ? <SoulAvatar name={currentSoul.name}/> : <Mark/>}
        <span>{currentSoul?.name || "Anima"}</span><ChevronDown/>
        {overview.preview_mode && <small className="trial-mark">试用</small>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="w-60">
        <DropdownMenuLabel>切换伙伴</DropdownMenuLabel>
        {souls.map(s => <DropdownMenuItem key={s.id} onSelect={() => change(s)}>
          <SoulAvatar name={s.name} size={26}/><span className="truncate">{s.name}</span>
          <span className="text-xs text-muted-foreground">{moodOf(s)}</span>
          {currentSoul?.id === s.id && <Check className="ml-auto"/>}
        </DropdownMenuItem>)}
        <DropdownMenuSeparator/>
        <DropdownMenuItem onSelect={() => go("new-soul")}><Plus/>新建伙伴</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <button aria-label="搜索记忆和项目" onClick={() => setCmd(true)}><Search/></button>
    <button aria-label="记一件事" onClick={() => setCreating(true)}><Feather/></button>
  </header>;
}

function PhoneNav() {
  const { route, go, currentSoul, overview } = useApp();
  const [open, show] = useState(false);
  const tab = companionTab(route);
  const id = currentSoul ? "/" + currentSoul.id : "";
  const [memories, projects] = PLACES;
  const items: { key: string; label: string; icon: ReactNode; on: boolean; to: string }[] = [
    { key: "me", label: "伙伴", icon: <Mark size={20}/>, on: !!tab && tab !== "archive", to: "me" + id },
    { key: "shared", label: "回忆", icon: <BookHeart/>, on: tab === "archive", to: "shared" + id },
    ...[memories, projects].map(p => ({ key: p.key, label: p.label, icon: p.icon, on: p.pages.includes(route.page), to: p.key })),
  ];
  const known = items.some(i => i.on);
  return <>
    <nav className="phone-nav" aria-label="移动导航">
      {items.map(i => <button key={i.key} aria-current={i.on ? "page" : undefined} onClick={() => go(i.to)}>{i.icon}<span>{i.label}</span></button>)}
      <button aria-label="更多" aria-expanded={open} aria-current={known ? undefined : "page"} onClick={() => show(true)}>
        <Ellipsis/><span>更多</span>{overview.stats.conflict_candidates > 0 && <i className="alert-dot"/>}
      </button>
    </nav>
    <Sheet open={open} onOpenChange={show}>
      <SheetContent side="left" className="side-sheet">
        <SheetTitle className="sr-only">全部页面</SheetTitle>
        <SheetDescription className="sr-only">选择伙伴、记忆工具或系统设置</SheetDescription>
        <Brand/><Menu done={() => show(false)}/>
      </SheetContent>
    </Sheet>
  </>;
}

/* The menu never moves: the same places, in the same order, on every page. */
export function Shell({ bare, notice, children }: { bare: boolean; notice?: ReactNode; children: ReactNode }) {
  return <div className="anima-shell" data-bare={bare || undefined}>
    {!bare && <aside className="side"><Brand/><Menu/></aside>}
    <div className="stage">
      {!bare && <PhoneBar/>}
      {notice}
      {children}
      {!bare && <PhoneNav/>}
    </div>
  </div>;
}
