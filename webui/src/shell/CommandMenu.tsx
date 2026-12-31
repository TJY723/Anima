import { useEffect, useState } from "react";
import { BookHeart, FolderOpen } from "lucide-react";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { SoulAvatar } from "../components/SoulAvatar";
import { asYou, matchProject, personalMemories, searchable } from "../lib/personal";
import { useProjects } from "../lib/useProjects";
import { useApp } from "../store";
import { EVERYWHERE, own } from "./places";

export default function CommandMenu() {
  const { cmd, setCmd, go, mems, souls, setPeek, currentSoul, overview, route } = useApp();
  const { rows, error } = useProjects(cmd);
  const [term, setTerm] = useState("");
  const [all, setAll] = useState(false);
  useEffect(() => {
    if (!cmd) { setTerm(""); setAll(false); }
    else if (route.page === "memories") setAll(true);
  }, [cmd, route.page]);
  const query = term.trim().toLowerCase();
  const pool = !cmd ? [] : all ? mems : personalMemories(mems, currentSoul, overview.global_namespace_id, true);
  const matches = pool.filter(m => searchable(m.content).includes(query));
  const pick = (f: () => void) => { setCmd(false); f(); };
  // With nothing typed the list opens on places and a few recent notes, not on every memory.
  const shown = matches.slice(0, query ? 60 : 5);
  const notes = <CommandGroup heading={!query ? "最近的记忆" : matches.length > 60 ? "记忆 · 前 60 条，输入更多文字缩小范围" : "记忆"}>
    {shown.map(m => <CommandItem key={m.id} value={asYou(m.content) + " " + m.content + " " + m.id} onSelect={() => pick(() => setPeek(m.id))}>
      <BookHeart/><span className="truncate">{asYou(m.content)}</span>
    </CommandItem>)}
  </CommandGroup>;
  return <CommandDialog open={cmd} onOpenChange={setCmd} title="搜索" description="搜索记忆、项目、伙伴和页面">
    <CommandInput value={term} onValueChange={setTerm} placeholder="搜索记忆、项目、伙伴或页面…"/>
    <label className="flex items-center gap-2 border-b px-4 py-2 text-[13px] text-muted-foreground">
      <input type="checkbox" className="accent-primary" checked={all} onChange={e => setAll(e.target.checked)}/>
      搜索所有伙伴的记忆
      <span className="ml-auto truncate">{all ? "全部" : currentSoul?.name || "关于我"} · {matches.length} 条</span>
    </label>
    {error && <p role="alert" className="px-4 text-destructive">项目加载失败 · {error}</p>}
    <CommandList>
      <CommandEmpty>没有找到。</CommandEmpty>
      {query && notes}
      <CommandGroup heading="项目">
        {cmd && rows?.map(p => {
          const group = matchProject(p, query);
          if (!group) return null;
          // cmdk re-indexes on value changes. Register the matched query, not the private handoff text.
          return <CommandItem key={p.id} value={["项目", p.title, p.id, query].join(" ")}
            onSelect={() => pick(() => go("projects/" + p.id + (group === "archive" ? "/archive" : "")))}>
            <FolderOpen/><span className="truncate">{p.title}</span>
            {group === "archive" && <span className="ml-auto text-xs">已归档</span>}
          </CommandItem>;
        })}
      </CommandGroup>
      <CommandGroup heading="伙伴">
        {souls.map(s => <CommandItem key={s.id} value={"伙伴 角色 助手 " + s.name} onSelect={() => pick(() => go("me/" + s.id))}>
          <SoulAvatar id={s.id} name={s.name} size={22}/>{s.name}
        </CommandItem>)}
      </CommandGroup>
      <CommandGroup heading="页面">
        {[...(currentSoul ? own(currentSoul) : []), ...EVERYWHERE].map(p => <CommandItem key={p.key} value={"页面 " + p.label} keywords={p.words}
          onSelect={() => pick(() => go(p.key))}>{p.icon}{p.label}</CommandItem>)}
      </CommandGroup>
      {!query && notes}
    </CommandList>
  </CommandDialog>;
}
