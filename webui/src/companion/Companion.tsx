import { Suspense, lazy, useEffect } from "react";
import { ErrorNote, Loading } from "../bits";
import { useApp, type CompanionPanel, type CompanionTab } from "../store";
import type { SoulProfile } from "../api";
import { profileParts } from "../lib/soulHome";
import { CompanionFrame, NoCompanion } from "./CompanionFrame";
import { useCompanion } from "./useCompanion";
import Personality from "./Personality";
import Settings from "./Settings";
import { Speaking } from "./Speaking";
import { natureTabs } from "../shell/places";

const Chat = lazy(() => import("./chat/Chat"));
const CharacterCard = lazy(() => import("../pages/Characters"));

export default function Companion({ tab, panel }: { tab: CompanionTab; panel?: CompanionPanel }) {
  const { currentSoul: soul } = useApp();
  if (!soul) return <NoCompanion/>;
  return <CompanionFrame soul={soul}>
    {tab === "chat" ? <Suspense fallback={null}><Chat key={soul.id} soul={soul}/></Suspense>
      : <div className="page page-body"><Profile key={soul.id} summary={soul} tab={tab} panel={panel}/></div>}
  </CompanionFrame>;
}

function Profile({ summary, tab, panel }: { summary: SoulProfile; tab: CompanionTab; panel?: CompanionPanel }) {
  const { chars, go } = useApp();
  const companion = useCompanion(summary);
  const { soul, loaded, error } = companion;
  const simple = profileParts(soul.modules).simple;
  const card = chars.find(c => c.id === soul.id);
  const onCard = tab === "card" && !!card;
  // Jump to the requested part once the real values are on the page.
  useEffect(() => {
    if (!panel || !loaded) return;
    const frame = requestAnimationFrame(() => document.getElementById("partner-" + panel)?.scrollIntoView({ block: "start" }));
    return () => cancelAnimationFrame(frame);
  }, [panel, loaded]);
  if (tab === "settings") return <><ErrorNote error={error}/><Settings companion={companion}/></>;
  const nature = !simple && <div className="switcher" role="group" aria-label="个性">
    {natureTabs(soul.id).map(t => <button key={t.key} aria-pressed={!onCard && t.key === (tab === "voice" ? "voice" : "personality")} onClick={() => go(t.to)}>{t.label}</button>)}
    {card && <button aria-pressed={onCard} onClick={() => go("characters/" + soul.id)}>角色卡</button>}
  </div>;
  if (tab === "voice") return simple ? <p className="empty-line">这个助手只管理记忆，没有自己的说话方式。需要时可以在「设置」里打开。</p>
    : <>{nature}<Speaking key={soul.id} soul={soul}/></>;
  return <>
    {nature}
    <ErrorNote error={error}/>
    {onCard ? <Suspense fallback={<Loading/>}><CharacterCard c={card}/></Suspense>
      : simple ? <p className="empty-line">这个助手只管理记忆，没有开启心情、性格或目标。需要时可以在「设置」里打开。</p>
      : <Personality companion={companion} calibrate={panel === "calibrate"}/>}
  </>;
}
