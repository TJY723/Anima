import { useEffect, useState } from "react";
import { ArchiveRestore, Merge, Search, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { api, type Memory } from "../api";
import { Callout, ErrorNote, Loading, useAction } from "../bits";
import { fmtTime } from "../labels";
import { useApp } from "../store";
import { asYou } from "../lib/personal";

type Ref = Pick<Memory, "id" | "revision">;
type Result = { count: number; items: Ref[] };
export type MemoryAction = "lock" | "unlock" | "pin" | "unpin" | "expire" | "merge" | "unmerge" | "restore" | "trash" | "purge";

export function applyBatch(action: MemoryAction, selected: Ref[], content?: string) {
  return api.post<Result>("/memories/batch", {
    action, content, items: selected.map(({ id, revision }) => ({ id, revision })), permanent: action === "purge",
  });
}

export function offerUndo(action: "trash" | "merge", result: Result, reload: () => Promise<void>) {
  const trash = action === "trash";
  toast(trash ? "已将 " + result.count + " 条记忆移入回收站" : "已合并为一条记忆", {
    description: trash ? "可以在「工具 → 回收站」里找回。" : "其余记忆已移入回收站。可以在详情中撤销。",
    duration: 8500,
    action: {
      label: "撤销",
      onClick: async () => {
        try {
          await applyBatch(trash ? "restore" : "unmerge", trash ? result.items : result.items.slice(0, 1));
          await reload();
          toast("已恢复原来的记忆");
        } catch (e) { toast.error((e as Error).message); }
      },
    },
  });
}

export function MergeDialog({ rows, cancel, accept, busy }: {
  rows: Memory[]; cancel: () => void; accept: (content: string) => void; busy: boolean;
}) {
  const [text, setText] = useState(() => [...new Set(rows.map(m => m.content))].join("\n"));
  return <Dialog open onOpenChange={show => { if (!show && !busy) cancel(); }}>
    <DialogContent className="max-h-[90dvh] overflow-auto bg-card sm:max-w-[570px] [&>*]:min-w-0">
      <DialogTitle className="flex items-center gap-2"><Merge className="size-5 text-primary" />合并 {rows.length} 条记忆</DialogTitle>
      <DialogDescription>
        保留第一条的归属和状态，采用最严格的分享范围。其余记忆移入回收站，合并后可以撤销。
      </DialogDescription>
      <ol className="max-h-[21dvh] space-y-2 overflow-auto rounded-xl border bg-muted/30 p-3 text-sm">
        {rows.map((m, i) => <li className="flex gap-3" key={m.id}>
          <span className="shrink-0 text-primary">{i ? "合入" : "保留"}</span>
          <span className="min-w-0 break-words">{asYou(m.content)}</span>
        </li>)}
      </ol>
      <label className="flex min-w-0 flex-col gap-2 text-sm font-medium">核对合并后的文字
        <Textarea rows={5} value={text} onChange={e => setText(e.target.value)} className="max-h-[28dvh] min-h-28 resize-y font-normal" />
      </label>
      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={cancel}>取消</Button>
        <Button disabled={busy || !text.trim() || text.length > 100000} onClick={() => accept(text.trim())}>确认合并</Button>
      </div>
    </DialogContent>
  </Dialog>;
}

const PAGE = 50;

export function RecycleBin({ close }: { close: () => void }) {
  const { reload } = useApp();
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [rows, setRows] = useState<Memory[] | null>(null);
  const [selection, select] = useState<Memory[]>([]);
  const [confirm, setConfirm] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [sync, setSync] = useState(0);
  const act = useAction();

  useEffect(() => {
    let live = true;
    setRows(null); select([]); setConfirm(false); setLoadError("");
    const timer = setTimeout(() => {
      api.get<Memory[]>("/memories/trash", { offset, limit: PAGE + 1, q: query.trim() })
        .then(data => {
          if (!live) return;
          if (!data.length && offset) setOffset(Math.max(0, offset - PAGE));
          else setRows(data);
        })
        .catch((e: Error) => { if (live) setLoadError(e.message); });
    }, query ? 175 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [query, offset, sync]);

  const apply = async (purge: boolean) => {
    const result = await act.run(() => applyBatch(purge ? "purge" : "restore", selection));
    if (!result) return;
    select([]); setConfirm(false); setSync(i => i + 1);
    toast((purge ? "已永久删除 " : "已恢复 ") + result.count + " 条记忆");
    await reload();
  };
  const page = rows?.slice(0, PAGE) ?? [];
  return <Dialog open onOpenChange={show => { if (!show && !act.busy) close(); }}>
    <DialogContent className="flex max-h-[90dvh] flex-col gap-3 bg-card sm:max-w-[650px] [&>*]:min-w-0">
      <DialogTitle className="flex items-center gap-2"><ArchiveRestore className="size-5 text-primary" />回收站</DialogTitle>
      <DialogDescription>这里的记忆不会进入召回。恢复后保留原来的归属、锁定和时间状态。</DialogDescription>
      <label className="flex h-9 shrink-0 items-center gap-2 rounded-lg border px-3 text-muted-foreground focus-within:border-primary/60">
        <Search className="size-4" />
        <input aria-label="搜索回收站" disabled={confirm || act.busy} placeholder="搜索已移除的记忆" maxLength={256}
          className="min-w-0 grow bg-transparent text-sm outline-none" value={query}
          onChange={e => { setOffset(0); setQuery(e.target.value); }} />
      </label>
      {loadError ? <ErrorNote error={loadError} /> : !rows ? <Loading /> : !page.length ?
        <p className="py-8 text-center text-sm text-muted-foreground">{query ? "没有找到符合条件的记忆" : "回收站是空的"}</p> :
        <>
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <label className="flex items-center gap-2">
              <Checkbox checked={selection.length === page.length} disabled={confirm || act.busy}
                onCheckedChange={v => select(v ? page : [])} />全选本页
            </label>
            <span className="ml-auto">已选 {selection.length} 条</span>
          </div>
          <ul className="min-h-14 divide-y overflow-auto rounded-xl border bg-muted/20 px-3">
            {page.map(m => <li key={m.id}>
              <label className="flex cursor-pointer items-start gap-3 py-3 text-sm">
                <Checkbox className="mt-1" disabled={confirm || act.busy} aria-label={"选择 " + asYou(m.content).slice(0, 36)}
                  checked={selection.some(s => s.id === m.id)}
                  onCheckedChange={v => select(s => v ? [...s, m] : s.filter(o => o.id !== m.id))} />
                <span className="min-w-0 break-words">{asYou(m.content)}<span className="mt-1 block text-xs text-muted-foreground">
                  {m.namespace_title} · {fmtTime(m.deleted_at!)} 移除</span></span>
              </label>
            </li>)}
          </ul>
          {(!!offset || rows.length > PAGE) && <div className="flex items-center gap-3 text-xs">
            <Button size="sm" variant="ghost" disabled={confirm || act.busy || !offset} onClick={() => setOffset(offset - PAGE)}>上一页</Button>
            第 {1 + offset / PAGE} 页
            <Button size="sm" variant="ghost" disabled={confirm || act.busy || rows.length <= PAGE} onClick={() => setOffset(offset + PAGE)}>下一页</Button>
          </div>}
          <ErrorNote error={act.error} />
          {confirm ? <Callout tone="red">
            永久删除选中的 {selection.length} 条记忆及其版本？此操作无法撤销。原始对话、其他记忆和已有备份内的副本会保留。
            <div className="mt-2 flex flex-wrap gap-2">
              <Button size="sm" disabled={act.busy} variant="outline" onClick={() => setConfirm(false)}>取消</Button>
              <Button size="sm" disabled={act.busy} variant="destructive" onClick={() => void apply(true)}>确认永久删除</Button>
            </div>
          </Callout> :
            <div className="flex flex-wrap justify-between gap-2">
              <Button size="sm" variant="ghost" className="text-destructive" disabled={act.busy || !selection.length} onClick={() => setConfirm(true)}><Trash2 />永久删除</Button>
              <Button size="sm" disabled={act.busy || !selection.length} onClick={() => void apply(false)}><ArchiveRestore />恢复选中</Button>
            </div>}
        </>}
      {(act.error || loadError) && <Button size="sm" variant="outline" onClick={() => { act.setError(null); setSync(s => s + 1); }}>刷新列表</Button>}
    </DialogContent>
  </Dialog>;
}
