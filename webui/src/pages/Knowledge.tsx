import { useEffect, useState } from "react";
import { BookOpen, Check, FileText, FileUp, Layers, Plus, RefreshCw, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api, type KnowledgeCollection, type KnowledgeDocument, type VectorStats } from "../api";
import { useApp } from "../store";
import { Callout, Empty, ErrorNote, Loading, Page, Tag, useAction } from "../bits";
import { SoulAvatar } from "../components/SoulAvatar";
import { fmtSize, fmtTime } from "../labels";

export default function Knowledge() {
  const { chars, agents, reload, go } = useApp();
  const [cols, setCols] = useState<KnowledgeCollection[] | null>(null);
  const [docs, setDocs] = useState<KnowledgeDocument[] | null>(null);
  const [vec, setVec] = useState<VectorStats | null>(null);
  const [selectedCol, setSelectedCol] = useState<string>("all");
  const [openDoc, setOpenDoc] = useState<KnowledgeDocument | null>(null);
  const [addingCol, setAddingCol] = useState(false);
  const [colTitle, setColTitle] = useState("");
  const [colDesc, setColDesc] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const [noteTitle, setNoteTitle] = useState("");
  const [noteBody, setNoteBody] = useState("");
  const act = useAction();

  const load = async (cid = selectedCol) => {
    try {
      const [c, d, v] = await Promise.all([
        api.get<KnowledgeCollection[]>("/knowledge/collections"),
        api.get<KnowledgeDocument[]>("/knowledge/documents", cid === "all" ? {} : { collection_id: cid }),
        api.get<VectorStats>("/embeddings/stats"),
      ]);
      setCols(c);
      setDocs(d);
      setVec(v);
    } catch (e) {
      act.setError((e as Error).message);
    }
  };

  useEffect(() => { void load(selectedCol); }, [selectedCol]); // eslint-disable-line react-hooks/exhaustive-deps

  const createCol = async () => {
    const c = await act.run(() => api.post<KnowledgeCollection>("/knowledge/collections", { title: colTitle.trim(), description: colDesc.trim() }));
    if (c) {
      toast(`已创建文集「${c.title}」`);
      setAddingCol(false); setColTitle(""); setColDesc("");
      setSelectedCol(c.id);
      await Promise.all([load(c.id), reload()]);
    }
  };

  const uploadFile = async (file?: File) => {
    if (!file) return;
    const doc = await act.run(async () => {
      const up = await api.upload(file);
      return api.post<KnowledgeDocument>("/knowledge/documents", {
        upload_id: up.upload_id,
        filename: up.filename,
        collection_ids: selectedCol === "all" ? [] : [selectedCol],
        auto_embed: true,
      });
    });
    if (doc) {
      toast(`已添加「${doc.title}」`);
      await Promise.all([load(selectedCol), reload()]);
    }
  };

  const createNote = async () => {
    const doc = await act.run(() =>
      api.post<KnowledgeDocument>("/knowledge/documents", {
        title: noteTitle.trim() || "新建笔记",
        content: noteBody,
        collection_ids: selectedCol === "all" ? [] : [selectedCol],
        auto_embed: true,
      })
    );
    if (doc) {
      toast(`已保存「${doc.title}」`);
      setAddingNote(false); setNoteTitle(""); setNoteBody("");
      await Promise.all([load(selectedCol), reload()]);
    }
  };

  const inspectDoc = async (id: string) => {
    if (openDoc?.id === id) { setOpenDoc(null); return; }
    const d = await act.run(() => api.get<KnowledgeDocument>(`/knowledge/documents/${id}`));
    if (d) setOpenDoc(d);
  };

  const removeDoc = async (doc: KnowledgeDocument) => {
    if (await act.run(() => api.del(`/knowledge/documents/${doc.id}`))) {
      toast(`已删除「${doc.title}」`);
      if (openDoc?.id === doc.id) setOpenDoc(null);
      await Promise.all([load(selectedCol), reload()]);
    }
  };

  const toggleGrant = async (col: KnowledgeCollection, principalId: string, currentlyAllowed: boolean) => {
    const updated = await act.run(() =>
      api.put<KnowledgeCollection>(`/knowledge/collections/${col.id}/grants`, {
        principal_id: principalId,
        read: !currentlyAllowed,
        write: false,
      })
    );
    if (updated) {
      toast(!currentlyAllowed ? "已允许查阅这个文集" : "已收回查阅权限");
      await load(selectedCol);
    }
  };

  const reindex = async () => {
    const r = await act.run(() => api.post<{ memories_indexed: number; chunks_indexed: number; skipped: number }>("/embeddings/reindex"));
    if (r) {
      toast(`索引已更新：资料 ${r.chunks_indexed} 段、记忆 ${r.memories_indexed} 条`);
      await Promise.all([load(selectedCol), reload()]);
    }
  };

  const activeCol = cols?.find((c) => c.id === selectedCol) ?? null;

  return (
    <Page
      title="资料库"
      desc="放进文档和笔记，再选择哪些伙伴可以查阅。"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {vec?.configured ? (
            <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reindex()}>
              <RefreshCw className={cn(act.busy && "animate-spin")} />
              更新索引 {vec.embedded_chunks}/{vec.total_chunks}
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => setAddingNote(!addingNote)}>
            <Plus />写笔记
          </Button>
          <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-[10px] bg-primary px-4 text-sm focus-within:ring-[3px] focus-within:ring-ring font-medium text-primary-foreground hover:bg-primary/90">
            <input type="file" className="sr-only" accept=".md,.txt,.json,.jsonl,.csv,.yaml,.yml,.py,.ts,.tsx,.js,.html,.pdf" onChange={(e) => void uploadFile(e.target.files?.[0])} />
            <FileUp className="size-4" />上传文档
          </label>
        </div>
      }
    >
      <ErrorNote error={act.error} />

      {!cols || !docs ? (
        <Loading />
      ) : (
        <div className="grid gap-x-10 gap-y-6 lg:grid-cols-[220px_minmax(0,1fr)]">
          {/* Left: Collections */}
          <aside className="flex flex-col gap-2">
            <div className={"mb-1 flex items-center justify-between px-3 text-[13px] text-muted-foreground"}>
              <span>文集</span>
              <button onClick={() => setAddingCol(!addingCol)} className="text-primary hover:underline">
                + 新建
              </button>
            </div>

            {addingCol && (
              <form
                onSubmit={(e) => { e.preventDefault(); void createCol(); }}
                className="mb-2 rounded-xl border bg-card p-3"
              >
                <Input placeholder="文集名称，例如菜谱" value={colTitle} onChange={(e) => setColTitle(e.target.value)} className="h-8 text-[13px]" required />
                <Input placeholder="简短说明（可选）" value={colDesc} onChange={(e) => setColDesc(e.target.value)} className="mt-2 h-8 text-[13px]" />
                <div className="mt-2.5 flex gap-1.5">
                  <Button size="sm" type="submit" className="h-7" disabled={act.busy || !colTitle.trim()}><Check />创建</Button>
                  <Button size="sm" type="button" variant="ghost" className="h-7" onClick={() => setAddingCol(false)}>取消</Button>
                </div>
              </form>
            )}

            <button
              onClick={() => setSelectedCol("all")}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] transition-colors",
                selectedCol === "all" ? "bg-[var(--wash)] font-semibold text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
              )}
            >
              <Layers className="size-4 shrink-0" />
              <span className="flex-1 truncate">全部文档</span>
            </button>

            {cols.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedCol(c.id)}
                className={cn(
                  "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] transition-colors",
                  selectedCol === c.id ? "bg-[var(--wash)] font-semibold text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
                )}
              >
                <BookOpen className="size-4 shrink-0" />
                <span className="flex-1 truncate">{c.title}</span>
                <span className="font-mono text-[12px] tabular-nums text-faint">{c.document_count}</span>
              </button>
            ))}
          </aside>

          {/* Right: Collection Grants + Documents */}
          <div className="min-w-0">
            {activeCol && (
              <section className="mb-6 rounded-2xl bg-[var(--wash)] px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-[18px] font-semibold">{activeCol.title}</h2>
                    {activeCol.description && <p className="mt-0.5 text-[13px] text-muted-foreground">{activeCol.description}</p>}
                  </div>
                  <span className="text-[13px] text-muted-foreground">谁可以查阅</span>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {[
                    ...chars.map((c) => ({ id: c.id, name: c.name, kind: "char" as const })),
                    ...agents.map((a) => ({ id: a.id, name: a.name, kind: "agent" as const })),
                  ].map((p) => {
                    const on = activeCol.grants.some((g) => g.principal_id === p.id && g.can_read);
                    return (
                      <button
                        key={p.id}
                        disabled={act.busy}
                        aria-pressed={on}
                        onClick={() => void toggleGrant(activeCol, p.id, on)}
                        className={cn(
                          "inline-flex h-9 items-center gap-1.5 rounded-[10px] border bg-card px-3 text-[14px] transition-colors",
                          on ? "border-primary/50 bg-primary/15 text-foreground" : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                        )}
                      >
                        <SoulAvatar name={p.name} size={20} />
                        {p.name}
                        {on && <Check className="size-3 text-primary" />}
                      </button>
                    );
                  })}
                  {chars.length === 0 && agents.length === 0 && (
                    <span className="text-[12.5px] text-faint">还没有伙伴。</span>
                  )}
                </div>
              </section>
            )}

            {addingNote && (
              <form
                onSubmit={(e) => { e.preventDefault(); void createNote(); }}
                className="mb-5 rounded-2xl border bg-card p-5"
              >
                <Input placeholder="标题" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} required />
                <Textarea
                  rows={6}
                  placeholder="写点什么。用 # 开头的行会作为小标题。"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  className="mt-3"
                  required
                />
                <div className="mt-3 flex gap-2">
                  <Button size="sm" type="submit" disabled={act.busy || !noteBody.trim()}><Check />保存笔记</Button>
                  <Button size="sm" type="button" variant="ghost" onClick={() => setAddingNote(false)}>取消</Button>
                </div>
              </form>
            )}

            {docs.length === 0 ? (
              <Empty title={activeCol ? "这个文集里还没有文档" : "还没有文档"}>
                支持 PDF、Markdown、TXT、JSON 和代码文件。只有你允许的伙伴才能查阅。
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAddingNote(true)}><Plus />写笔记</Button>
                </div>
              </Empty>
            ) : (
              <ul className="divide-y">
                {docs.map((d) => {
                  const isOpen = openDoc?.id === d.id;
                  return (
                    <li key={d.id} className="py-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button onClick={() => void inspectDoc(d.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <div className="truncate text-[15px] text-foreground">{d.title}</div>
                            <div className={"mt-0.5 flex flex-wrap gap-x-3 text-[13px] text-muted-foreground"}>
                              <span>{d.chunk_count} 段</span>
                              <span>{fmtSize(d.size)}</span>
                              <span>{fmtTime(d.created_at, false)}</span>
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-2">
                          {d.embedded_chunks && d.embedded_chunks >= d.chunk_count ? (
                            <Tag color="green">可按意思查找</Tag>
                          ) : null}
                          <Button size="sm" variant="ghost" className="size-9 p-0 text-faint hover:text-destructive" aria-label={"删除 " + d.title} onClick={() => void removeDoc(d)}>
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>

                      {isOpen && openDoc?.chunks && (
                        <div className="mt-3 space-y-2 border-t pt-3">
                          {openDoc.chunks.map((chk) => (
                            <div key={chk.id} className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-[13px]">
                              <div className={"mb-1 text-[12.5px] text-muted-foreground"}>
                                第 {chk.ordinal + 1} 段
                              </div>
                              <p className="whitespace-pre-wrap leading-relaxed text-muted-foreground">{chk.content}</p>
                            </div>
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {vec && !vec.configured && docs.length > 0 && (
              <Callout className="mt-4">
                现在按关键词查找。配置语义查找模型后，也能按意思找到内容。<button className="ml-1 text-primary hover:underline" onClick={() => go("settings")}>去设置</button>
              </Callout>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
