import { useEffect, useState } from "react";
import { BookOpen, Check, Cpu, FileText, FileUp, FolderPlus, Layers, Plus, RefreshCw, Trash2, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { api, type KnowledgeCollection, type KnowledgeDocument, type VectorStats } from "../api";
import { useApp } from "../store";
import { Callout, Empty, ErrorNote, Loading, Page, Tag, mono, useAction } from "../bits";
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
      toast(`已入库「${doc.title}」（${doc.chunk_count} 个分块）`);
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
      toast(`已保存并索引「${doc.title}」（${doc.chunk_count} 个分块）`);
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
      toast(!currentlyAllowed ? "已授权检索该文集" : "已收回该文集检索权限");
      await load(selectedCol);
    }
  };

  const reindex = async () => {
    const r = await act.run(() => api.post<{ memories_indexed: number; chunks_indexed: number; skipped: number }>("/embeddings/reindex"));
    if (r) {
      toast(`向量更新完成：新增嵌入 ${r.chunks_indexed} 知识块、${r.memories_indexed} 条记忆`);
      await Promise.all([load(selectedCol), reload()]);
    }
  };

  const activeCol = cols?.find((c) => c.id === selectedCol) ?? null;

  return (
    <Page
      wide
      title="知识库"
      desc="一次上传文档，按文集授权给指定角色与工具共享检索。文件按内容哈希去重存储，支持 Markdown 分块、全文索引与向量嵌入。"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {vec?.configured ? (
            <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reindex()}>
              <RefreshCw className={cn(act.busy && "animate-spin")} />
              更新向量（{vec.embedded_chunks}/{vec.total_chunks} 块）
            </Button>
          ) : (
            <Button size="sm" variant="outline" onClick={() => go("settings")}>
              配置嵌入 / 重排模型 →
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => setAddingNote(!addingNote)}>
            <Plus />粘贴笔记
          </Button>
          <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground hover:bg-primary/90">
            <input type="file" className="sr-only" accept=".md,.txt,.json,.jsonl,.csv,.yaml,.yml,.py,.ts,.tsx,.js,.html,.pdf" onChange={(e) => void uploadFile(e.target.files?.[0])} />
            <FileUp className="size-3.5" />上传文档
          </label>
        </div>
      }
    >
      <ErrorNote error={act.error} />

      {!cols || !docs ? (
        <Loading />
      ) : (
        <div className="grid gap-8 lg:grid-cols-[240px_minmax(0,1fr)]">
          {/* Left: Collections */}
          <aside className="flex flex-col gap-2">
            <div className={cn(mono, "mb-1 flex items-center justify-between px-3 text-faint")}>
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
                <Input placeholder="文集名称，如 技术规范" value={colTitle} onChange={(e) => setColTitle(e.target.value)} className="h-8 text-[13px]" required />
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
                selectedCol === "all" ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)] text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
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
                  selectedCol === c.id ? "bg-[var(--pill)] shadow-[inset_0_0_0_1px_var(--border)] text-foreground" : "text-muted-foreground hover:bg-hover hover:text-foreground",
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
              <section className="mb-5 rounded-2xl border bg-card/85 px-5 py-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-[18px] font-light">{activeCol.title}</h2>
                    {activeCol.description && <p className="mt-0.5 text-[13px] text-muted-foreground">{activeCol.description}</p>}
                  </div>
                  <span className="text-[12px] text-faint">点击下方主体即可授权或撤回检索权限</span>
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
                        onClick={() => void toggleGrant(activeCol, p.id, on)}
                        className={cn(
                          "inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors",
                          on ? "border-primary/50 bg-primary/15 text-foreground" : "text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                        )}
                      >
                        {p.kind === "char" ? <Users className="size-3" /> : <Cpu className="size-3" />}
                        {p.name}
                        {on && <Check className="size-3 text-primary" />}
                      </button>
                    );
                  })}
                  {chars.length === 0 && agents.length === 0 && (
                    <span className="text-[12.5px] text-faint">还没有角色或接入的工具。</span>
                  )}
                </div>
              </section>
            )}

            {addingNote && (
              <form
                onSubmit={(e) => { e.preventDefault(); void createNote(); }}
                className="mb-5 rounded-2xl border bg-card p-5"
              >
                <Input placeholder="文档标题（例如：项目架构规范）" value={noteTitle} onChange={(e) => setNoteTitle(e.target.value)} required />
                <Textarea
                  rows={6}
                  placeholder="支持 Markdown 标题分块（# / ## / ###），保存后立即建立全文索引；若已配置 Embedding 模型会自动生成向量。"
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  className="mt-3 font-mono text-[13px]"
                  required
                />
                <div className="mt-3 flex gap-2">
                  <Button size="sm" type="submit" disabled={act.busy || !noteBody.trim()}><Check />保存并建索引</Button>
                  <Button size="sm" type="button" variant="ghost" onClick={() => setAddingNote(false)}>取消</Button>
                </div>
              </form>
            )}

            {docs.length === 0 ? (
              <Empty title="这个文集里还没有文档">
                上传 Markdown、TXT、JSON 或代码文件，或点击上方「粘贴笔记」，即可被授权的角色和 Agent 实时检索。
                <div className="mt-4 flex justify-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setAddingNote(true)}><FolderPlus />新建笔记</Button>
                </div>
              </Empty>
            ) : (
              <ul className="divide-y rounded-2xl border bg-card">
                {docs.map((d) => {
                  const isOpen = openDoc?.id === d.id;
                  return (
                    <li key={d.id} className="px-5 py-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <button onClick={() => void inspectDoc(d.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <FileText className="size-4 shrink-0 text-muted-foreground" />
                          <div className="min-w-0">
                            <div className="truncate text-[15px] text-foreground">{d.title}</div>
                            <div className={cn(mono, "mt-0.5 flex flex-wrap gap-x-3 text-[11.5px] text-faint")}>
                              <span>{d.chunk_count} 分块</span>
                              <span>{fmtSize(d.size)}</span>
                              <span>{fmtTime(d.created_at, false)}</span>
                            </div>
                          </div>
                        </button>
                        <div className="flex items-center gap-2">
                          {d.embedded_chunks && d.embedded_chunks >= d.chunk_count ? (
                            <Tag color="green">向量已建</Tag>
                          ) : (
                            <Tag>FTS5</Tag>
                          )}
                          <Button size="sm" variant="ghost" className="size-7 p-0 text-faint hover:text-destructive" onClick={() => void removeDoc(d)}>
                            <Trash2 className="size-3.5" />
                          </Button>
                        </div>
                      </div>

                      {isOpen && openDoc?.chunks && (
                        <div className="mt-3 space-y-2 border-t pt-3">
                          {openDoc.chunks.map((chk) => (
                            <div key={chk.id} className="rounded-xl bg-muted/40 px-3.5 py-2.5 text-[13px]">
                              <div className={cn(mono, "mb-1 text-[10.5px] text-faint")}>
                                分块 #{chk.ordinal + 1} · 约 {chk.token_count} tokens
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
                当前使用 SQLite FTS5 全文检索（已可用）。在「模型与设置」中配置 Embedding 与 Rerank API 后，深度检索将同时启用语义向量与交叉重排序。
              </Callout>
            )}
          </div>
        </div>
      )}
    </Page>
  );
}
