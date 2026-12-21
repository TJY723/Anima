import { useEffect, useState } from "react";
import { Check, PlugZap, Plus, RefreshCw, ShieldAlert, Trash2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api, type CostSummary, type EgressEntry, type ModelPreset, type ModelProvider, type ModelsConfig, type ProviderKind } from "../api";
import { useApp } from "../store";
import { Callout, Empty, ErrorNote, H2, Loading, Page, Tag, mono, useAction } from "../bits";
import { fmtTime } from "../labels";
import Recovery from "./Recovery";

const PURPOSE_LABEL: Record<string, string> = {
  story_write: "灵魂回忆写作",
  dream_extract: "梦境提取",
  auto_digest: "自动总结",
  embed_memory: "记忆向量化",
  embed_chunk: "知识块向量化",
  query_embed: "深度检索向量",
  deep_rerank: "深度重排序",
  soul_affect: "情感演化",
  soul_playground: "交互体验台",
  extract: "记忆提取",
  chat: "辅助对话",
};

export default function Settings({ embedded = false }: { embedded?: boolean }) {
  const { reload } = useApp();
  const [cfg, setCfg] = useState<ModelsConfig | null>(null);
  const [cost, setCost] = useState<CostSummary | null>(null);
  const [egress, setEgress] = useState<EgressEntry[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ name: string; kind: ProviderKind; base_url: string; api_key: string; model: string }>({
    name: "DeepSeek",
    kind: "openai_compatible",
    base_url: "https://api.deepseek.com/v1",
    api_key: "",
    model: "deepseek-flash",
  });
  const [discoveredModels, setDiscoveredModels] = useState<Record<string, string[]>>({});
  const act = useAction();

  const load = async () => {
    act.setError(null);
    try {
      const [c, eg, cs] = await Promise.all([
        api.get<ModelsConfig>("/models/config"),
        api.get<EgressEntry[]>("/egress", { limit: 60 }),
        api.get<CostSummary>("/models/cost", { days: 30 }),
      ]);
      setCfg(c);
      setEgress(eg);
      setCost(cs);
    } catch (e) {
      act.setError((e as Error).message);
    }
  };

  useEffect(() => { void load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const applyPreset = (p: ModelPreset) => {
    setForm({ name: p.name, kind: p.kind, base_url: p.base_url, api_key: "", model: p.suggested_model });
    setAdding(true);
  };

  const createProvider = async (enable = false) => {
    const prov = await act.run(() =>
      api.post<ModelProvider>("/models/providers", {
        name: form.name,
        kind: form.kind,
        base_url: form.base_url,
        api_key: form.api_key,
      })
    );
    if (!prov) return;
    if (enable && form.model.trim() && !cfg?.roles.extraction) {
      const enabled = await act.run(() => api.put("/models/roles/extraction", {
        provider_id: prov.id,
        model: form.model.trim(),
        temperature: 0.2,
      }));
      if (!enabled) toast.error("已保存接口，未能启用整理。请在下方选择模型。");
    }
    toast(`已添加模型接口“${prov.name}”`);
    setAdding(false);
    setForm({ ...form, api_key: "" });
    await Promise.all([load(), reload()]);
  };

  const testProvider = async (p: ModelProvider) => {
    const fallbackModel =
      cfg?.roles.extraction?.provider_id === p.id ? cfg.roles.extraction.model : "";
    const res = await act.run(() =>
      api.post<{ ok: boolean; latency_ms: number; models: string[]; message: string }>(
        `/models/providers/${p.id}/test`,
        { model: fallbackModel }
      )
    );
    if (res) {
      if (res.models?.length) {
        setDiscoveredModels((prev) => ({ ...prev, [p.id]: res.models }));
      }
      toast(res.message);
    }
  };

  const removeProvider = async (p: ModelProvider) => {
    if (await act.run(() => api.del(`/models/providers/${p.id}`))) {
      toast(`已删除“${p.name}”及其凭据`);
      await Promise.all([load(), reload()]);
    }
  };

  const reindexVectors = async () => {
    const r = await act.run(() =>
      api.post<{ memories_indexed: number; chunks_indexed: number; skipped: number }>("/embeddings/reindex")
    );
    if (r) {
      toast(`向量索引更新完成：新增记忆 ${r.memories_indexed} 条、知识块 ${r.chunks_indexed} 块`);
      await Promise.all([load(), reload()]);
    }
  };

  const savePolicy = async (changes: Record<string, unknown>) => {
    const next = await act.run(() => api.patch("/models/policy", { changes }));
    if (next) {
      await Promise.all([load(), reload()]);
      toast("已保存整理设置");
    }
  };

  if (!cfg) {
    const emptyBody = (
      <>
        {act.error && <Recovery />}
        <ErrorNote error={act.error} />
        {act.error ? <Button variant="outline" onClick={() => void load()}>重新加载模型设置</Button> : <Loading />}
      </>
    );
    return embedded ? <div className="space-y-4">{emptyBody}</div> : <Page title="设置与备份">{emptyBody}</Page>;
  }

  const content = (
    <>
      <ErrorNote error={act.error} />

      {/* 0. Data Sovereignty & Full Backup + Cost Control Strip */}
      <div className="grid gap-4 md:grid-cols-2">
        <Recovery />
        <div className="surface-card flex flex-col justify-between rounded-2xl border p-5">
          <div>
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[15px] font-medium">
                <Wallet className="size-4 text-[#c78d42] dark:text-[#e6c286]" />近 30 天外部模型成本监控
              </span>
              <span className="font-mono text-[11px] text-primary">
                {cost?.zero_cost_local ? "当前 ¥0（纯本地）" : `估算约 ¥${cost?.estimated_rmb.toFixed(4) ?? "0.0000"}`}
              </span>
            </div>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
              {cost?.note ?? "自动统计每次外部模型出站调用与 Token 消耗。"}
            </p>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border bg-muted/35 p-2.5 text-center font-mono text-[11.5px]">
            <div>
              <div className="text-faint">调用次数</div>
              <div className="mt-0.5 text-[14px] text-foreground">{cost?.calls ?? 0}</div>
            </div>
            <div>
              <div className="text-faint">总 Tokens</div>
              <div className="mt-0.5 text-[14px] text-foreground">{(cost?.total_tokens ?? 0).toLocaleString()}</div>
            </div>
            <div>
              <div className="text-faint">估算费用</div>
              <div className="mt-0.5 text-[14px] text-foreground">¥{cost?.estimated_rmb.toFixed(3) ?? "0.000"}</div>
            </div>
          </div>
        </div>
      </div>

      {/* 1. Providers */}
      <H2
        right={
          !adding && (
            <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
              <Plus />添加接口
            </Button>
          )
        }
      >
        模型供应商接口
      </H2>

      {cfg.secret_backend === "memory" && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
        本次试用只在内存中保留模型密钥，退出服务后需要重新填写。使用云端接口仍可能产生费用。
      </Callout>}
      {cfg.secret_backend === "file" && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
        此环境使用本地明文文件保存接口密钥。请限制数据目录的访问权限，避免同步整个目录。
      </Callout>}
      {cfg.legacy_secret_file && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
        数据目录中有旧版密钥文件，请妥善保管。更换对应密钥后，新密钥将存入 Windows 凭据管理器。
      </Callout>}
      {cfg.providers.length === 0 && !adding && (
        <div className="rounded-2xl border border-dashed p-5">
          <div className="text-[14.5px]">选择一个常用模板快速开始：</div>
          <div className="mt-3 flex flex-wrap gap-2">
            {cfg.presets.map((p) => (
              <Button key={p.id} size="sm" variant="outline" onClick={() => applyPreset(p)}>
                {p.name}
              </Button>
            ))}
          </div>
          <p className="mt-3 text-[12.5px] text-faint">
            本机模型可离线工作。使用云端接口前请核对服务地址、数据范围和计费规则。
          </p>
        </div>
      )}

      {adding && (
        <form
          onSubmit={(e) => { e.preventDefault(); void createProvider(); }}
          className="mb-4 rounded-2xl border bg-card p-5"
        >
          <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted-foreground">
            <span>快速填入预设：</span>
            {cfg.presets.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => applyPreset(p)}
                className="rounded-full border px-2.5 py-0.5 text-[12px] hover:border-primary hover:text-foreground"
              >
                {p.name}
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-[13px]">
              <span className="text-muted-foreground">名称</span>
              <Input className="mt-1" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </label>
            <label className="text-[13px]">
              <span className="text-muted-foreground">协议类型</span>
              <Select value={form.kind} onValueChange={(v) => setForm({ ...form, kind: v as ProviderKind })}>
                <SelectTrigger className="mt-1 w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="openai_compatible">OpenAI 兼容接口（DeepSeek / 硅基流动 / 百炼等）</SelectItem>
                  <SelectItem value="ollama">Ollama 原生接口（本机 11434）</SelectItem>
                </SelectContent>
              </Select>
            </label>
            <label className="text-[13px]">
              <span className="text-muted-foreground">Base URL</span>
              <Input className="mt-1 font-mono text-[13px]" value={form.base_url} onChange={(e) => setForm({ ...form, base_url: e.target.value })} required />
            </label>
            <label className="text-[13px]">
              <span className="text-muted-foreground">API Key（本机 Ollama 可留空）</span>
              <Input
                type="password"
                autoComplete="off"
                placeholder="sk-..."
                className="mt-1 font-mono text-[13px]"
                value={form.api_key}
                onChange={(e) => setForm({ ...form, api_key: e.target.value })}
              />
            </label>
            {!cfg.roles.extraction && <label className="text-[13px] sm:col-span-2">
              <span className="text-muted-foreground">整理模型名称</span>
              <Input className="mt-1 font-mono text-[13px]" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="例如 deepseek-flash 或 qwen2.5:7b" />
            </label>}
          </div>
          {(cfg.secret_backend === "windows" || cfg.secret_backend === "keyring") &&
            <p className="mt-3 text-sm text-muted-foreground">密钥将保存在{cfg.secret_backend === "windows" ? " Windows 凭据管理器" : "系统密钥库"}。</p>}
          {!cfg.roles.extraction && <p className="mt-3 text-sm leading-6 text-muted-foreground">
            启用整理后，待处理的对话和相关记忆会按下方规则发送给这个接口，可能产生费用。只保存接口可以稍后再选模型。
          </p>}
          <div className="mt-4 flex flex-wrap gap-2">
            {!cfg.roles.extraction && <Button size="sm" type="button" disabled={act.busy || !form.model.trim() || !form.name.trim() || !form.base_url.trim()}
              onClick={() => void createProvider(true)}><Check />保存并启用整理</Button>}
            <Button size="sm" type="submit" variant={cfg.roles.extraction ? "default" : "outline"} disabled={act.busy}>仅保存接口</Button>
            <Button size="sm" type="button" variant="ghost" disabled={act.busy} onClick={() => { setAdding(false); setForm({ ...form, api_key: "" }); }}>取消</Button>
          </div>
        </form>
      )}

      {cfg.providers.length > 0 && (
        <ul className="divide-y rounded-2xl border bg-card">
          {cfg.providers.map((p) => (
            <ProviderRow
              key={p.id}
              p={p}
              models={discoveredModels[p.id] ?? []}
              busy={act.busy}
              onTest={() => void testProvider(p)}
              onDelete={() => void removeProvider(p)}
              onUpdated={async () => { await Promise.all([load(), reload()]); }}
            />
          ))}
        </ul>
      )}

      {/* 2. Role bindings */}
      <H2 right={<span className="text-[12.5px] text-faint">可为后台整理与对话指定不同规格的模型</span>}>
        模型用途分配
      </H2>
      <div className="divide-y rounded-2xl border bg-card px-5">
        <RoleRow
          title="整理与提取模型（必选）"
          desc="用于梦境阅读历史对话、提取候选记忆与合并去重。建议使用指令遵循与 JSON 输出稳定的模型。"
          role="extraction"
          current={cfg.roles.extraction}
          providers={cfg.providers}
          discovered={discoveredModels}
          onSaved={async () => { await Promise.all([load(), reload()]); }}
        />
        <RoleRow
          title="对话与推理模型（可选）"
          desc="留空时默认复用上方的整理模型。"
          role="chat"
          current={cfg.roles.chat}
          providers={cfg.providers}
          discovered={discoveredModels}
          onSaved={async () => { await Promise.all([load(), reload()]); }}
        />
        <RoleRow
          title="向量嵌入模型（Embedding · 深度检索 & 知识库）"
          desc="用于为记忆和知识库分块建立语义向量（如 SiliconFlow 的 BAAI/bge-m3、OpenAI text-embedding-3-small 或 Ollama bge-m3）。"
          role="embedding"
          current={cfg.roles.embedding}
          providers={cfg.providers}
          discovered={discoveredModels}
          hideTemp
          onSaved={async () => { await Promise.all([load(), reload()]); }}
        />
        <RoleRow
          title="重排序模型（Rerank · 深度检索精排）"
          desc="调用标准 /rerank 接口对跨来源候选（长期记忆 + 知识库 + 跨对话历史）精排（如 SiliconFlow 的 BAAI/bge-reranker-v2-m3、Jina、Cohere）。"
          role="rerank"
          current={cfg.roles.rerank}
          providers={cfg.providers}
          discovered={discoveredModels}
          hideTemp
          onSaved={async () => { await Promise.all([load(), reload()]); }}
        />
        {cfg.vectors && (
          <div className="flex flex-wrap items-center justify-between gap-3 py-3.5">
            <div className="text-[13px] text-muted-foreground">
              向量索引状态：记忆 <b className="font-mono text-foreground">{cfg.vectors.embedded_memories}/{cfg.vectors.total_memories}</b> · 知识库分块 <b className="font-mono text-foreground">{cfg.vectors.embedded_chunks}/{cfg.vectors.total_chunks}</b>
            </div>
            <Button size="sm" variant="outline" className="h-8" disabled={act.busy || !cfg.vectors.configured} onClick={() => void reindexVectors()}>
              <RefreshCw className={cn(act.busy && "animate-spin")} />一键重建向量索引
            </Button>
          </div>
        )}
      </div>

      {/* 3. Policy & Budget */}
      <H2>整理规则与预算</H2>
      <div className="divide-y rounded-2xl border bg-card px-5">
        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">免打扰自动整理（推荐）</div>
            <div className="text-[12.5px] text-muted-foreground">开启后，有你原话支持的明确事实和合理推断会自动保存。仅由助手提出的个人偏好、冲突或不确定的内容仍需确认。关闭后逐条核对推断。</div>
          </div>
          <Switch checked={cfg.policy.quiet_mode} onCheckedChange={(v) => void savePolicy({ quiet_mode: v })} />
        </div>

        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">导入对话后自动排队提取</div>
            <div className="text-[12.5px] text-muted-foreground">开启且服务保持运行时，新导入的聊天记录会在后台自动整理。</div>
          </div>
          <Switch checked={cfg.policy.auto_extract} onCheckedChange={(v) => void savePolicy({ auto_extract: v })} />
        </div>

        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">仅在闲时启动后台整理</div>
            <div className="text-[12.5px] text-muted-foreground">按北京时间，工作日 9–12 点和 14–18 点暂停，周末不限。手动整理不受限制。实际费用以供应商为准。</div>
          </div>
          <Switch checked={!!cfg.policy.off_peak_only} onCheckedChange={(v) => void savePolicy({ off_peak_only: v })} />
        </div>

        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">超预算时自动降级为纯本地节能模式</div>
            <div className="text-[12.5px] text-muted-foreground">触发每日 Token 上限后，自动切换本地 FTS5 毫秒检索，不报错也不中断对话。</div>
          </div>
          <Switch checked={cfg.policy.fallback_to_eco_on_budget ?? true} onCheckedChange={(v) => void savePolicy({ fallback_to_eco_on_budget: v })} />
        </div>

        <div className="flex items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">暂停所有后台自动整理</div>
            <div className="text-[12.5px] text-muted-foreground">紧急止损开关：开启后后台不再主动发起模型请求。</div>
          </div>
          <Switch checked={cfg.policy.paused} onCheckedChange={(v) => void savePolicy({ paused: v })} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">每日模型用量提醒与自动暂停</div>
            <div className="text-[12.5px] text-muted-foreground">
              今日已用 <b className="font-mono text-foreground">{cfg.today_usage.total_tokens.toLocaleString()}</b> tokens（{cfg.today_usage.calls} 次调用）。按 UTC 日统计，达到后停止新请求，在途请求可能超出。设为 0 表示不限制。
            </div>
          </div>
          <BudgetEditor value={cfg.policy.daily_token_budget} onSave={(v) => void savePolicy({ daily_token_budget: v })} />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">直接入库最低置信度</div>
            <div className="text-[12.5px] text-muted-foreground">
              关闭免打扰时按此值检查你的明确陈述。选 90% 或全部确认时，也会覆盖上方的免打扰设置。
            </div>
          </div>
          <Select
            value={cfg.policy.auto_admit_confidence.toFixed(2)}
            onValueChange={(v) => void savePolicy({ auto_admit_confidence: parseFloat(v) })}
          >
            <SelectTrigger size="sm" className="h-8 w-auto gap-1.5 font-mono"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="0.70">70%（较宽松）</SelectItem>
              <SelectItem value="0.80">80%（推荐）</SelectItem>
              <SelectItem value="0.90">90%（严格）</SelectItem>
              <SelectItem value="1.00">100%（全部先待我确认）</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 py-3.5">
          <div>
            <div className="text-[14.5px]">夜间定时整理</div>
            <div className="text-[12.5px] text-muted-foreground">当Anima服务在后台持续运行时，在指定整点自动整理未读对话。</div>
          </div>
          <div className="flex items-center gap-2.5">
            <Select
              value={String(cfg.policy.schedule_hour)}
              disabled={!cfg.policy.nightly_enabled}
              onValueChange={(v) => void savePolicy({ schedule_hour: parseInt(v, 10) })}
            >
              <SelectTrigger size="sm" className="h-8 w-auto font-mono"><SelectValue /></SelectTrigger>
              <SelectContent>
                {Array.from({ length: 24 }, (_, h) => (
                  <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Switch checked={cfg.policy.nightly_enabled} onCheckedChange={(v) => void savePolicy({ nightly_enabled: v })} />
          </div>
        </div>
      </div>

      {/* 4. Outbound transparency log */}
      <H2 right={<span className="text-[12.5px] text-faint">每次把对话或记忆发给模型都会在此留痕（安全原则 #3）</span>}>
        出站日志
      </H2>
      {!egress ? (
        <Loading />
      ) : egress.length === 0 ? (
        <Empty title="还没有任何出站请求">迄今为止，没有任何对话或记忆被发送给外部模型。</Empty>
      ) : (
        <div className="overflow-x-auto rounded-2xl border bg-card">
          <table className="w-full min-w-[700px] border-collapse text-[13px]">
            <thead>
              <tr className="border-b text-left text-[12px] text-muted-foreground [&>th]:h-9 [&>th]:px-3 [&>th]:font-medium">
                <th>时间</th>
                <th>供应商 / 模型</th>
                <th>用途</th>
                <th>携带条目</th>
                <th>输入 / 输出 Token</th>
                <th>耗时</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {egress.map((e) => (
                <tr key={e.id} className="border-b last:border-0 [&>td]:px-3 [&>td]:py-2.5">
                  <td className="whitespace-nowrap font-mono text-[12px] text-muted-foreground">{fmtTime(e.at)}</td>
                  <td>
                    <span>{e.provider}</span>
                    <span className="ml-1.5 font-mono text-[12px] text-faint">{e.model}</span>
                  </td>
                  <td>{PURPOSE_LABEL[e.purpose] ?? e.purpose}</td>
                  <td className="font-mono text-[12px] tabular-nums">{e.item_refs?.length ?? 0} 项</td>
                  <td className="font-mono text-[12px] tabular-nums">
                    {e.tokens_in ?? "—"} / {e.tokens_out ?? "—"}
                  </td>
                  <td className="font-mono text-[12px] tabular-nums text-faint">
                    {e.duration_ms != null ? `${e.duration_ms} ms` : "—"}
                  </td>
                  <td>
                    {e.status === "ok" ? (
                      <Tag color="green">成功</Tag>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-destructive" title={e.error ?? ""}>
                        <ShieldAlert className="size-3.5" />失败
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );

  if (embedded) return <div>{content}</div>;
  return (
    <Page
      title="模型与备份设置"
      desc="保管你的记忆库，选择整理模型，查看用量和外发记录。模型密钥单独保存在本机，不随备份导出。"
    >
      {content}
    </Page>
  );
}

function ProviderRow({
  p,
  models,
  busy,
  onTest,
  onDelete,
  onUpdated,
}: {
  p: ModelProvider;
  models: string[];
  busy: boolean;
  onTest: () => void;
  onDelete: () => void;
  onUpdated: () => Promise<void>;
}) {
  const [editingKey, setEditingKey] = useState(false);
  const [newKey, setNewKey] = useState("");
  const act = useAction();

  const saveKey = async () => {
    const res = await act.run(() => api.patch(`/models/providers/${p.id}`, { api_key: newKey }));
    if (res) {
      toast(newKey.trim() ? "已更新 API Key" : "已清除 API Key");
      setEditingKey(false);
      setNewKey("");
      await onUpdated();
    }
  };

  return (
    <li className="px-5 py-3.5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[15px]">
            <span>{p.name}</span>
            <Tag color={p.kind === "ollama" ? "green" : "blue"}>
              {p.kind === "ollama" ? "Ollama 本机" : "OpenAI 兼容"}
            </Tag>
            <span className={cn(mono, "text-faint")}>
              {p.credential_error ? "密钥不可用" : p.has_api_key ? `密钥 ${p.key_hint}` : "未填密钥"}
            </span>
          </div>
          <div className={cn(mono, "mt-0.5 truncate text-[12px] text-muted-foreground")}>{p.base_url}</div>
          {p.credential_error && <p className="mt-1 text-sm text-destructive">{p.credential_error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Button size="sm" variant="outline" className="h-7 text-[12.5px]" disabled={busy || act.busy} onClick={onTest}>
            <PlugZap />测试连接
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-[12.5px]" onClick={() => setEditingKey(!editingKey)}>
            更换密钥
          </Button>
          <Button size="sm" variant="ghost" className="h-7 text-destructive hover:text-destructive" disabled={busy} onClick={onDelete}>
            <Trash2 />
          </Button>
        </div>
      </div>

      {editingKey && (
        <div className="mt-2.5 flex items-center gap-2">
          <Input
            type="password"
            placeholder="输入新的 API Key（留空保存将清除密钥）"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            className="h-8 max-w-[360px] font-mono text-[12.5px]"
          />
          <Button size="sm" className="h-8" disabled={act.busy} onClick={() => void saveKey()}>保存</Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditingKey(false)}>取消</Button>
        </div>
      )}

      {models.length > 0 && (
        <Callout tone="blue" className="mt-2.5">
          <span className="text-[12px]">已读取可用模型（共 {models.length} 个）：</span>
          <span className="ml-1 font-mono text-[11.5px] text-foreground">{models.slice(0, 8).join(" · ")}{models.length > 8 ? " …" : ""}</span>
        </Callout>
      )}
      <ErrorNote error={act.error} />
    </li>
  );
}

function RoleRow({
  title,
  desc,
  role,
  current,
  providers,
  discovered,
  hideTemp,
  onSaved,
}: {
  title: string;
  desc: string;
  role: "extraction" | "chat" | "embedding" | "rerank";
  current: ModelsConfig["roles"]["extraction"];
  providers: ModelProvider[];
  discovered: Record<string, string[]>;
  hideTemp?: boolean;
  onSaved: () => Promise<void>;
}) {
  const [provId, setProvId] = useState(current?.provider_id ?? (providers[0]?.id ?? "none"));
  const [model, setModel] = useState(current?.model ?? "");
  const [temp, setTemp] = useState(String(current?.temperature ?? 0.2));
  const act = useAction();

  useEffect(() => {
    setProvId(current?.provider_id ?? (providers[0]?.id ?? "none"));
    setModel(current?.model ?? "");
    setTemp(String(current?.temperature ?? 0.2));
  }, [current?.provider_id, current?.model, current?.temperature, providers.length]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const pid = provId === "none" ? null : provId;
    const res = await act.run(() =>
      api.put(`/models/roles/${role}`, {
        provider_id: pid,
        model: pid ? model.trim() : "",
        temperature: parseFloat(temp) || 0.2,
      })
    );
    if (res) {
      toast("已更新模型用途配置");
      await onSaved();
    }
  };

  const suggestions = provId !== "none" ? (discovered[provId] ?? []) : [];

  return (
    <div className="py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <div className="text-[14.5px]">{title}</div>
          <div className="text-[12.5px] text-muted-foreground">{desc}</div>
        </div>
        {current && (
          <Tag color="blue">{current.provider_name} · {current.model}</Tag>
        )}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <Select value={provId} onValueChange={setProvId}>
          <SelectTrigger size="sm" className="h-8 min-w-[230px]"><SelectValue placeholder="选择供应商" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="none">未启用</SelectItem>
            {providers.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
          </SelectContent>
        </Select>

        {provId !== "none" && (
          <>
            <Input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="模型 ID，如 deepseek-flash"
              list={`models-${role}`}
              className="h-8 w-[240px] font-mono text-[13px]"
            />
            {suggestions.length > 0 && (
              <datalist id={`models-${role}`}>
                {suggestions.map((m) => <option key={m} value={m} />)}
              </datalist>
            )}
            {!hideTemp && (
              <label className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                温度
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temp}
                  onChange={(e) => setTemp(e.target.value)}
                  className="h-8 w-[72px] font-mono text-[12.5px]"
                />
              </label>
            )}
          </>
        )}

        <Button size="sm" variant="outline" className="h-8" disabled={act.busy || (provId !== "none" && !model.trim())} onClick={() => void save()}>
          保存
        </Button>
      </div>
      <ErrorNote error={act.error} />
    </div>
  );
}

function BudgetEditor({ value, onSave }: { value: number; onSave: (n: number) => void }) {
  const [val, setVal] = useState(String(value));
  useEffect(() => { setVal(String(value)); }, [value]);
  return (
    <span className="inline-flex items-center gap-2">
      <Input
        type="number"
        min="0"
        step="10000"
        value={val}
        onChange={(e) => setVal(e.target.value)}
        className="h-8 w-[130px] font-mono text-[13px]"
      />
      <Button size="sm" variant="outline" className="h-8" onClick={() => onSave(Math.max(0, parseInt(val || "0", 10)))}>
        设定
      </Button>
    </span>
  );
}
