import { useEffect, useState } from "react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { api, type DetectedVessel } from "../api";
import { profileParts } from "../lib/soulHome";
import { PairMemory } from "../pages/RelationshipPanel";
import { useApp } from "../store";
import { CompanionFrame, NoCompanion } from "./CompanionFrame";
import NextProject from "./NextProject";
import { Recent } from "./Recent";
import { Traits } from "./Traits";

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

export default function Now() {
  const { currentSoul: soul, overview } = useApp();
  if (!soul) return <><div className="page"><LegacyNotice/></div><NoCompanion/></>;
  return <CompanionFrame soul={soul}>
    {/* Reset the whole profile together, including any pending reader state. */}
    <div className="page page-body" key={soul.id}>
      <LegacyNotice/>
      {profileParts(soul.modules).simple
        ? <div className="split"><div><Recent soul={soul}/></div><aside><Traits soul={soul}/></aside></div>
        : <PairMemory featured person="我" soul={soul.name} path={"/people/" + overview.owner_id + "/relationships/" + soul.id}/>}
      <NextProject/>
    </div>
  </CompanionFrame>;
}
