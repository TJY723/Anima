import { useEffect, useState } from "react";
import { Check, ChevronRight, PlugZap, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { api, type CostSummary, type EgressEntry, type ModelProvider, type ModelsConfig } from "../api";
import { useApp, type SettingsSection } from "../store";
import { Block, Callout, ErrorNote, Loading, useAction } from "../bits";
import { fmtTime } from "../labels";
import { ModelConnect } from "../components/ModelConnect";
import { NO_MODEL, connectBody, readyToTry, type Connected } from "../lib/models";
import { KeepRules } from "./KeepRules";
import ModelHabits from "./ModelHabits";
import Recovery from "./Recovery";
import ServiceConnection from "./ServiceConnection";

const PURPOSE_LABEL: Record<string, string> = {
  story_write: "写长篇回忆",
  dream_extract: "整理记忆",
  memory_edit: "帮你改记忆",
  auto_digest: "自动总结",
  embed_memory: "建立记忆索引",
  embed_chunk: "建立资料索引",
  query_embed: "深度回忆",
  deep_rerank: "深度回忆排序",
  soul_affect: "更新心情",
  soul_mood: "体会心情",
  soul_playground: "对话",
  soul_rewrite: "对话改口",
  soul_world: "伙伴在小世界聊天",
  soul_together: "几个伙伴一起聊",
  soul_day: "伙伴的作息",
  soul_journal: "伙伴写日记",
  soul_care: "主动关心",
  soul_circle: "记住朋友的事",
  speech_say: "把话读出来",
  speech_hear: "听写你的话",
  picture_look: "看你发的图",
  picture_idea: "想好画什么",
  picture_draw: "画图",
  extract: "整理记忆",
  chat: "辅助对话",
};

export default function Settings({ section }: { section?: SettingsSection }) {
  const active = !!section && section !== "help" && section !== "plain";
  const { reload } = useApp();
  const [cfg, setCfg] = useState<ModelsConfig | null>(null);
  const [cost, setCost] = useState<CostSummary | null>(null);
  const [egress, setEgress] = useState<EgressEntry[] | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(NO_MODEL);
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

  useEffect(() => {
    if (active) void load();
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const added = async (made: { id: string; name: string }, models: string[] = []) => {
    setDiscoveredModels(prev => ({ ...prev, [made.id]: models }));
    setAdding(false);
    setForm(NO_MODEL);
    await Promise.all([load(), reload()]);
  };

  /* The service has to answer once before it is kept. Saving without that is offered only after a failure. */
  const connect = async () => {
    if (act.busy || !readyToTry(form)) return;
    const first = !cfg?.roles.extraction;
    const made = await act.run(() => api.post<Connected>("/models/connect", connectBody(form, first)));
    if (!made) return;
    toast.success(made.search ? `「${made.provider.name}」能用。到下面「找记忆的模型」里建立索引` : first ? `接上了，正在用 ${made.model}` : `「${made.provider.name}」能用，已经添加`);
    await added(made.provider, made.models);
  };

  const keepAnyway = async () => {
    const { model, use: _, ...body } = connectBody(form, false);
    const made = await act.run(() => api.post<ModelProvider>("/models/providers", body));
    if (!made) return;
    if (model && !cfg?.roles.extraction) await act.run(() => api.put("/models/roles/extraction", { provider_id: made.id, model, temperature: 0.2 }));
    toast(`已保存「${made.name}」，还没有验证过`);
    await added(made);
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
      toast(`索引已更新：记忆 ${r.memories_indexed} 条、资料 ${r.chunks_indexed} 段`);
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

  // Retain the draft in component state, never in storage or a hidden password field.
  if (!section) return <ServiceConnection/>;
  if (section === "plain") return <ModelHabits/>;
  if (!active) return null;
  if (!cfg) return <div className="space-y-4">
    {act.error && <Recovery />}
    <ErrorNote error={act.error} />
    {act.error ? <Button variant="outline" onClick={() => void load()}>重新加载模型设置</Button> : <Loading />}
  </div>;

  const refresh = async () => { await Promise.all([load(), reload()]); };
  const role = (key: keyof ModelsConfig["roles"], title: string, desc: string, plain = false, example?: string, local = !example) =>
    <RoleRow title={title} desc={desc} role={key} current={cfg.roles[key]} providers={local ? cfg.providers : cfg.providers.filter(p => p.kind !== "ollama")}
      discovered={discoveredModels} hideTemp={plain} example={example} onSaved={refresh} />;
  const rule = (key: "auto_extract" | "read_moods" | "quiet_mode" | "off_peak_only" | "paused" | "fallback_to_eco_on_budget", title: string, hint: string, fallback = false) =>
    <label className="switch-line"><span>{title}<small>{hint}</small></span>
      <Switch checked={cfg.policy[key] ?? fallback} disabled={act.busy} onCheckedChange={v => void savePolicy({ [key]: v })} />
    </label>;

  return <>
    <ErrorNote error={section === "models" && form.preset ? null : act.error} />

    {section === "models" && <div className="split">
      <div>
        <Block title="模型服务" hint="整理记忆需要一个模型。可以用本机的 Ollama，也可以填云端服务的密钥。"
          action={!adding && cfg.providers.length > 0 && <Button size="sm" variant="ghost" onClick={() => setAdding(true)}><Plus />添加服务</Button>}>
          {cfg.secret_backend === "memory" && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
            本次试用只在内存中保留模型密钥，退出服务后需要重新填写。使用云端接口仍可能产生费用。
          </Callout>}
          {cfg.secret_backend === "file" && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
            此环境使用本地明文文件保存接口密钥。请限制数据目录的访问权限，避免同步整个目录。
          </Callout>}
          {cfg.legacy_secret_file && <Callout icon={<ShieldAlert className="size-4" />} tone="blue">
            数据目录中有旧版密钥文件，请妥善保管。更换对应密钥后，新密钥将存入 Windows 凭据管理器。
          </Callout>}
          {(adding || cfg.providers.length === 0) && <div className={cn("model-add", cfg.providers.length > 0 && "panel-form p-5")}>
            <ModelConnect presets={cfg.presets} draft={form} onChange={d => { act.setError(null); setForm(d); }} busy={act.busy} onEnter={() => void connect()}/>
            {form.preset && <>
              <p className="part-hint">
                {cfg.roles.extraction ? "验证时会发一句“你好”。现在用的模型不变，添加后可以在下面选它。填嵌入模型的名称也可以，会自动用来找记忆。"
                  : "验证时会发一句“你好”。接上以后，你们的对话和相关记忆会发给这家服务，可能产生费用。"}
                {(cfg.secret_backend === "windows" || cfg.secret_backend === "keyring") && `密钥存在${cfg.secret_backend === "windows" ? " Windows 凭据管理器" : "系统密钥库"}里。`}
              </p>
              <ErrorNote error={act.error}/>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" disabled={act.busy || !readyToTry(form)} onClick={() => void connect()}><Check/>{act.busy ? "正在验证…" : cfg.roles.extraction ? "验证并添加" : "验证并使用"}</Button>
                {act.error && <Button size="sm" variant="outline" disabled={act.busy || !readyToTry(form)} onClick={() => void keepAnyway()}>先保存，不验证</Button>}
                <Button size="sm" variant="ghost" disabled={act.busy} onClick={() => { setAdding(false); setForm(NO_MODEL); act.setError(null); }}>取消</Button>
              </div>
            </>}
            {!form.preset && adding && cfg.providers.length > 0 && <Button size="sm" variant="ghost" className="mt-2" onClick={() => setAdding(false)}>取消</Button>}
          </div>}

          {cfg.providers.length > 0 && <ul className="lines">
            {cfg.providers.map(p => <ProviderRow key={p.id} p={p} models={discoveredModels[p.id] ?? []} busy={act.busy}
              onTest={() => void testProvider(p)} onDelete={() => void removeProvider(p)} onUpdated={refresh} />)}
          </ul>}
        </Block>
        {cfg.providers.length > 0 && <Block title="用哪个模型">
          {role("chat", "对话", "TA 用它说话。不填时使用下面整理记忆的模型。")}
          {role("extraction", "整理记忆和心情", "读聊天记录，留下值得记的事，也体会当时的心情。可以选便宜一点的。")}
          <details className="more" open={!!(cfg.roles.speech || cfg.roles.hearing) || undefined}>
            <summary>让 TA 出声、听你说话（可选）</summary>
            {role("speech", "云端的声音", "把 TA 的话读出来。选好以后，到伙伴的「说话 → 声音和画图」挑声音。硅基流动填 FunAudioLLM/CosyVoice2-0.5B，智谱填 glm-tts。", true, "FunAudioLLM/CosyVoice2-0.5B")}
            {role("hearing", "听写", "在对话框里用说的。硅基流动填 FunAudioLLM/SenseVoiceSmall，智谱填 glm-asr-2512。", true, "FunAudioLLM/SenseVoiceSmall")}
            <p className="part-hint">声音服务按字数或时长收费，不计入每天的 Token 上限，请在服务商那里设置限额。不接也可以用电脑自带的声音。</p>
          </details>
          <details className="more" open={!!(cfg.roles.vision || cfg.roles.drawing) || undefined}>
            <summary>让 TA 看图、画图（可选）</summary>
            {role("vision", "看图", "看懂你在对话里发的图片，写成一句描述。智谱填 glm-4.6v-flash（免费），本机 Ollama 填会看图的模型。", true, "glm-4.6v-flash", true)}
            {role("drawing", "画图", "选好以后，到伙伴的「说话 → 声音和画图」打开。智谱填 cogview-3-flash（免费），硅基流动填 Kwai-Kolors/Kolors。", true, "cogview-3-flash")}
            <p className="part-hint">看图计入每天的 Token 上限。画图按张收费，每个伙伴一天能画几张由你定。免费模型和价格以服务商当前的说明为准。</p>
          </details>
        </Block>}
        {cfg.providers.length > 0 && <Block title="找记忆的模型（嵌入模型）" hint="和对话模型是两回事，要单独选。有了它，说「上次那只猫」也能找到「领养了团子」。不设置也能用，只是按字面找。">
          {role("embedding", "嵌入", "要填专门的 Embedding 模型。硅基流动填 BAAI/bge-m3，智谱填 embedding-3，百炼填 text-embedding-v4，本机 Ollama 填 bge-m3。DeepSeek 没有这类模型，可以另接一家。索引存在这台电脑的 Anima 里，不用另装向量库。", true, "bge-m3", true)}
          {cfg.vectors && <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <p className="text-[14px] text-muted-foreground">{cfg.vectors.configured
              ? `已经能按意思找：记忆 ${cfg.vectors.embedded_memories} / ${cfg.vectors.total_memories} 条，资料 ${cfg.vectors.embedded_chunks} / ${cfg.vectors.total_chunks} 段`
              : "现在按字面找。选好嵌入模型后，在这里开始建立索引。"}</p>
            {cfg.vectors.configured && <Button size="sm" variant="outline" disabled={act.busy} onClick={() => void reindexVectors()}>
              <RefreshCw className={cn(act.busy && "animate-spin")} />{act.busy ? "正在建立…" : cfg.vectors.embedded_memories + cfg.vectors.embedded_chunks ? "补齐索引" : "试一下并建立索引"}
            </Button>}
          </div>}
          <details className="more" open={!!cfg.roles.rerank || undefined}>
            <summary>再排一次序（可选）</summary>
            {role("rerank", "结果排序", "把找到的内容按相关程度重新排列，也叫 Rerank 模型，例如 bge-reranker-v2-m3。", true)}
          </details>
        </Block>}
      </div>
      <aside>
        <Block className="tinted" title="会发送什么" hint="只有整理、对话、仔细回忆，和打开了的伙伴生活、声音、图片会调用模型，每次发送都记录在「备份与用量」里。">
          <dl className="notes">
            <div><dt>整理记忆</dt><dd>待整理的对话，以及相关的已有记忆</dd></div>
            <div><dt>对话</dt><dd>你输入的话、想起的内容，和你为 TA 写的设定</dd></div>
            <div><dt>声音</dt><dd>用云端声音时发送要读的那句话，听写时发送你的录音。两边都不在 Anima 里保存</dd></div>
            <div><dt>图片</dt><dd>看图时发送你选的那张图，画图时发送一段画面描述。图片只存在这台电脑上</dd></div>
            <div><dt>不配置模型</dt><dd>仍可记录、导入和查找，全部在本机完成</dd></div>
          </dl>
        </Block>
        <Block title="说话像 AI？" hint="每个模型的口癖不一样，可以一个一个地设，所有伙伴共用。">
          <a className="text-link" href="#/settings/plain">去 AI 腔<ChevronRight/></a>
        </Block>
      </aside>
    </div>}

    {section === "rules" && <div className="split">
      <div>
        <KeepRules policy={cfg.policy} busy={act.busy} save={savePolicy}/>
        <Block title="自动整理">
          {rule("auto_extract", "导入后自动整理", "Anima 运行时，新的聊天记录会在后台整理成记忆。")}
          {rule("read_moods", "聊完后体会心情", "用整理记忆的模型读最近几句，心情由 TA 自己说。同一位伙伴最快 45 秒一次。你们聊过几天后，TA 还会从你说过的话和记忆里挑一件事，写一句怎么看你，最多每天试一次。开了表情包时，也由它挑哪张合适。关掉后不写这句，心情和表情包只按字词粗略判断。", true)}
          {rule("quiet_mode", "有依据的内容直接保存", "你说过的事实和合理推断自动保存。冲突、不确定或只由助手提到的内容仍会问你。")}
          <div className="switch-line">
            <span>每天定时整理<small>到点后整理还没读过的对话。</small></span>
            <span className="flex items-center gap-3">
              <Select value={String(cfg.policy.schedule_hour)} disabled={!cfg.policy.nightly_enabled}
                onValueChange={v => void savePolicy({ schedule_hour: parseInt(v, 10) })}>
                <SelectTrigger size="sm" aria-label="整理时间"><SelectValue /></SelectTrigger>
                <SelectContent>{Array.from({ length: 24 }, (_, h) => <SelectItem key={h} value={String(h)}>{String(h).padStart(2, "0")}:00</SelectItem>)}</SelectContent>
              </Select>
              <Switch aria-label="每天定时整理" checked={cfg.policy.nightly_enabled} onCheckedChange={v => void savePolicy({ nightly_enabled: v })} />
            </span>
          </div>
          {rule("paused", "暂停后台整理", "后台不再调用模型。你仍然可以手动整理。")}
        </Block>
        <Block title="自动保存的标准" hint="关闭「有依据的内容直接保存」时，按这里的把握程度决定哪些先问你。选 90% 以上时始终生效。">
          <Select value={cfg.policy.auto_admit_confidence.toFixed(2)} onValueChange={v => void savePolicy({ auto_admit_confidence: parseFloat(v) })}>
            <SelectTrigger aria-label="自动保存的标准" className="min-w-56"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="0.70">70%（较宽松）</SelectItem>
              <SelectItem value="0.80">80%（推荐）</SelectItem>
              <SelectItem value="0.90">90%（严格）</SelectItem>
              <SelectItem value="1.00">全部先问我</SelectItem>
            </SelectContent>
          </Select>
        </Block>
      </div>
      <aside>
        <Block className="tinted" title="控制花费">
          <div className="field"><div>每天最多使用 Token</div><BudgetEditor value={cfg.policy.daily_token_budget} onSave={v => void savePolicy({ daily_token_budget: v })} /></div>
          <p className="part-hint !mt-3">
            今天已用 {cfg.today_usage.total_tokens.toLocaleString()} Token，{cfg.today_usage.calls} 次调用。按 UTC 日期统计，0 表示不限制。正在进行的请求可能略微超出。
          </p>
          {rule("fallback_to_eco_on_budget", "到上限后改用本机查找", "聊天照常进行，只是不再调用模型。", true)}
          {rule("off_peak_only", "只在空闲时段整理", "避开北京时间工作日 9–12 点和 14–18 点。手动整理不受影响。")}
        </Block>
      </aside>
    </div>}

    {section === "data" && <>
      <div className="split">
        <Recovery />
        <aside><Block className="tinted" title="近 30 天用量" hint={cost?.zero_cost_local ? "只使用了本机模型，没有产生费用。" : cost?.note}>
          <dl className="stat-row">
            <div><dt>估算费用</dt><dd>¥{(cost?.estimated_rmb ?? 0).toFixed(2)}</dd></div>
            <div><dt>调用</dt><dd>{cost?.calls ?? 0} 次</dd></div>
            <div><dt>Token</dt><dd>{(cost?.total_tokens ?? 0).toLocaleString()}</dd></div>
          </dl>
        </Block></aside>
      </div>
      <Block title="发送记录" hint="每次把内容发给模型，都会在这里留下一条。">
        {!egress ? <Loading /> : egress.length === 0 ? <p className="empty-line">还没有内容发给过模型。</p> :
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] border-collapse text-[14px]">
              <thead><tr className="border-b text-left text-[13px] text-muted-foreground [&>th]:h-9 [&>th]:pr-4 [&>th]:font-medium">
                <th>时间</th><th>用途</th><th>模型</th><th>内容</th><th>Token</th><th>结果</th>
              </tr></thead>
              <tbody>{egress.map(e => <tr key={e.id} className="border-b last:border-0 [&>td]:py-2.5 [&>td]:pr-4">
                <td className="whitespace-nowrap text-muted-foreground">{fmtTime(e.at)}</td>
                <td>{PURPOSE_LABEL[e.purpose] ?? e.purpose}</td>
                <td>{e.provider} <span className="text-muted-foreground">{e.model}</span></td>
                <td>{e.item_refs?.filter(ref => !/^(turn|asked):/.test(ref)).length ?? 0} 项</td>
                <td className="tabular-nums">{((e.tokens_in ?? 0) + (e.tokens_out ?? 0)).toLocaleString()}</td>
                <td title={e.error ?? (e.duration_ms != null ? e.duration_ms + " 毫秒" : undefined)}>
                  {e.status === "ok" ? "成功" : <span className="text-destructive">失败</span>}</td>
              </tr>)}</tbody>
            </table>
          </div>}
      </Block>
    </>}
  </>;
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
      toast(newKey.trim() ? "已更新密钥" : "已清除密钥");
      setEditingKey(false);
      setNewKey("");
      await onUpdated();
    }
  };

  return (
    <li className="provider">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <strong className="font-semibold">{p.name}</strong>
          <p className="truncate text-[14px] text-muted-foreground">
            {p.credential_error ? "密钥不可用" : p.has_api_key ? "密钥 " + p.key_hint : p.kind === "ollama" ? "本机，无需密钥" : "未填密钥"} · {p.base_url}
          </p>
          {p.credential_error && <p className="mt-1 text-sm text-destructive">{p.credential_error}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <Button size="sm" variant="outline" disabled={busy || act.busy} onClick={onTest}><PlugZap />测试连接</Button>
          <Button size="sm" variant="ghost" onClick={() => setEditingKey(!editingKey)}>更换密钥</Button>
          <button className="quiet-icon" aria-label={"删除 " + p.name} disabled={busy} onClick={onDelete}><Trash2 /></button>
        </div>
      </div>

      {editingKey && (
        <div className="mt-2.5 flex items-center gap-2">
          <Input
            type="password"
            aria-label="新密钥" placeholder="输入新密钥，留空则清除"
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
            className="max-w-[360px]"
          />
          <Button size="sm" className="h-8" disabled={act.busy} onClick={() => void saveKey()}>保存</Button>
          <Button size="sm" variant="ghost" className="h-8" onClick={() => setEditingKey(false)}>取消</Button>
        </div>
      )}

      {models.length > 0 && (
        <Callout tone="blue" className="mt-2.5">
          可用模型 {models.length} 个：<span className="text-foreground">{models.slice(0, 8).join(" · ")}{models.length > 8 ? " …" : ""}</span>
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
  example,
  onSaved,
}: {
  title: string;
  desc: string;
  role: keyof ModelsConfig["roles"];
  current: ModelsConfig["roles"]["extraction"];
  providers: ModelProvider[];
  discovered: Record<string, string[]>;
  hideTemp?: boolean;
  example?: string;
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
      toast("已更换模型");
      await onSaved();
    }
  };

  const suggestions = provId !== "none" ? (discovered[provId] ?? []) : [];

  return (
    <div className="border-b py-4 last:border-0" role="group" aria-label={title}>
      <h3 className="font-medium">{title}</h3>
      <p className="text-[13px] text-muted-foreground">{desc}{current && " 正在使用 " + current.provider_name + " · " + current.model}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2.5">
        <Select value={provId} onValueChange={setProvId}>
          <SelectTrigger size="sm" aria-label={title + "使用的服务"} className="min-w-[180px]"><SelectValue placeholder="选择服务" /></SelectTrigger>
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
              aria-label={title + "的模型名称"} placeholder={example ?? "模型名称，如 deepseek-flash"}
              list={`models-${role}`}
              className={example ? "w-[300px]" : "w-[220px]"}
            />
            {suggestions.length > 0 && (
              <datalist id={`models-${role}`}>
                {suggestions.map((m) => <option key={m} value={m} />)}
              </datalist>
            )}
            {!hideTemp && (
              <label className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <span title="数字越大，回答越出人意料，也越容易跑题。整理记忆建议 0.2">发挥</span>
                <Input
                  type="number"
                  step="0.1"
                  min="0"
                  max="2"
                  value={temp}
                  onChange={(e) => setTemp(e.target.value)}
                  className="w-[72px]" aria-label={title + "的发挥程度，0 到 2"}
                />
              </label>
            )}
          </>
        )}

        <Button size="sm" variant="outline" disabled={act.busy || (provId !== "none" && !model.trim())} onClick={() => void save()}>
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
        aria-label="每天的 Token 上限" className="w-[140px] bg-card"
      />
      <Button size="sm" variant="outline" onClick={() => onSave(Math.max(0, parseInt(val || "0", 10)))}>
        保存
      </Button>
    </span>
  );
}
