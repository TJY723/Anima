import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type DetectedVessel, type SoulProfile } from "../api";
import { profileParts } from "../lib/soulHome";
import { PairMemory } from "../pages/RelationshipPanel";
import { useApp } from "../store";
import { CompanionFrame, NoCompanion } from "./CompanionFrame";
import { Greeting, SharedTime } from "../pages/SoulHome";
import { FirstSteps } from "./FirstSteps";
import { Resume } from "./Resume";
import NextProject from "./NextProject";
import { Underway } from "./Underway";
import { LibraryAlarm, StatusBoard } from "./Board";
import { useHome } from "./useHome";

function LegacyNotice() {
  const { overview, go } = useApp();
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    if (overview.remote_mode) return;
    let active = true;
    void api.get<DetectedVessel[]>("/vessels/detect")
      .then(list => { if (active) setNames(list.filter(v => v.connection === "legacy").map(v => v.name)); })
      .catch(() => { if (active) setNames([]); });
    return () => { active = false; };
  }, [overview.remote_mode]);
  if (!names.length) return null;
  return <div className="notice">
    <p><strong>{names.join("、")} 需要重新授权</strong><br/>记忆仍在。升级后，每个应用需要自己的令牌才能继续访问。</p>
    <Button onClick={() => go("vessels")}>检查连接<ArrowRight/></Button>
  </div>;
}

/* An assistant that only keeps notes has no mood to show, so its page starts with what you can do. */
function Plain({ soul }: { soul: SoulProfile }) {
  const at = useHome(soul.id), { prefs } = useApp();
  return <><div className="plain-greeting"><Resume soul={soul} at={at}/><Greeting soul={soul} at={at}/></div><FirstSteps soul={soul} at={at}/><div className="desk">{prefs.space === "companion" && <Underway/>}<StatusBoard soul={soul}/></div><SharedTime soul={soul} at={at}/></>;
}

export default function Now() {
  const { currentSoul: soul, overview, prefs } = useApp();
  if (!soul) return <><div className="page"><LegacyNotice/></div><NoCompanion/></>;
  return <CompanionFrame soul={soul}>
    {/* Reset the whole profile together, including any pending reader state. */}
    <div className="page page-body" key={soul.id}>
      <LibraryAlarm/>
      {profileParts(soul.modules).simple
        ? <Plain soul={soul}/>
        : <PairMemory featured person="我" soul={soul.name} path={"/people/" + overview.owner_id + "/relationships/" + soul.id}/>}
      {prefs.space !== "companion" && <NextProject/>}
    </div>
  </CompanionFrame>;
}
