import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type SoulProfile } from "../api";
import { useAction } from "../bits";
import { useApp } from "../store";

/* The full record of one companion. Every edit goes through change(), which refreshes
   both this record and the shared lists, so all pages agree after a save. */
export function useCompanion(summary: SoulProfile) {
  const { reload } = useApp();
  const act = useAction();
  const [full, setFull] = useState<SoulProfile>();
  const path = "/souls/" + summary.id;
  const sequence = useRef(0);
  const load = useCallback(async () => {
    const turn = ++sequence.current;
    const next = await api.get<SoulProfile>(path);
    if (turn === sequence.current) setFull(next);
  }, [path]);
  const { setError } = act;
  useEffect(() => {
    setFull(undefined);
    void load().catch(e => setError((e as Error).message));
  }, [load, setError]);
  async function change<T>(task: () => Promise<T>, done: string | ((result: T) => string)) {
    const result = await act.run(task);
    if (result === undefined) return undefined;
    toast(typeof done === "string" ? done : done(result));
    await Promise.all([load().catch(e => act.setError((e as Error).message)), reload()]);
    return result;
  }
  return { soul: full?.id === summary.id ? full : summary, loaded: full?.id === summary.id, path, busy: act.busy, error: act.error, change };
}

export type Companion = ReturnType<typeof useCompanion>;

/* Bring in a .anima file, from the new-companion page or a companion's settings. */
export function useSoulFile() {
  const { reload, go } = useApp();
  const act = useAction();
  const input = useRef<HTMLInputElement>(null);
  async function read(file?: File) {
    if (!file) return;
    const res = await act.run(async () => {
      const { upload_id } = await api.upload(file);
      return api.post<{ soul_id: string; name: string; imported_memories: number; skipped_channels: number }>("/souls/import", { upload_id });
    });
    if (!res) return;
    toast(`已导入「${res.name}」（共 ${res.imported_memories} 条记忆）`);
    if (res.skipped_channels) toast(`有 ${res.skipped_channels} 个聊天位置已绑定其他伙伴，保留了原绑定。`);
    await reload();
    go("me/" + res.soul_id);
  }
  const field = <input ref={input} type="file" accept=".anima,.zip" hidden onChange={e => {
    void read(e.target.files?.[0]); e.target.value = "";
  }}/>;
  return { field, pick: () => input.current?.click(), busy: act.busy, error: act.error };
}
