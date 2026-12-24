import { useEffect, useState } from "react";
import { Check, FileUp, RotateCcw } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { api, type Batch, type ImportPreview, type ImportResult } from "../api";
import { useCardImport } from "../components/CardImport";
import { LiveProgress } from "../components/MemoryProgress";
import { useApp } from "../store";
import { Callout, ErrorNote, H2, Loading, Page, Tag, mono, useAction } from "../bits";
import { mayBeCard } from "../lib/card";
import { FORMAT, FORMAT_HINT, ROLE, fmtSize, fmtTime } from "../labels";

type Upload = { upload_id: string; filename: string; size: number };
const STEPS = ["选择文件", "核对说话人", "保存原文"];

export default function Import() {
  const { reload, chars, overview, go } = useApp();
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [result, setResult] = useState<ImportResult | null>(null);
  const [drag, setDrag] = useState(false);
  const act = useAction();
  const loadBatches = () => api.get<Batch[]>("/imports").then(setBatches).catch((e) => act.setError((e as Error).message));
  useEffect(() => { void loadBatches(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const card = useCardImport();
  const pick = async (file?: File) => {
    if (!file) return;
    setResult(null);
    const up = await act.run(() => api.upload(file));
    if (!up || (mayBeCard(file.name) && await card.look(file, up, /png$/i.test(file.name)))) return;
    if (!/png$/i.test(file.name)) setUpload(up);
  };
  const step = result ? 2 : upload ? 1 : 0;
  const nameOf = (id?: string) => chars.find((c) => c.id === id)?.name;

  return (
    <Page title="导入聊天记录" desc="把其他应用的聊天记录带进来。重复的内容会自动跳过，整批导入可以撤销。">
      <ol className="mb-5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
        {STEPS.map((s, i) => (
          <li key={s} className={cn("flex items-center gap-2", i === step ? "text-foreground" : "text-faint")}>
            <span className={cn("grid size-5 place-items-center rounded-full border font-mono text-[11px]", i < step && "border-transparent bg-primary text-primary-foreground", i === step && "border-foreground")}>{i < step ? <Check className="size-3" /> : i + 1}</span>{s}
            {i < STEPS.length - 1 && <span className="mx-1 h-px w-6 bg-border" />}
          </li>
        ))}
      </ol>

      {step === 0 && (
        <label onDragOver={(e) => { e.preventDefault(); setDrag(true); }} onDragLeave={() => setDrag(false)} onDrop={(e) => { e.preventDefault(); setDrag(false); void pick(e.dataTransfer.files[0]); }}
          className={cn("flex cursor-pointer flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-12 text-center transition-colors", drag ? "border-primary bg-primary/5" : "hover:bg-hover/50", (act.busy || card.busy) && "pointer-events-none opacity-60")}>
          <input type="file" className="sr-only" accept=".json,.jsonl,.txt,.zip,.md,.png" onChange={(e) => void pick(e.target.files?.[0])} />
          <FileUp className="size-6 text-muted-foreground" />
          <span className="text-[16px]">{act.busy ? "上传中……" : "选择或拖入一个文件"}</span>
          <span className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12.5px] text-muted-foreground">
            {Object.entries(FORMAT).map(([k, v]) => <span key={k}>{v}：{FORMAT_HINT[k]}</span>)}
            <span>酒馆角色卡：PNG 或 JSON，会变成一个伙伴</span>
          </span>
          <span className="text-[13px] text-muted-foreground">确认前只在本机预览。如果开启了云端自动整理，导入后内容会发给模型服务商。</span>
        </label>
      )}
      {card.ui}<ErrorNote error={act.error ?? card.error} />
      {step === 1 && upload && <Wizard upload={upload} onCancel={() => setUpload(null)} onDone={(r) => { setResult(r); setUpload(null); void loadBatches(); void reload(); }} />}
      {step === 2 && result && (
        <div className="rounded-2xl border bg-card p-5">
          <div className="text-[18px] font-semibold">原始对话已保存</div>
          <p className="mt-1.5 text-[14px] text-muted-foreground">{result.conversations} 段对话，新增 {result.inserted} 条消息，重复跳过 {result.duplicates} 条{result.skipped ? `，按设置跳过 ${result.skipped} 条` : ""}。</p>
          {result.warnings.map((w) => <Callout key={w} tone="yellow" className="mt-2">{w}</Callout>)}
          <LiveProgress />
          {!overview?.dreaming?.configured && <Callout tone="blue" className="mt-3">
            原文可以在「聊天记录」查看。配置模型后才能批量整理，也可以直接点「记一件事」。
          </Callout>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button size="sm" onClick={() => go("dream")}>查看整理进度</Button>
            <Button size="sm" variant="outline" onClick={() => go(result.session_ids?.[0] ? `timeline/${result.session_ids[0]}` : "timeline")}>查看聊天记录</Button>
            <Button size="sm" variant="ghost" onClick={() => setResult(null)}>再导入一个</Button>
          </div>
        </div>
      )}

      <H2 right={<span className="text-[13px] text-muted-foreground">撤销会移除这批原文，由它整理出的记忆移到回收站</span>}>导入记录</H2>
      {!batches ? <Loading /> : batches.length === 0 ? <p className="py-2 text-muted-foreground">还没有导入过。</p> : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13.5px]">
            <thead><tr className="border-b text-left text-[12.5px] text-muted-foreground [&>th]:h-9 [&>th]:px-2 [&>th]:font-medium"><th>文件</th><th>格式</th><th>归属伙伴</th><th>新增</th><th>重复</th><th>现存</th><th>时间</th><th /></tr></thead>
            <tbody>{batches.map((b) => <BatchRow key={b.id} b={b} who={nameOf(b.stats.character_id)} onReverted={() => { void loadBatches(); void reload(); }} />)}</tbody>
          </table>
        </div>
      )}
    </Page>
  );
}

function BatchRow({ b, who, onReverted }: { b: Batch; who?: string; onReverted: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const act = useAction();
  const revert = async () => {
    const result = await act.run(() => api.post<{
      deleted_events: number; trashed_memories: number; preserved_memories: number;
    }>("/imports/" + b.id + "/revert"));
    if (result) {
      toast("已撤销 " + result.deleted_events + " 条消息", {
        description: result.trashed_memories + " 条自动记忆移入回收站，另保留 " + result.preserved_memories + " 条经编辑、锁定或有其他来源的记忆。",
      });
      onReverted();
    }
  };
  return (
    <tr className={cn("border-b last:border-0 [&>td]:px-2 [&>td]:py-2.5", b.reverted_at && "text-muted-foreground")}>
      <td title={b.source_name} className="max-w-[220px] truncate">{b.source_name || "—"}</td>
      <td>{FORMAT[b.kind] ?? b.kind}</td>
      <td>{who ?? "—"}</td>
      <td className="tabular-nums">{b.stats.inserted ?? 0}</td>
      <td className="tabular-nums">{b.stats.duplicates ?? 0}</td>
      <td className="tabular-nums">{b.live_events}</td>
      <td className="whitespace-nowrap">{fmtTime(b.created_at)}</td>
      <td className="text-right">
        {b.reverted_at ? <Tag>已撤销</Tag> : !confirm ? (
          <Button size="sm" variant="ghost" className="h-7 text-destructive hover:text-destructive" onClick={() => setConfirm(true)}><RotateCcw />撤销</Button>
        ) : (
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[12.5px]">撤销 {b.live_events} 条消息和相关自动记忆？
            <Button size="sm" variant="destructive" className="h-7" disabled={act.busy} onClick={() => void revert()}>确定</Button>
            <Button size="sm" variant="ghost" className="h-7" onClick={() => setConfirm(false)}>取消</Button></span>
        )}
        {act.error && <div className="text-[12px] text-destructive">{act.error}</div>}
      </td>
    </tr>
  );
}

type ImportStatus = { active: false } | { active: true; processed: number; total: number };

function Saving({ id }: { id: string }) {
  const [status, setStatus] = useState<ImportStatus>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function update() {
      try {
        const value = await api.get<ImportStatus>("/imports/progress/" + id);
        if (active) { setStatus(value); setError(false); }
      } catch { if (active) setError(true); }
      if (active) timer = setTimeout(update, document.hidden ? 2500 : 500);
    }
    timer = setTimeout(update, 250);
    return () => { active = false; clearTimeout(timer); };
  }, [id]);
  const counts = status?.active && status.total > 0 ? status : undefined;
  return <div className="memory-meter compact w-full" role="status">
    <strong>{error ? "进度暂时不可用，正在重连…" : !counts ? "正在核对文件…" :
      counts.processed === counts.total ? "已核对全部消息，正在完成保存…" :
      <>已处理 {counts.processed.toLocaleString()} / {counts.total.toLocaleString()} 条消息</>}</strong>
    <progress aria-label="导入原文进度"
      max={counts?.total} value={counts?.processed}/>
    <span className="text-muted-foreground">正在本机去重并保存原文，请保持 Anima 运行。</span>
  </div>;
}

export function Wizard({ upload, onCancel, onDone, onBusyChange }: {
  upload: Upload;
  onCancel: () => void;
  onDone: (r: ImportResult) => void;
  onBusyChange?: (busy: boolean) => void;
}) {
  const { chars, currentSoul, overview } = useApp();
  const [format, setFormat] = useState("");
  const [p, setP] = useState<ImportPreview | null>(null);
  const [learn, setLearn] = useState(false);
  const [roles, setRoles] = useState<Record<string, string>>({});
  const [charId, setCharId] = useState<string>(currentSoul?.soul_type === "character" ? currentSoul.id : "none");
  const [previewError, setPreviewError] = useState<string | null>(null);
  const act = useAction();
  useEffect(() => {
    let current = true;
    setP(null);
    setPreviewError(null);
    void api.post<ImportPreview>("/imports/preview", { upload_id: upload.upload_id, format: format || null })
      .then(result => { if (current) setP(result); })
      .catch((e: Error) => { if (current) setPreviewError(e.message); });
    return () => { current = false; };
  }, [upload.upload_id, format]);
  useEffect(() => { setLearn(false); }, [roles, charId, format, upload.upload_id]);
  const roleOf = (name: string, suggested: string) => Object.prototype.hasOwnProperty.call(roles, name) ? roles[name] : suggested;
  const assistants = p?.speakers.filter((s) => roleOf(s.name, s.suggested) === "assistant").length ?? 0;
  const canLearn = charId !== "none" && assistants === 1 && p?.speakers.length === 2 &&
    p.speakers.some(s => roleOf(s.name, s.suggested) === "user");
  const [writing, setWriting] = useState(false);
  const cancel = async () => {
    if (act.busy) return;
    const discarded = await act.run(() => api.del("/uploads/" + upload.upload_id));
    if (discarded) onCancel();
  };
  const run = async () => {
    if (!p || act.busy) return;
    setWriting(true);
    const speaker_roles = Object.fromEntries(p.speakers.map((s) => [s.name, roleOf(s.name, s.suggested)]));
    onBusyChange?.(true);
    const r = await act.run(() => api.post<ImportResult>("/imports", { upload_id: upload.upload_id, format: p.format, character_id: charId === "none" ? null : charId, speaker_roles, learn_relationship: canLearn && learn }));
    setWriting(false);
    onBusyChange?.(false);
    if (r) onDone(r);
  };
  const sel = "h-8 w-auto max-w-full gap-1.5";
  return (
    <div className="import-review rounded-2xl border bg-card p-3 [overflow-wrap:anywhere] sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="min-w-0 text-[15px]">{upload.filename}</span><span className={cn(mono, "text-faint")}>{fmtSize(upload.size)}</span>
        <span className="ml-auto flex items-center gap-2 text-[13px] text-muted-foreground">格式
          <Select disabled={act.busy} value={format || p?.format || ""} onValueChange={(v) => { setFormat(v); setRoles({}); }}>
            <SelectTrigger size="sm" aria-label="格式" className={sel}><SelectValue placeholder="自动识别" /></SelectTrigger>
            <SelectContent>{Object.entries(FORMAT).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
          </Select>
        </span>
      </div>
      <ErrorNote error={previewError} />
      {!p && <>
        {!previewError && <Loading>正在分析文件……</Loading>}
        <ErrorNote error={act.error}/>
        <Button className="mt-4" variant="outline" disabled={act.busy} onClick={() => void cancel()}>重新选择文件</Button>
      </>}
      {p && (<>
        <div className={cn(mono, "mt-3 flex flex-wrap gap-x-5 text-[12px] text-muted-foreground")}>
          <span><b className="text-[15px] font-normal text-foreground">{p.conversation_count}</b> 段对话</span>
          <span><b className="text-[15px] font-normal text-foreground">{p.message_count}</b> 条消息</span>
          <span><b className="text-[15px] font-normal text-foreground">{p.already_imported}</b> 条已导入过</span>
        </div>
        {p.warnings.map((w) => <Callout key={w} tone="yellow" className="mt-3">{w}</Callout>)}

        <H2 className="mt-7">谁是谁</H2>
        <ul className="flex flex-col">
          {p.speakers.map((s) => (
            <li key={s.name} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 border-b py-2.5 last:border-0">
              <div className="min-w-0"><div className="text-[14.5px]">{s.name} <span className={cn(mono, "text-faint")}>{s.count} 条</span></div><div className="truncate text-[12.5px] text-muted-foreground">{s.sample}</div></div>
              <Select disabled={act.busy} value={roleOf(s.name, s.suggested)} onValueChange={(v) => setRoles({ ...roles, [s.name]: v })}>
                <SelectTrigger size="sm" aria-label={`${s.name} 导入为`} className={sel}><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(ROLE).filter(([k]) => k !== "merge" || p.format === "text").map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </li>
          ))}
        </ul>
        {p.format === "text" && <p className="mt-2 text-[12.5px] text-faint">纯文本按“说话人：内容”拆分。如果某个“说话人”其实是正文里的冒号（例如“注意：…”），选“并入上一条”。</p>}

        {overview.dreaming?.configured && overview.dreaming.policy.auto_extract && !overview.dreaming.policy.paused &&
          <Callout tone="yellow" className="mt-3">导入后将自动把对话交给已配置的整理模型。若要仅保存原文，请先在设置中暂停自动整理。</Callout>}
        <H2 className="mt-7">归属伙伴</H2>
        <div className="flex flex-wrap items-center gap-3">
          <Select disabled={act.busy} value={charId} onValueChange={setCharId}>
            <SelectTrigger size="sm" aria-label="归属伙伴" className={sel}><SelectValue /></SelectTrigger>
            <SelectContent>{chars.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}<SelectItem value="none">不归属伙伴</SelectItem></SelectContent>
          </Select>
          <span className="text-[12.5px] text-muted-foreground">“角色”一方说的话会记在这个伙伴名下。</span>
        </div>
        {canLearn && <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-xl border bg-secondary/40 p-3 text-sm">
          <input className="mt-1 size-4 shrink-0 accent-primary" type="checkbox" disabled={act.busy} checked={learn} onChange={e => setLearn(e.target.checked)}/>
          <span>确认是我与{chars.find(c => c.id === charId)?.name}的私聊，用来学习相处习惯
            <small className="mt-1 block leading-5 text-muted-foreground">只分析我说的话。可在印象依据中纠正，暂停学习期间不采用。撤销导入也会撤回这些依据。</small>
          </span>
        </label>}
        {assistants > 1 && charId !== "none" && <Callout tone="yellow" className="mt-3">有 {assistants} 个说话人被标为“角色”，它们都会记在同一个角色名下。群聊可以选择“不归属伙伴”。</Callout>}

        {p.sample.length > 0 && (<>
          <H2 className="mt-7">前几条预览</H2>
          <div className="flex flex-col gap-2.5">
            {p.sample.map((m, i) => {
              const role = roleOf(m.speaker, p.speakers.find((s) => s.name === m.speaker)?.suggested ?? "assistant");
              return (
                <div key={i} className={cn("max-w-[85%]", role === "user" && "self-end text-right", role === "skip" && "opacity-40")}>
                  <div className="text-[12px] text-faint">{m.speaker} · {ROLE[role]}{m.occurred_at ? " · " + fmtTime(m.occurred_at) : ""}</div>
                  <div className={cn("mt-0.5 inline-block whitespace-pre-wrap rounded-lg px-3 py-1.5 text-left text-[14.5px]", role === "user" ? "bg-[var(--tag-blue)]" : "bg-muted")}>{m.content}</div>
                </div>
              );
            })}
          </div>
        </>)}
        <ErrorNote error={act.error} />
        {writing && <Saving id={upload.upload_id}/>}
        <div className="mt-6 flex flex-wrap gap-2">
          <Button disabled={act.busy} onClick={() => void run()}>{act.busy ? "导入中……" : `导入 ${p.message_count} 条消息`}</Button>
          <Button disabled={act.busy} variant="outline" onClick={() => void cancel()}>取消</Button>
        </div>
      </>)}
    </div>
  );
}
