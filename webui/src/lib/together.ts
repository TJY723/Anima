/* You and several companions at one table. */
export type Person = { id: string; name: string };
export type Table = { id: string; name: string; members: Person[]; updated_at: string; last: { text: string; at: string } | null };
export type Tables = { tables: Table[]; people: Person[]; seats: number;
  model: { provider_name: string; model: string; base_url: string; key: string } | null };
export type TableLine = { id: string; seq: number; turn: string; soul_id: string | null; text: string; at: string;
  memories: { id: string; content: string }[] };
export type TablePage = { table: Table; lines: TableLine[]; more: boolean; live: { turn: string; who: string | null } | null; names: Record<string, string> };

export const tableName = (t: Pick<Table, "name" | "members">) => t.name || t.members.map(m => m.name).join("、") || "空着的一桌";

/* Lines from the server and lines that just arrived, each once and in the order they were said. */
export function joinLines(...lists: TableLine[][]): TableLine[] {
  const known = new Map(lists.flat().map(l => [l.id, l]));
  return [...known.values()].sort((a, b) => a.seq - b.seq);
}

/* The newest thing the owner said, if everything after it only answers it. */
export function lastSaid(lines: TableLine[]) {
  const turn = lines.at(-1)?.turn;
  return lines.find(l => l.turn === turn && !l.soul_id);
}
export const idsOf = (lines: TableLine[], turn: string) => lines.filter(l => l.turn === turn).map(l => l.id);

/* What an empty field offers to do. */
export function goOn(started: boolean, to: Person[]) {
  if (to.length) return "让" + to.map(p => p.name).join("和") + "说";
  return started ? "你们接着聊" : "你们先聊";
}
