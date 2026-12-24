import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { SoulProfile } from "../api";
import { Frame } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { companionTab, companionTabs } from "../shell/places";
import { profileParts } from "../lib/soulHome";
import { useApp } from "../store";
import "./companion.css";
import "./home.css";

/* Name, avatar and tabs stay the same on every page about a companion. */
export function CompanionFrame({ soul, children }: { soul: SoulProfile; children: ReactNode }) {
  const { route, moduleSpecs } = useApp();
  const parts = profileParts(soul.modules);
  const description = soul.description.trim();
  const intro = (parts.identity && soul.self_narrative.trim()) ||
    (description !== soul.persona?.personality ? description : "");
  return <Frame title={soul.name} note={<small>{moduleSpecs.presets.find(p => p.id === soul.preset)?.label ?? "自定义"}</small>}
    desc={intro && <span title={intro}>{intro}</span>} lead={<a className="frame-face" href={"#/workbench/" + soul.id + "/look"} aria-label={"换" + soul.name + "的样子"} title="换个样子"><SoulAvatar id={soul.id} name={soul.name} size={58}/></a>}
    tabs={companionTabs(soul)} active={companionTab(route) ?? "now"}>{children}</Frame>;
}

export function NoCompanion() {
  const { go } = useApp();
  return <div className="page page-body first-meeting">
    <img src="/anima.svg" alt="" width={72} height={72}/>
    <h1>想让谁记住你？</h1>
    <p>给第一个伙伴取个名字。每个伙伴都有自己的记忆，也会在私聊中慢慢了解你。</p>
    <div>
      <Button size="lg" onClick={() => go("new-soul")}>新建伙伴</Button>
      <Button size="lg" variant="outline" onClick={() => go("memories")}>先记自己的事</Button>
    </div>
  </div>;
}
