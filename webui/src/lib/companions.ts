import type { DetectedVessel, SoulProfile } from "../api";

/* A companion is someone you made. An app that only borrows the memory is a place, never one of them.
   Assistants made on the "new companion" page carry the platform "manual". */
export const isCompanion = (s: Pick<SoulProfile, "soul_type" | "platform">) => s.soul_type === "character" || s.platform === "manual";

/* The connection belongs to a character, because only characters bring a personality and a shared past along. */
export const travellerOf = (current: Pick<SoulProfile, "id" | "soul_type"> | undefined, chars: { id: string }[]) =>
  current?.soul_type === "character" ? current.id : chars[0]?.id ?? "";

/* Who goes into an app: what was just picked, whoever is there already, then the companion you are with. */
export const whoGoes = (v: Pick<DetectedVessel, "id" | "soul">, picked: Record<string, string>, traveller: string) =>
  v.id === "astrbot" ? "" : picked[v.id] ?? v.soul?.id ?? traveller;
