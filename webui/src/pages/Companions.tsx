import { lazy, Suspense, useState } from "react";
import { ArrowUpRight, BookOpen, ChevronDown, ContactRound, Download, Feather, Flame, Heart, MessageCircle, Plus, SlidersHorizontal, Users, Waypoints } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SoulAvatar } from "../components/SoulAvatar";
import { useApp } from "../store";
import type { SoulProfile } from "../api";
import { moodLabel, profileParts } from "../lib/soulHome";

const Playground = lazy(() => import("./Playground"));
const presets: Record<string, string> = {
  full_soul: "完整灵魂", pro_assistant: "专业助手", creative_lore: "创作角色",
  memory_only: "极简记忆", app_backend: "应用助手",
};

export function CompanionRail() {
  const { souls, go, currentSoul, overview, mems } = useApp();
  const count = mems.filter(m => m.namespace_id === overview.global_namespace_id).length;
  return <aside className="companions" aria-label="我的伙伴">
    <h2>我的伙伴 <span>{souls.length}</span></h2>
    <div className="companion-list scroll-thin">
      {souls.map(s => <button key={s.id} onClick={() => go("me/" + s.id)}
        aria-current={s.id === currentSoul?.id ? "true" : undefined} title={s.name}>
        <SoulAvatar name={s.name}/><strong>{s.name}</strong>
        <small>{s.modules.affect ? moodLabel(s.affect.mood) : "记忆"}</small>
      </button>)}
    </div>
    <button className="companion-new" onClick={() => go("new-soul")}><Plus/>新建灵魂</button>
    <div className="companion-tools">
      <h3>个人空间</h3>
      <button onClick={() => go("workbench/owner_card")}><ContactRound/>我的基础名片<small>{count} 条</small></button>
      <button onClick={() => go("people/" + (currentSoul?.id ?? ""))}><Users/>人物与友人</button>
      <button onClick={() => go("knowledge")}><BookOpen/>资料库</button>
    </div>
  </aside>;
}

function PartnerMenu({ soul }: { soul: SoulProfile }) {
  const { go } = useApp();
  const parts = profileParts(soul.modules);
  const base = "workbench/" + soul.id;
  return <DropdownMenu>
    <DropdownMenuTrigger className="partner-menu">伙伴设置<ChevronDown/></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-48">
      {!parts.simple && <DropdownMenuItem onSelect={() => go(base + "/personality")}><Flame/>性格与目标</DropdownMenuItem>}
      {parts.affect && <DropdownMenuItem onSelect={() => go(base + "/calibrate")}><Heart/>校准与锁定心情</DropdownMenuItem>}
      <DropdownMenuItem onSelect={() => go("shared/" + soul.id + "/book")}><Feather/>回忆与续写设置</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go(base + "/settings")}><SlidersHorizontal/>功能与模块</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go(base + "/package")}><Download/>导入与导出 .anima</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go("vessels/dsh")}><Waypoints/>连接 DSH</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => go(base)}><ArrowUpRight/>完整伙伴档案</DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenu>;
}

export function CompanionHeading({ soul }: { soul: SoulProfile }) {
  const { setCreating } = useApp();
  const [chat, showChat] = useState(false);
  const parts = profileParts(soul.modules);
  const description = soul.description.trim();
  const intro = (parts.identity && soul.self_narrative.trim()) ||
    (parts.voice && description !== soul.persona?.personality && description);
  return <header className="companion-heading">
    <div className="companion-title">
      <SoulAvatar name={soul.name}/>
      <div>
        <div><strong title={soul.name}>{soul.name}</strong><small>{presets[soul.preset] ?? "自定义"}</small></div>
        {intro && <p title={intro}>{intro}</p>}
      </div>
    </div>
    <div className="companion-actions">
      <PartnerMenu soul={soul}/>
      <button className="companion-note" onClick={() => setCreating(true)}><Plus/>记一件事</button>
      <button className="companion-chat" onClick={() => showChat(true)}><MessageCircle/>去试聊</button>
    </div>
    <Dialog open={chat} onOpenChange={showChat}>
      <DialogContent aria-describedby={undefined} className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogTitle className="break-all pr-6">和{soul.name}试聊</DialogTitle>
        <Suspense fallback={<p role="status">正在打开试聊…</p>}><Playground soul={soul}/></Suspense>
      </DialogContent>
    </Dialog>
  </header>;
}
