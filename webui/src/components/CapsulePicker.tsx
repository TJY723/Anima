import { useEffect, useRef, useState } from "react";
import { Copy, LockKeyhole, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { api, type CapsuleItem, type SoulCapsule } from "../api";
import { ErrorNote, Loading, useAction } from "../bits";
import { initialCapsule, sameSelection, selectedText } from "../lib/capsule";

export function CapsulePicker({ principal, setup = false }: { principal?: string; setup?: boolean }) {
  const [open, setOpen] = useState(false);
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger asChild>
      <button type="button" className="inline-flex items-center justify-center gap-2 text-sm font-medium text-primary">
        <Copy size={16}/>{setup ? "在 ChatGPT 等网页使用" : "选择要复制的记忆"}
      </button>
    </DialogTrigger>
    {open && <Review key={principal ?? "global"} principal={principal} close={() => setOpen(false)} />}
  </Dialog>;
}

const read = (principal?: string) => api.get<SoulCapsule>("/vessels/capsule", { principal_id: principal, limit: 12 });

function Review({ principal, close }: { principal?: string; close: () => void }) {
  const [items, setItems] = useState<CapsuleItem[]>();
  const [ids, select] = useState(new Set<string>());
  const [manual, setManual] = useState(false);
  const [reload, retry] = useState(0);
  const [problem, setProblem] = useState("");
  const mounted = useRef(false);
  const preview = useRef<HTMLTextAreaElement>(null);
  const act = useAction();
  useEffect(() => {
    let active = true;
    mounted.current = true;
    setProblem("");
    void read(principal).then(data => {
      if (active) { setItems(data.items); select(initialCapsule(data.items)); }
    }).catch(e => { if (active) setProblem(e.message); });
    return () => { active = false; mounted.current = false; };
  }, [principal, reload]);
  const text = selectedText(items ?? [], ids);
  const privateCount = items?.filter(i => i.visibility === "private" && ids.has(i.id)).length ?? 0;

  function change(next: Set<string>) {
    select(next);
    setManual(false);
    act.setError(null);
  }
  async function copy() {
    if (act.busy || !text || !items) return;
    await act.run(async () => {
      const fresh = await read(principal);
      if (!mounted.current) return;
      if (!sameSelection(items, fresh.items, ids)) {
        setItems(fresh.items);
        select(new Set());
        setManual(false);
        throw new Error("所选记忆已变化，未复制。已更新列表，请重新选择。");
      }
      try {
        await navigator.clipboard.writeText(text);
      } catch {
        setManual(true);
        requestAnimationFrame(() => { preview.current?.focus(); preview.current?.select(); });
        return;
      }
      if (mounted.current) close();
      toast("已复制 " + ids.size + " 条记忆，请粘贴到你选择的对话里。");
    });
  }

  return <DialogContent className="max-h-[90dvh] overflow-auto bg-card sm:max-w-xl [&>*]:min-w-0">
    <DialogTitle className="flex items-center gap-2 pr-6"><Sparkles className="size-5 text-primary"/>选择要带走的记忆</DialogTitle>
    <DialogDescription>
      只默认勾选标为公开的内容。确认后复制到本机剪贴板，粘贴到其他应用后由对方处理。
    </DialogDescription>
    {problem ? <div><ErrorNote error={problem} /><Button variant="outline" size="sm" onClick={() => retry(n => n + 1)}>重新加载</Button></div>
      : !items ? <Loading /> : !items.length ? <p className="text-sm">这个范围还没有可用的记忆。先保存一条偏好，再回来选择。</p> :
      <>
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>选中 {ids.size} / {items.length} 条</span>
          <button type="button" className="text-primary" onClick={() => change(new Set())} disabled={!ids.size || act.busy}>清空选择</button>
        </div>
        <fieldset disabled={act.busy} className="max-h-[33dvh] min-w-0 divide-y overflow-y-auto rounded-xl border">
          <legend className="sr-only">候选记忆</legend>
          {items.map(item => <label key={item.id} className="flex cursor-pointer items-start gap-3 px-4 py-3 text-sm hover:bg-muted/50">
            <input type="checkbox" className="mt-1 size-4 shrink-0 accent-primary" checked={ids.has(item.id)}
              onChange={e => {
                const next = new Set(ids);
                if (e.target.checked) next.add(item.id); else next.delete(item.id);
                change(next);
              }} />
            <span className="grid min-w-0 gap-1">
              <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{item.line}</span>
              <span className="flex items-center gap-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {item.visibility === "private" && <LockKeyhole className="size-3 shrink-0" />}
                {item.visibility === "private" ? "私密" : item.visibility === "public" ? "公开" : "可分享"} · {item.section}
              </span>
            </span>
          </label>)}
        </fieldset>
        {text && <label className="grid gap-2 text-sm font-medium">即将复制的文字
          <textarea ref={preview} readOnly value={text} rows={5} className="w-full resize-y rounded-xl border bg-muted/40 p-3 text-[13px] font-normal leading-relaxed" />
        </label>}
        {privateCount > 0 && <p className="text-sm font-medium text-primary">包含 {privateCount} 条私密记忆，请确认可以分享。</p>}
        {manual && <p role="status" className="text-sm">浏览器未允许自动复制。已为你选中文字，请手动复制。</p>}
      </>}
    <ErrorNote error={act.error} />
    <div className="flex flex-wrap justify-end gap-2">
      <Button variant="outline" onClick={close}>取消</Button>
      <Button disabled={!text || act.busy} onClick={copy}><Copy />{act.busy ? "核对中…" : "复制所选记忆"}</Button>
    </div>
  </DialogContent>;
}
