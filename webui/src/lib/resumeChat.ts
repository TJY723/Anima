import { turnsOf, type SavedPage, type Turn } from "./talk.ts";

// Each mounted conversation has its own serial. A delayed success and a delayed
// error are equally irrelevant after paging, a retry or a change of audience.
export class ConversationReads {
  private serial = 0;
  private pending?: ReturnType<typeof setTimeout>;

  cancel() {
    clearTimeout(this.pending);
    this.serial++;
  }

  start() {
    this.cancel();
    const mine = this.serial;
    return () => mine === this.serial;
  }

  schedule(read: () => void) {
    clearTimeout(this.pending);
    this.pending = setTimeout(read, 160);
  }
}

// Request one overlapping line. Offset paging is safe only while the anchor
// survives. A page boundary may split a question from its answer.
export function extendBack(page: SavedPage, current: Turn[]): Turn[] | undefined {
  const at = current.findIndex(t => t.mine || t.answer);
  const edge = current[at], anchor = page.lines.at(-1);
  if (!anchor || !edge || (edge.mine ?? edge.answer) !== anchor.id) return;
  const lines = page.lines.slice(0, -1);
  const prior = lines.at(-1);
  const joined = !edge.mine && prior?.role === "user" && prior.turn === anchor.turn && anchor.role === "assistant";
  const earlier = turnsOf(joined ? page.lines : lines);
  const keep = current.filter((_, i) => !joined || i !== at);
  const known = new Set(keep.map(t => t.key));
  return [...earlier.filter(t => !known.has(t.key)), ...keep];
}

const DRAFTS = "anima.private.drafts.v1";
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

// Only unsent DM text is kept within a tab, never a file, voice or answer.
export function tabDrafts(storage: () => DraftStorage) {
  const all = (): Map<string, string> => {
    try {
      const pairs = JSON.parse(storage().getItem(DRAFTS) || "[]");
      return new Map(pairs.filter((p: unknown) => Array.isArray(p) && p.length === 2 &&
        typeof p[0] === "string" && p[0].endsWith(":dm") && typeof p[1] === "string" && p[1].length <= 8000));
    } catch { return new Map(); }
  };
  const clear = () => { try { storage().removeItem(DRAFTS); } catch { /* Private mode. */ } };
  return {
    clear,
    read: (key: string) => all().get(key) ?? "",
    save(key: string, words: string) {
      if (!key.endsWith(":dm")) return;
      const entries = all();
      if (words) entries.set(key, words.slice(0, 8000));
      else entries.delete(key);
      if (!entries.size) return clear();
      try { storage().setItem(DRAFTS, JSON.stringify([...entries])); }
      catch { clear(); } // Do not restore a stale draft after a quota failure.
    },
  };
}

export const drafts = tabDrafts(() => sessionStorage);
