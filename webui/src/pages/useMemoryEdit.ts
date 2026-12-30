import { toast } from "sonner";
import { api, type Memory, type Namespace } from "../api";
import { KIND } from "../labels";
import { spaceName, type Written } from "../lib/memories";
import { useApp } from "../store";
import { applyBatch, offerUndo, type MemoryAction } from "./MemoryTools";

type Ref = { id: string; revision: number };
type Changes = Partial<Record<"content" | "kind" | "epistemic" | "temporal" | "importance" | "cues" | "tier" | "occurred_at", unknown>>;
/* The server takes 200 at a time. */
async function trashAll(rows: Ref[]) { for (let i = 0; i < rows.length; i += 200) await applyBatch("trash", rows.slice(i, i + 200)); }
const ref = ({ id, revision }: Ref) => ({ id, revision });
/* What has to be sent back to have the memory as it was. */
const asBefore = (m: Memory, changes: Changes): Changes => Object.fromEntries((Object.keys(changes) as (keyof Changes)[]).map(k =>
  [k, k === "tier" ? (m.pinned ? "core" : m.tier ?? null) : k === "cues" ? m.cues ?? "" : m[k] ?? null]));

/* Every change to a memory, from any list. Each one says what happened and can be taken back right there. */
export function useMemoryEdit() {
  const { reload } = useApp();
  const failed = (e: unknown) => { toast.error((e as Error).message, { action: { label: "刷新", onClick: () => void reload() } }); return undefined; };
  const undo = (label: string, back: () => Promise<unknown>) => toast(label, { duration: 8500, action: { label: "撤销", onClick: async () => {
    try { await back(); await reload(); toast("已经改回去了"); } catch (e) { failed(e); }
  } } });
  const patch = (m: Ref, changes: Changes, reason: string) => api.patch<Memory>("/memories/" + m.id, { changes, reason, revision: m.revision });

  const change = async (m: Memory, changes: Changes, words: string) => {
    try {
      const next = await patch(m, changes, "你修改了");
      await reload();
      undo(words, () => patch(next, asBefore(m, changes), "你撤销了修改"));
      return next;
    } catch (e) { return failed(e); }
  };
  /* What the owner has worded is no longer a guess. */
  const write = (m: Memory, content: string) => {
    const guess = m.epistemic === "ai_inferred" || m.epistemic === "speculative";
    return change(m, guess ? { content, epistemic: "user_confirmed" } : { content }, guess ? "改好了，也算你确认过了" : "改好了");
  };
  const changeAll = async (rows: Memory[], of: (m: Memory) => Changes, words: string) => {
    try {
      const done = await api.post<{ items: Ref[] }>("/memories/edits", { items: rows.map(m => ({ ...ref(m), changes: of(m) })), reason: "你一次改了几条" });
      await reload();
      undo(words, () => api.post("/memories/edits", { items: done.items.map((r, i) => ({ ...ref(r), changes: asBefore(rows[i], of(rows[i])) })), reason: "你撤销了修改" }));
      return true;
    } catch (e) { return failed(e); }
  };
  const move = async (rows: Memory[], to: Namespace) => {
    try {
      const done = await api.post<{ moved: { from: Ref; to: Ref }[] }>("/memories/move", { items: rows.map(ref), namespace_id: to.id });
      await reload();
      undo((rows.length > 1 ? rows.length + " 条" : "") + "挪到「" + spaceName(to.kind, to.title) + "」了", async () => {
        await applyBatch("trash", done.moved.map(p => p.to));
        await applyBatch("restore", done.moved.map(p => p.from));
      });
      return done.moved[0]?.to.id;
    } catch (e) { return failed(e); }
  };
  const split = async (m: Memory, parts: string[]) => {
    try {
      const done = await api.post<{ items: Ref[] }>("/memories/" + m.id + "/split", { revision: m.revision, parts });
      await reload();
      undo("拆成 " + done.items.length + " 条了", async () => {
        await applyBatch("trash", done.items.slice(1));
        await patch(done.items[0], { content: m.content }, "你撤销了拆分");
      });
      return true;
    } catch (e) { return failed(e); }
  };
  const act = async (action: MemoryAction, rows: Memory[], words: string, content?: string) => {
    try {
      const done = await applyBatch(action, rows, content);
      await reload();
      if (action === "trash" || action === "merge") offerUndo(action, done, reload); else toast(words);
      return true;
    } catch (e) { return failed(e); }
  };
  const add = async (namespace_id: string, content: string, own: boolean) => {
    try {
      const made = await api.post<Memory>("/memories", { namespace_id, content, realm: own ? "character_self" : "reality", reason: "你手动添加" });
      await reload();
      return made;
    } catch (e) { return failed(e); }
  };
  /* Errors go to the dialog, which still holds the list. What was already kept is taken back, so a second try makes no doubles. */
  const addMany = async (namespace_id: string, notes: Written[], own: boolean, step: (done: number) => void) => {
    const made: Memory[] = [];
    try {
      for (const { kind, ...note } of notes) {
        made.push(await api.post<Memory>("/memories", { ...note, namespace_id, kind: kind && kind in KIND ? kind : "fact", realm: own ? "character_self" : "reality", reason: "你一次加了很多条" }));
        step(made.length);
      }
    } catch (e) { await trashAll(made).catch(() => undefined); await reload(); throw e; }
    await reload();
    undo("记下了 " + made.length + " 条", () => trashAll(made));
    return true;
  };
  return { change, write, changeAll, move, split, act, add, addMany };
}
export type MemoryEdit = ReturnType<typeof useMemoryEdit>;
