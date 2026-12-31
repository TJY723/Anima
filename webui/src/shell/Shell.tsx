import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Check, CircleArrowUp, Ellipsis, Feather, LockKeyhole, MessageCircle, MessagesSquare, Moon, Plus, Search, Settings2, Sun } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { lockSession } from "../access";
import type { SoulProfile } from "../api";
import { Kbd } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { useUpdates } from "../components/useUpdates";
import { useGlide } from "../feel";
import { moodLabel } from "../lib/soulHome";
import { useApp } from "../store";
import { SIDES, companionTab, companionTabs, type Place } from "./places";
import "./shell.css";
import "./parts.css";

export function Mark({ size = 30 }: { size?: number }) {
  return <img src="/anima.svg" width={size} height={size} alt="" className="soul-mark shrink-0" />;
}

const pathOf = (p: Place, soul?: SoulProfile) => soul && ["people", "shared"].includes(p.key) ? p.key + "/" + soul.id : p.key;

/* Changing companion keeps the page that is open, when the other one has it too. */
function useSwitch() {
  const { route, go } = useApp();
  return (soul: SoulProfile) => {
    const tabs = companionTabs(soul), open = companionTab(route);
    go((tabs.find(t => t.key === open) ?? tabs[0]).to);
  };
}

const moodOf = (soul: SoulProfile) => soul.waiting ? "有话想说" : soul.modules.affect ? moodLabel(soul.affect.mood) : "记忆";

function Brand() {
  const { go, currentSoul, overview } = useApp();
  return <button className="brand" aria-label="回到首页" onClick={() => go(currentSoul ? "me/" + currentSoul.id : "me")}>
    <Mark size={24}/>Anima{overview.preview_mode && <small className="trial-mark" title="独立保存，与日常记忆库分开">试用</small>}
  </button>;
}

function Menu({ done }: { done?: () => void }) {
  const { route, go, souls, currentSoul, overview, prefs, dark, flipTheme, setCreating, setCmd } = useApp();
  const change = useSwitch();
  const news = useUpdates();
  const { lead, main, more } = SIDES[prefs.space];
  const here = (p: Place) => p.pages.includes(route.page);
  // A page that has its own line in the menu is marked there, not on the companion as well.
  const inside = !!companionTab(route) && ![...main, ...more].some(here);
  const [unfolded, unfold] = useState(false);
  const open = unfolded || more.some(here);
  const nav = useRef<HTMLElement>(null);
  // What was just unfolded should be in sight, also on a short window.
  useEffect(() => { if (unfolded) nav.current?.scrollTo({ top: nav.current.scrollHeight }); }, [unfolded]);
  useGlide(done ? "sheet" : "side", nav, route.page + "/" + currentSoul?.id + "/" + inside, "::before");
  const conflicts = overview.stats.conflict_candidates ?? 0;
  const visit = (path: string) => { done?.(); go(path); };
  const line = (p: Place) => (!["together", "world", "shared"].includes(p.key) || souls.length > 0) &&
    <button key={p.key} aria-current={here(p) ? "page" : undefined} onClick={() => visit(pathOf(p, currentSoul))}>
      {p.icon}<strong>{p.label}</strong>
      {p.key === "memories" && conflicts > 0 && <i title={conflicts + " 条记忆等你确认"}>{conflicts}</i>}
    </button>;
  const companions = <>
    <h2 key="title">伙伴<button aria-label="新建伙伴" title="新建伙伴" onClick={() => visit("new-soul")}
      aria-current={route.page === "new" ? "page" : undefined}><Plus/></button></h2>
    <div key="souls" className="side-souls scroll-thin">
      {souls.map(s => <button key={s.id} title={s.name} aria-current={inside && s.id === currentSoul?.id ? "page" : undefined}
        onClick={() => { done?.(); change(s); }}>
        <SoulAvatar id={s.id} name={s.name} size={24}/><strong>{s.name}</strong><small data-waiting={s.waiting || undefined}>{moodOf(s)}</small>
      </button>)}
      {!souls.length && <button onClick={() => visit("new-soul")}><Plus/><strong>新建第一个伙伴</strong></button>}
    </div>
  </>;
  return <>
    <div className="side-tools">
      <button className="side-search" onClick={() => { done?.(); setCmd(true); }} title="搜索记忆和项目 (Ctrl K)" aria-label="搜索记忆和项目">
        <Search/><span>搜索</span><Kbd>Ctrl K</Kbd>
      </button>
      <button className="side-add" onClick={() => { done?.(); setCreating(true); }}><Feather/>记一件事</button>
    </div>
    <nav ref={nav} aria-label="主导航" className="side-nav scroll-thin">
      {lead === "souls" ? <>{companions}<h2>我的</h2>{main.map(line)}</> : <><h2>工作台</h2>{main.map(line)}{companions}</>}
      {more.length > 0 && <>
        <button className="side-more" aria-expanded={open} onClick={() => unfold(!open)}>
          <Ellipsis/><strong>更多工具</strong><ChevronDown/></button>
        {open && more.map(line)}
      </>}
    </nav>
    {news?.newer && news.watch && <button className="side-news" onClick={() => visit("settings/help")}><CircleArrowUp/>有新版本 {news.latest}</button>}
    <div className="side-foot">
      <button className="nav-general" aria-label="系统设置" aria-current={["general", "settings"].includes(route.page) ? "page" : undefined}
        onClick={() => visit("general")}><Settings2/><span>系统设置</span></button>
      <button aria-label="切换主题" title={dark ? "切换到日间外观" : "切换到深色模式"} onClick={flipTheme}>{dark ? <Sun/> : <Moon/>}</button>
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
        {currentSoul ? <SoulAvatar id={currentSoul.id} name={currentSoul.name}/> : <Mark/>}
        <span>{currentSoul?.name || "Anima"}</span><ChevronDown/>
        {overview.preview_mode && <small className="trial-mark">试用</small>}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={8} className="w-60">
        <DropdownMenuLabel>切换伙伴</DropdownMenuLabel>
        {souls.map(s => <DropdownMenuItem key={s.id} onSelect={() => change(s)}>
          <SoulAvatar id={s.id} name={s.name} size={26}/><span className="truncate">{s.name}</span>
          <span className="text-xs text-muted-foreground" data-waiting={s.waiting || undefined}>{moodOf(s)}</span>
          {currentSoul?.id === s.id && <Check className="ml-auto"/>}
        </DropdownMenuItem>)}
        <DropdownMenuSeparator/>
        {souls.length > 1 && <DropdownMenuItem onSelect={() => go("together")}><MessagesSquare/>叫几个伙伴一起聊</DropdownMenuItem>}
        <DropdownMenuItem onSelect={() => go("new-soul")}><Plus/>新建伙伴</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
    <button aria-label="搜索记忆和项目" onClick={() => setCmd(true)}><Search/></button>
    <button aria-label="记一件事" onClick={() => setCreating(true)}><Feather/></button>
  </header>;
}

function PhoneNav() {
  const { route, go, currentSoul, overview, prefs } = useApp();
  const [open, show] = useState(false);
  const places = SIDES[prefs.space].phone;
  const elsewhere = places.some(p => p.pages.includes(route.page));
  const chatting = route.page === "companion" && route.tab === "chat";
  const items: { key: string; label: string; icon: ReactNode; on: boolean; to: string }[] = [
    ...(prefs.space === "companion" ? [
      { key: "me", label: "伙伴", icon: <Mark size={20}/>, on: !!companionTab(route) && !elsewhere && !chatting, to: "me" + (currentSoul ? "/" + currentSoul.id : "") },
      ...(currentSoul ? [{ key: "chat", label: "聊天", icon: <MessageCircle/>, on: chatting, to: "workbench/" + currentSoul.id + "/playground" }] : []),
    ] : []),
    ...places.map(p => ({ key: p.key, label: ({ shared: "回忆", knowledge: "资料", vessels: "连接" } as Record<string, string>)[p.key] ?? p.label, icon: p.icon, on: p.pages.includes(route.page), to: pathOf(p, currentSoul) })),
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
  const { prefs } = useApp();
  return <div className="anima-shell" data-bare={bare || undefined} data-space={prefs.space}>
    {!bare && <aside className="side"><Brand/><Menu/></aside>}
    <div className="stage">
      {!bare && <PhoneBar/>}
      {notice}
      {children}
      {!bare && <PhoneNav/>}
    </div>
  </div>;
}
