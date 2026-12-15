import type { Memory } from "../api";

export type ListState = { cursor: number; epoch: number };
export type ListCache = ListState & { mems: Memory[] };
export type Feed = ListState & { until: number; more: boolean; items: Memory[]; removed: string[] };

type ReadPage = (after: number, until?: number) => Promise<Feed>;

export async function syncMemories(
  cache: ListCache | undefined, next: ListState, page: ReadPage,
): Promise<ListCache> {
  // Never mutate the rendered list. A failed request or a late response from a
  // previous refresh must not leave a partially merged snapshot in the store.
  const current = cache?.epoch === next.epoch && cache.cursor <= next.cursor ? cache : undefined;
  if (current?.cursor === next.cursor) return current;
  let rows = new Map(current?.mems.map(m => [m.id, m] as const));
  let { cursor: until, epoch } = next;
  let after = current?.cursor ?? 0;
  let resets = 0;
  while (after < until) {
    const part = await page(after, until);
    if (part.epoch !== epoch) {
      if (++resets > 2) throw new Error("记忆库正在清理，请稍后刷新。");
      rows = new Map();
      after = 0;
      epoch = part.epoch;
      continue;
    }
    if (part.until !== until || part.cursor <= after || part.cursor > until || part.more !== (part.cursor < until)) {
      throw new Error("记忆列表未能完整同步，请重新加载。");
    }
    for (const id of part.removed) rows.delete(id);
    for (const m of part.items) rows.set(m.id, m);
    after = part.cursor;
  }
  const mems = Array.from(rows.values()).sort((a, b) => {
    if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
    return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
  });
  return { cursor: until, epoch, mems };
}
