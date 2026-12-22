import { PersonalArchive } from "../pages/PersonalArchive";
import { PairMemory } from "../pages/RelationshipPanel";
import { useApp } from "../store";
import { CompanionFrame } from "./CompanionFrame";

export default function Shared() {
  const { currentSoul: soul, overview, go } = useApp();
  if (!soul) return <PersonalArchive/>;
  return <CompanionFrame soul={soul}>
    <PairMemory featured="archive" key={soul.id} soul={soul.name} person="我"
      path={"/people/" + overview.owner_id + "/relationships/" + soul.id}
      chat={() => go("workbench/" + soul.id + "/playground")}/>
  </CompanionFrame>;
}
