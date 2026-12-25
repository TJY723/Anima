import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { api, type SoulProfile } from "../../api";
import { SoulAvatar } from "../../components/SoulAvatar";
import { flameOf } from "../../lib/aura";
import type { Feelings } from "../../lib/feelings";
import { moodLabel } from "../../lib/soulHome";
import type { Relationship } from "../../pages/RelationshipPanel";
import { SoulFlame } from "../../pages/SoulFlame";
import { useApp } from "../../store";
import "../../soul-flame.css";

/* How the companion feels right now. ``ask`` reads it again after something was said. */
export function useFeelings(soul: SoulProfile) {
  const { overview } = useApp();
  const [feelings, set] = useState<Feelings>();
  const turn = useRef(0);
  const path = "/people/" + overview.owner_id + "/relationships/" + soul.id;
  const on = !!soul.modules.affect;
  const ask = useCallback(async () => {
    if (!on) return undefined;
    const mine = ++turn.current;
    try {
      const { feelings: next } = await api.get<Relationship>(path);
      if (mine === turn.current) set(next);
      return next;
    } catch { return undefined; /* The conversation goes on without a flame. */ }
  }, [path, on]);
  useEffect(() => {
    void ask();
    // The feeling itself arrives a moment after the answer, once the exchange has been read.
    const timer = window.setInterval(() => { if (!document.hidden) void ask(); }, 15000);
    return () => { ++turn.current; window.clearInterval(timer); };
  }, [ask]);
  return { feelings: feelings?.enabled ? feelings : undefined, ask };
}

/* The same flame as on the home page. It burns higher while an answer is being thought about. */
export function Presence({ soul, feelings, thinking = false, large = false, kick }: {
  soul: SoulProfile; feelings?: Feelings; thinking?: boolean; large?: boolean; kick?: number;
}) {
  if (!feelings) return large ? <SoulAvatar id={soul.id} name={soul.name} size={56}/> : thinking ? <SoulAvatar id={soul.id} name={soul.name} size={28}/> : null;
  const { aura, gesture, colors } = flameOf(feelings);
  const eager = thinking && aura.moving;
  return <span className="presence-flame" data-large={large || undefined} style={colors as CSSProperties}>
    <SoulFlame aura={eager ? { ...aura, level: Math.min(1, aura.level + .4) } : aura} gesture={eager ? { ...gesture, seconds: 4 } : gesture} kick={kick}/>
  </span>;
}

export const moodNow = (f: Feelings) => (f.inferred ? "大概有些" : "此刻") + moodLabel(f.mood);
