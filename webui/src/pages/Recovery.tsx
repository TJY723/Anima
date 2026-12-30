import { useEffect, useRef, useState } from "react";
import { ArchiveRestore, ArrowRight, CheckCircle2, Download, FileArchive, History, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import type { RestartReceipt } from "../access";
import { api } from "../api";
import { Callout, ErrorNote, useAction } from "../bits";
import { fmtTime } from "../labels";
import { useApp } from "../store";
import type { AutoCopy } from "../lib/backups";
import { daysAgo } from "../lib/time";
import { AutoBackup } from "./AutoBackup";

type Snapshot = { id: string; created_at: string; kind: "upgrade" | "restore" };
type State = { state: "idle" | "complete" | "pending" | "failed"; auto_restart: boolean; points: Snapshot[]; updated_at?: string };
type Plan = { preview_id: string; sha256: string; counts: Record<string, number>; current_counts: Record<string, number>; created_at: string; schema_version: number; own: boolean };

const quantities = { memories: "记忆", events: "消息", documents: "文档", souls: "角色和应用", projects: "项目" };

export default function Recovery() {
  const { overview, go } = useApp();
  const [state, setState] = useState<State>();
  const [plan, setPlan] = useState<Plan>();
  const [confirmed, setConfirmed] = useState(false);
  const [inspecting, setInspecting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const act = useAction();

  useEffect(() => {
    if (overview.remote_mode) return;
    let live = true;
    api.get<State>("/archive/restore").then(s => { if (live) setState(s); })
      .catch((e: Error) => { if (live) act.setError(e.message); });
    return () => { live = false; };
  }, [overview.remote_mode]);

  async function preview(source: File | Snapshot | AutoCopy) {
    if (source instanceof File && source.size > 512 * 1024 ** 2) {
      act.setError("浏览器恢复支持 512 MB 以内的 ZIP。大备份可用 anima restore 命令恢复至新目录。");
      return;
    }
    setInspecting(true);
    const result = await act.run(async () => {
      const input = source instanceof File ? { upload_id: (await api.upload(source)).upload_id } : "name" in source ? { auto_name: source.name } : { point_id: source.id };
      return api.post<Plan>("/archive/restore/preview", input);
    });
    setInspecting(false);
    if (result) { setPlan(result); setConfirmed(false); }
  }

  async function cancel() {
    if (!plan || act.busy) return;
    const id = plan.preview_id;
    setPlan(undefined);
    await act.run(() => api.post("/archive/restore/cancel", { preview_id: id }));
  }

  async function restore() {
    if (!plan || !confirmed || act.busy) return;
    const receipt = await act.run(() => api.post<RestartReceipt>("/archive/restore/confirm",
      { preview_id: plan.preview_id, confirm: true }));
    if (receipt) {
      setPlan(undefined);
      if (receipt.auto_restart) window.dispatchEvent(new CustomEvent("anima-restart", { detail: receipt }));
      else if (state) setState({ ...state, state: "pending" });
    }
  }

  async function download(point?: Snapshot) {
    const saved = await act.run(async () => {
      await api.download(point ? "/archive/points/" + point.id : "/archive/backup",
        (point ? "Anima-before-" : "Anima-") + (point?.created_at ?? new Date().toISOString()).slice(0, 10) + ".zip");
      return true;
    });
    if (saved) toast("备份已生成，请在浏览器下载中查看");
  }

  const pending = state?.state === "pending";
  return <section className="part grid gap-4">
    <div>
      <h2><ShieldCheck />备份与恢复</h2>
      <p className="mt-2 text-[14px] leading-6 text-muted-foreground">
        一份备份是一个文件，存着全部伙伴、记忆、对话、项目和资料。它没有加密，模型的密钥不在里面。
      </p>
      <details className="mt-2 text-[13px] leading-6 text-muted-foreground">
        <summary className="cursor-pointer hover:text-primary">数据保存在这里</summary>
        <p className="mt-1 break-all font-mono">{overview.data_dir}</p>
      </details>
    </div>
    {state?.state === "complete" && daysAgo(state.updated_at!) < 3 && <Callout tone="blue" icon={<CheckCircle2 className="mt-0.5 size-4 text-primary" />}>
      <b>最近一次恢复已完成</b> · {fmtTime(state.updated_at!)}
      <p className="mt-1 text-[13px] leading-5">连着的应用要重新连一次。从别处拿来的备份，还要重新填密钥、打开后台整理。</p>
      <button className="mt-1 text-primary hover:underline" onClick={() => go("vessels")}>管理应用连接 →</button>
    </Callout>}
    {pending && <Callout tone="blue">备份已校验。重启本地 Anima 服务后将切换记忆库，恢复前的数据会保留在本机。</Callout>}
    {state?.state === "failed" && <Callout tone="red">上次恢复未完成，原来的数据已保留。请核对备份和磁盘空间，再尝试恢复。</Callout>}
    {overview.remote_mode && <p className="text-xs text-muted-foreground">远程模式可下载备份。请按服务器指南在新的空数据卷中运行 restore-anima，核对后再切换。</p>}
    <AutoBackup locked={act.busy || !state || pending} restore={overview.remote_mode ? undefined : copy => void preview(copy)}/>
    <h3 className="mt-3 text-[15.5px] font-medium">自己保存一份</h3>
    <p className="-mt-2 text-[13px] leading-6 text-muted-foreground">换电脑，或者想另外收好一份时用。</p>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" type="button" variant="outline" disabled={act.busy} onClick={() => void download()}><Download />下载整库备份</Button>
      {!overview.remote_mode && <>
        <input type="file" hidden ref={fileRef} accept=".zip,application/zip" aria-label="选择 Anima 整库备份"
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) void preview(file); }} />
        <Button type="button" size="sm" variant="outline" disabled={act.busy || !state || pending}
          onClick={() => fileRef.current?.click()}><ArchiveRestore />从文件恢复</Button>
      </>}
    </div>
    {inspecting && <p className="animate-pulse text-[13px] text-primary" role="status">正在校验数据库、附件和文件摘要…</p>}
    {!plan && <ErrorNote error={act.error} />}
    {!!state?.points.length && <details className="border-t pt-3 text-[13px]">
      <summary className="cursor-pointer text-primary"><History className="mr-1 inline size-4" />本机恢复点 · {state.points.length}</summary>
      <p className="mt-2 text-xs text-muted-foreground">升级或恢复前的旧库保存在本机，含私人数据，不会随新库导出。</p>
      <ul className="mt-2 max-h-52 divide-y overflow-auto">
        {state.points.map(point => <li key={point.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span>{point.kind === "upgrade" ? "升级前" : "恢复前"} · {fmtTime(point.created_at)}</span>
          <div className="flex gap-1">
            <Button type="button" size="sm" variant="ghost" disabled={act.busy} onClick={() => void download(point)}>下载</Button>
            <Button type="button" size="sm" variant="outline" disabled={act.busy || pending}
              onClick={() => void preview(point)}>恢复到这里</Button>
          </div>
        </li>)}
      </ul>
    </details>}
    {plan && <Dialog open onOpenChange={open => { if (!open) void cancel(); }}>
      <DialogContent className="max-h-[90dvh] gap-4 overflow-y-auto bg-card sm:max-w-[540px] [&>*]:min-w-0" showCloseButton={!act.busy}>
        <DialogTitle className="flex items-center gap-2 pr-5"><FileArchive className="size-5 text-primary" />核对即将恢复的内容</DialogTitle>
        <DialogDescription>已通过完整性校验。请确认这是你信任的备份。恢复会整体切换数据，不会将两份记忆合并。</DialogDescription>
        <div className="rounded-xl border bg-muted/25 px-4 py-2">
          <div className="flex items-center justify-between gap-2 border-b py-2 text-xs text-muted-foreground">
            <span>当前库 → 备份</span><span>{fmtTime(plan.created_at)}</span>
          </div>
          {Object.entries(quantities).map(([key, name]) =>
            <div key={key} className="grid grid-cols-[1fr_auto_1rem_minmax(3rem,auto)] items-center gap-2 py-1.5 text-sm tabular-nums">
              <span>{name}</span>
              <span className="text-right text-muted-foreground">{plan.current_counts[key]?.toLocaleString() ?? "读不出"}</span>
              <ArrowRight className="size-3.5 text-muted-foreground" />
              <b className="text-right font-medium text-primary">{plan.counts[key].toLocaleString()}</b>
            </div>)}
        </div>
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">查看 SHA-256 校验值</summary>
          <code className="mt-1 block break-all">{plan.sha256}</code>
        </details>
        <Callout tone="blue">
          {plan.own ? "现在的这份会先留成恢复点，随时能换回来。模型和密钥不用重设，连着的应用要重新连一次。"
            : "先保留当前库的恢复点。旧应用需要重新授权，模型整理暂停，密钥需重新填写。"}
          {state?.auto_restart ? "桌面服务会自动重启。" : "下次启动服务时生效。"}
        </Callout>
        <label className="flex cursor-pointer items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" disabled={act.busy} checked={confirmed} onCheckedChange={value => setConfirmed(value === true)} />
          换成这份备份，之后的聊天和记忆先收进恢复点
        </label>
        <ErrorNote error={act.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" disabled={act.busy} onClick={() => void cancel()}>取消</Button>
          <Button type="button" disabled={!confirmed || act.busy} onClick={() => void restore()}>{act.busy ? "正在准备…" : "确认恢复"}</Button>
        </div>
      </DialogContent>
    </Dialog>}
  </section>;
}
