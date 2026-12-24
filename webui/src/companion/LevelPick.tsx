import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { Memory } from "../api";
import { LEVEL, LEVEL_DESC, levelOf, LEVELS } from "../lib/time";

export const isGuess = (m: Pick<Memory, "epistemic">) => m.epistemic === "ai_inferred" || m.epistemic === "speculative";
export const levelWords = (tier: string | null) => tier ? "改记为「" + LEVEL[tier as keyof typeof LEVEL] + "」" : "由 Anima 判断层级";

/* How firmly this is kept. Until someone chooses, it follows from what kind of memory it is. */
export function LevelPick({ memory, busy, change }: { memory: Memory; busy: boolean; change: (tier: string | null) => void }) {
  const level = levelOf(memory), guess = isGuess(memory), chosen = !!memory.pinned || !!memory.tier;
  return <span className="level-pick">
    <Select value={level} disabled={busy} onValueChange={v => change(v === "auto" ? null : v)}>
      <SelectTrigger size="sm" aria-label="记在哪一层"><SelectValue/></SelectTrigger>
      <SelectContent>
        {LEVELS.map(l => <SelectItem key={l} value={l} disabled={l === "core" && guess}>{LEVEL[l]}</SelectItem>)}
        {chosen && <SelectItem value="auto">由 Anima 判断</SelectItem>}
      </SelectContent>
    </Select>
    <small>{LEVEL_DESC[level]}{guess && "确认属实后才能铭刻。"}</small>
  </span>;
}
