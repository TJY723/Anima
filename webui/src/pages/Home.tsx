import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  CloudFog,
  Compass,
  Download,
  Heart,
  History,
  Lock,
  LockOpen,
  MessageSquareText,
  Moon,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import {
  api,
  type Audience,
  type CoreValueItem,
  type Memory,
  type SimulateResult,
  type SoulGoal,
  type SoulProfile,
} from "../api";
import { useApp } from "../store";
import { Empty, ErrorNote, Tag, mono, useAction } from "../bits";
import { MOOD_PRESETS, clarityStateOf, fmtRel, fmtTime, kindLabel, memDate, platformLabel, tone } from "../labels";

type WorkbenchTab = "overview" | "playground" | "modules";
type ClarityFilter = "all" | "pinned" | "vivid" | "fading" | "dormant";

const CLARITY_META = {
  pinned: { label: "铭刻常驻", desc: "永不遗忘", Icon: Pin, cls: "text-[#c78d42] dark:text-[#e6c286]" },
  vivid: { label: "鲜活清晰", desc: "日常优先进入上下文", Icon: Sun, cls: "text-primary" },
  fading: { label: "正在淡化", desc: "久未提及，清晰度自然下降", Icon: CloudFog, cls: "text-muted-foreground" },
  dormant: { label: "已沉睡", desc: "节能模式跳过，深度思考可唤醒", Icon: Moon, cls: "text-faint" },
} as const;

const AUDIENCE_LABEL: Record<Audience, string> = {
  dm: "私聊 DM",
  group: "群聊",
  public: "公开场合",
};

function memoryScopeBadge(m: Memory, globalNsId: string): { label: string; color: "blue" | "purple" | "orange" | "yellow" | "green" } {
  if (m.visibility === "private" && m.namespace_id !== globalNsId) {
    return { label: "情境私密", color: "yellow" };
  }
  if (m.namespace_id === globalNsId || m.namespace_kind === "global") {
    return { label: "公共名片", color: "blue" };
  }
  if (m.namespace_kind === "project") {
    return { label: "项目共享", color: "green" };
  }
  return { label: "灵魂专属", color: "purple" };
}

export default function Home({ initialSoulId }: { initialSoulId?: string }) {
  const { souls, mems, overview, digests, moduleSpecs, reload, go, setPeek, setCreating, charColor, agentColor, dark } = useApp();

  const defaultSelected =
    (initialSoulId && (initialSoulId === "owner_card" || souls.some((s) => s.id === initialSoulId)) ? initialSoulId : null) ??
    souls[0]?.id ??
    "owner_card";

  const [selectedId, setSelectedId] = useState<string>(defaultSelected);
  const [detail, setDetail] = useState<SoulProfile | null>(null);
  const [tab, setTab] = useState<WorkbenchTab>("overview");

  /* Quick New Soul creator (preset-driven) */
  const [creatingSoul, setCreatingSoul] = useState(false);
  const [newSoulName, setNewSoulName] = useState("");
  const [newSoulPreset, setNewSoulPreset] = useState<string>("full_soul");

  /* Overview tab states */
  const [clarity, setClarity] = useState<ClarityFilter>("all");
  const [addingChannel, setAddingChannel] = useState(false);
  const [chForm, setChForm] = useState<{ platform: string; channel_key: string; label: string; audience: Audience }>({
    platform: "qq",
    channel_key: "",
    label: "",
    audience: "group",
  });
  const [editingAffect, setEditingAffect] = useState(false);
  const [showAffectHistory, setShowAffectHistory] = useState(false);
  const [affForm, setAffForm] = useState({ mood: "平静", mood_note: "", warmth: 60, trust: 60, impression: "", locked: false });

  /* Values & Self inline editor */
  const [editingIdentity, setEditingIdentity] = useState(false);
  const [narrativeDraft, setNarrativeDraft] = useState("");
  const [newRule, setNewRule] = useState("");

  /* Will module inline goal creator */
  const [addingGoal, setAddingGoal] = useState(false);
  const [goalForm, setGoalForm] = useState<{ kind: "goal" | "intention" | "preference"; title: string; detail: string }>({
    kind: "goal",
    title: "",
    detail: "",
  });

  /* Built-in Playground state */
  const [pgAudience, setPgAudience] = useState<Audience>("dm");
  const [pgMode, setPgMode] = useState<"auto" | "eco" | "deep">("auto");
  const [pgCommit, setPgCommit] = useState(false);
  const [pgInput, setPgInput] = useState("");
  const [pgHistory, setPgHistory] = useState<{ q: string; res: SimulateResult }[]>([]);
  const [showPgContext, setShowPgContext] = useState(true);

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const act = useAction();

  useEffect(() => {
    if (initialSoulId && (initialSoulId === "owner_card" || souls.some((s) => s.id === initialSoulId))) {
      setSelectedId(initialSoulId);
    } else if (selectedId !== "owner_card" && !souls.some((s) => s.id === selectedId)) {
      setSelectedId(souls[0]?.id ?? "owner_card");
    }
  }, [initialSoulId, souls, selectedId]);

  const activeSummary = souls.find((s) => s.id === selectedId) ?? null;

  const fetchSoulDetail = useCallback(async (sid: string) => {
    try {
      const full = await api.get<SoulProfile>(`/souls/${sid}`);
      setDetail(full);
      setNarrativeDraft(full.self_narrative || "");
      setAffForm({
        mood: full.affect.mood,
        mood_note: full.affect.mood_note,
        warmth: Math.round(full.affect.warmth * 100),
        trust: Math.round(full.affect.trust * 100),
        impression: full.affect.impression,
        locked: full.affect.locked,
      });
    } catch {
      setDetail(null);
    }
  }, []);

  useEffect(() => {
    if (selectedId && selectedId !== "owner_card") {
      setEditingAffect(false);
      setShowAffectHistory(false);
      setEditingIdentity(false);
      setAddingGoal(false);
      setAddingChannel(false);
      setClarity("all");
      setPgHistory([]);
      void fetchSoulDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, fetchSoulDetail]);

  const soul = detail && detail.id === selectedId ? detail : activeSummary;

  const readableNsSet = useMemo(() => {
    if (!soul) return new Set<string>();
    const s = new Set(soul.own_namespace_ids);
    for (const pid of soul.shared_project_namespace_ids ?? []) s.add(pid);
    if (soul.share_global) s.add(overview.global_namespace_id);
    return s;
  }, [soul, overview.global_namespace_id]);

  const soulMemories = useMemo(() => {
    if (selectedId === "owner_card") {
      return mems.filter((m) => m.namespace_id === overview.global_namespace_id);
    }
    if (!soul) return [];
    const ownSet = new Set(soul.own_namespace_ids);
    return mems
      .filter((m) => ownSet.has(m.namespace_id) || (m.namespace_kind === "project" && readableNsSet.has(m.namespace_id)))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.activation ?? 1) - (a.activation ?? 1) || b.importance - a.importance);
  }, [mems, overview.global_namespace_id, selectedId, soul, readableNsSet]);

  const filteredMemories = useMemo(() => {
    if (!soul?.modules?.forgetting || clarity === "all") return soulMemories;
    return soulMemories.filter((m) => clarityStateOf(m) === clarity);
  }, [soulMemories, clarity, soul?.modules?.forgetting]);

  const charSouls = souls.filter((s) => s.soul_type === "character");
  const assistSouls = souls.filter((s) => s.soul_type === "assistant");
  const ownerCardMems = useMemo(() => mems.filter((m) => m.namespace_id === overview.global_namespace_id), [mems, overview.global_namespace_id]);

  const presetLabel = (pid: string) => moduleSpecs.presets.find((p) => p.id === pid)?.label ?? pid;

  /* ------------------------------------------------------------------ Actions */

  const createSoulFromPreset = async () => {
    const clean = newSoulName.trim();
    if (!clean) return;
    const preset = moduleSpecs.presets.find((p) => p.id === newSoulPreset);
    const isChar = (preset?.soul_type ?? "character") === "character";
    const created = await act.run(async () => {
      if (isChar) {
        return api.post<{ id: string }>("/characters", { name: clean, share_global: false, preset: newSoulPreset });
      }
      const a = await api.post<{ id: string }>("/agents", { name: clean, platform: "mcp", category: "agent", share_global: false });
      await api.patch(`/souls/${a.id}/modules`, { preset: newSoulPreset });
      return a;
    });
    if (created) {
      toast(`已创建「${clean}」（${preset?.label ?? newSoulPreset}）`);
      setNewSoulName("");
      setCreatingSoul(false);
      await reload();
      setSelectedId(created.id);
      setTab("overview");
    }
  };

  const switchDefaultMode = async (mode: "eco" | "deep") => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { default_mode: mode }));
    if (updated) {
      setDetail(updated);
      toast(`已切换默认运行模式：${mode === "deep" ? "深度思考模式" : "节能模式"}`);
      await reload();
    }
  };

  const toggleShareGlobal = async (share: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { share_global: share }));
    if (updated) {
      setDetail(updated);
      toast(share ? `已允许「${soul.name}」读取公共名片` : `已收回「${soul.name}」对公共名片的读取权`);
      await reload();
    }
  };

  const switchPreset = async (presetId: string) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/modules`, { preset: presetId }));
    if (updated) {
      setDetail(updated);
      toast(`已切换为「${presetLabel(presetId)}」模块组合`);
      await reload();
    }
  };

  const toggleModule = async (modId: string, enabled: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/modules`, { modules: { [modId]: enabled } }));
    if (updated) {
      setDetail(updated);
      toast(`已${enabled ? "开启" : "关闭"}模块（依赖关系已自动同步）`);
      await reload();
    }
  };

  const saveAffect = async () => {
    if (!soul) return;
    const updated = await act.run(() =>
      api.patch<SoulProfile>(`/souls/${soul.id}/affect`, {
        mood: affForm.mood,
        mood_note: affForm.mood_note,
        warmth: affForm.warmth / 100,
        trust: affForm.trust / 100,
        impression: affForm.impression,
        locked: affForm.locked,
        reason: "用户在灵魂工作台校准心境与印象",
      }),
    );
    if (updated) {
      setDetail(updated);
      setEditingAffect(false);
      toast(`已更新「${soul.name}」的情感与印象`);
      await reload();
    }
  };

  const revertAffect = async (hid: string) => {
    if (!soul) return;
    const updated = await act.run(() => api.post<SoulProfile>(`/souls/${soul.id}/affect/${hid}/revert`, {}));
    if (updated) {
      setDetail(updated);
      toast("已回退至所选历史心境");
      await reload();
    }
  };

  const saveIdentity = async () => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/identity`, { self_narrative: narrativeDraft }));
    if (updated) {
      setDetail(updated);
      setEditingIdentity(false);
      toast("已更新自我认知");
      await reload();
    }
  };

  const addValueRule = async () => {
    if (!soul || !newRule.trim()) return;
    const next: CoreValueItem[] = [
      ...(soul.core_values || []),
      { id: `val_${Date.now()}`, rule: newRule.trim(), priority: 0.85, locked: false },
    ];
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/identity`, { core_values: next }));
    if (updated) {
      setDetail(updated);
      setNewRule("");
      toast("已添加核心原则");
      await reload();
    }
  };

  const removeValueRule = async (idx: number) => {
    if (!soul) return;
    const next = (soul.core_values || []).filter((_, i) => i !== idx);
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/identity`, { core_values: next }));
    if (updated) {
      setDetail(updated);
      await reload();
    }
  };

  const setWillAutonomy = async (autonomy: "passive" | "suggest" | "proactive") => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/identity`, { will_autonomy: autonomy }));
    if (updated) {
      setDetail(updated);
      toast("已更新意志自主度");
      await reload();
    }
  };

  const createGoal = async () => {
    if (!soul || !goalForm.title.trim()) return;
    const g = await act.run(() =>
      api.post<SoulGoal>(`/souls/${soul.id}/goals`, {
        kind: goalForm.kind,
        title: goalForm.title.trim(),
        detail: goalForm.detail.trim(),
      }),
    );
    if (g) {
      setGoalForm({ kind: "goal", title: "", detail: "" });
      setAddingGoal(false);
      toast("已添加至 Will 意志列表");
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const toggleGoalStatus = async (g: SoulGoal) => {
    if (!soul) return;
    const nextStatus = g.status === "active" ? "completed" : "active";
    if (await act.run(() => api.patch(`/souls/${soul.id}/goals/${g.id}`, { status: nextStatus }))) {
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const deleteGoal = async (gid: string) => {
    if (!soul) return;
    if (await act.run(() => api.del(`/souls/${soul.id}/goals/${gid}`))) {
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const bindChannel = async () => {
    if (!soul || !chForm.channel_key.trim()) return;
    const created = await act.run(() =>
      api.post(`/souls/${soul.id}/channels`, {
        platform: chForm.platform,
        channel_key: chForm.channel_key.trim(),
        label: chForm.label.trim() || `${platformLabel(chForm.platform)} · ${chForm.channel_key.trim()}`,
        audience: chForm.audience,
      }),
    );
    if (created) {
      toast(`已绑定「${AUDIENCE_LABEL[chForm.audience]}」通道`);
      setChForm({ platform: "qq", channel_key: "", label: "", audience: "group" });
      setAddingChannel(false);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const unbindChannel = async (cid: string, label: string) => {
    if (!soul) return;
    if (await act.run(() => api.del(`/souls/${soul.id}/channels/${cid}`))) {
      toast(`已解绑「${label}」`);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const runDecay = async () => {
    if (!soul) return;
    const res = await act.run(() => api.post<{ scanned: number; decayed: number; newly_dormant: number }>(`/souls/${soul.id}/decay`, {}));
    if (res) {
      toast(`扫描 ${res.scanned} 条记忆：${res.decayed} 条衰减，${res.newly_dormant} 条进入沉睡`);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const wakeMemory = async (m: Memory) => {
    const res = await act.run(() => api.post<{ activation: number; woken_from_dormant: boolean }>(`/memories/${m.id}/wake`, {}));
    if (res) {
      toast(res.woken_from_dormant ? `已唤醒沉睡记忆，清晰度恢复至 ${Math.round(res.activation * 100)}%` : `已强化记忆（${Math.round(res.activation * 100)}%）`);
      await Promise.all([soul ? fetchSoulDetail(soul.id) : Promise.resolve(), reload()]);
    }
  };

  const sendPlayground = async () => {
    if (!soul || !pgInput.trim()) return;
    const msg = pgInput.trim();
    const res = await act.run(() =>
      api.post<SimulateResult>(`/souls/${soul.id}/simulate`, {
        message: msg,
        audience: pgAudience,
        mode: pgMode,
        use_llm: true,
        commit_turn: pgCommit,
      }),
    );
    if (res) {
      setPgHistory((prev) => [...prev, { q: msg, res }]);
      setPgInput("");
      if (pgCommit) void reload();
    }
  };

  const handleImportAnima = async (file: File | undefined) => {
    if (!file) return;
    const up = await act.run(() => api.upload(file));
    if (!up) return;
    const res = await act.run(() => api.post<{ soul_id: string; name: string; imported_memories: number }>("/souls/import", { upload_id: up.upload_id }));
    if (res) {
      toast(`已导入灵魂「${res.name}」（${res.imported_memories} 条记忆）`);
      await reload();
      setSelectedId(res.soul_id);
      setTab("overview");
    }
  };

  const soulAccent = (s: SoulProfile) => tone(s.soul_type === "character" ? charColor(s.id) : agentColor(s.id), dark);

  const renderSoulRow = (s: SoulProfile) => {
    const active = selectedId === s.id;
    const accent = soulAccent(s);
    const mc = s.memory_counts;
    const totalBar = Math.max(1, mc.total);
    return (
      <button
        key={s.id}
        type="button"
        onClick={() => setSelectedId(s.id)}
        className={cn(
          "w-full rounded-xl border p-3 text-left transition-colors",
          active ? "border-primary/55 bg-primary/[0.08]" : "border-transparent bg-card/70 hover:border-border hover:bg-card",
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className="grid size-7 shrink-0 place-items-center rounded-lg border"
              style={{ borderColor: accent + "88", color: accent }}
            >
              {s.soul_type === "character" ? <UserRound className="size-3.5" /> : <Bot className="size-3.5" />}
            </span>
            <span className="truncate text-[14.5px] font-medium text-foreground">{s.name}</span>
          </div>
          <span className="shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] text-muted-foreground">
            {presetLabel(s.preset).slice(0, 4)}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
          {s.modules?.affect && (
            <span className="inline-flex items-center gap-1">
              <Heart className="size-3 text-[#c78d42] dark:text-[#e6c286]" />
              {s.affect.mood}
            </span>
          )}
          <span className="inline-flex items-center gap-1">
            <Radio className="size-3" />
            {s.channels.length} 渠道
          </span>
          <span className="ml-auto font-mono text-[11px] tabular-nums">{mc.total} 条</span>
        </div>

        <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-muted">
          {mc.pinned > 0 && <span style={{ width: `${(mc.pinned / totalBar) * 100}%`, background: "var(--soul-warm)" }} />}
          {mc.vivid > 0 && <span style={{ width: `${(mc.vivid / totalBar) * 100}%`, background: "var(--primary)" }} />}
          {mc.fading > 0 && <span style={{ width: `${(mc.fading / totalBar) * 100}%`, background: "color-mix(in srgb, var(--foreground) 28%, transparent)" }} />}
          {mc.dormant > 0 && <span style={{ width: `${(mc.dormant / totalBar) * 100}%`, background: "color-mix(in srgb, var(--foreground) 10%, transparent)" }} />}
        </div>
      </button>
    );
  };

  const latestPg = pgHistory[pgHistory.length - 1]?.res ?? null;

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-6 px-4 pb-24 pt-6 md:px-7 lg:grid-cols-[276px_minmax(0,1fr)]">
      {/* LEFT RAIL */}
      <aside className="flex flex-col gap-4">
        <div className="rounded-2xl border bg-card/85 p-3.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[12.5px] font-medium text-muted-foreground">我的灵魂与助手</span>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => importInputRef.current?.click()} className="text-[11.5px] text-muted-foreground hover:text-primary" title="导入 .anima 灵魂包">
                导入
              </button>
              <button type="button" onClick={() => setCreatingSoul((v) => !v)} className="text-[11.5px] font-medium text-primary hover:underline">
                + 新建
              </button>
            </div>
            <input
              ref={importInputRef}
              type="file"
              accept=".anima,.zip"
              className="hidden"
              onChange={(e) => {
                void handleImportAnima(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </div>

          {creatingSoul && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void createSoulFromPreset();
              }}
              className="mt-3 flex flex-col gap-2 rounded-xl border bg-muted/35 p-2.5"
            >
              <Input
                className="h-8 text-[12.5px]"
                placeholder="起个名字（如 我的学习助手 / 依依）"
                value={newSoulName}
                onChange={(e) => setNewSoulName(e.target.value)}
                required
              />
              <Select value={newSoulPreset} onValueChange={setNewSoulPreset}>
                <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {moduleSpecs.presets.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11px] leading-snug text-faint">
                {moduleSpecs.presets.find((p) => p.id === newSoulPreset)?.tagline}
              </p>
              <div className="flex justify-end gap-1.5">
                <Button size="sm" type="button" variant="ghost" className="h-7 text-[11.5px]" onClick={() => setCreatingSoul(false)}>取消</Button>
                <Button size="sm" type="submit" className="h-7 text-[11.5px]" disabled={act.busy || !newSoulName.trim()}>创建</Button>
              </div>
            </form>
          )}

          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11.5px] text-faint">
              <span className="inline-flex items-center gap-1"><UserRound className="size-3" />角色与数字伙伴</span>
              <span className={mono}>{charSouls.length}</span>
            </div>
            {charSouls.length ? (
              <div className="flex flex-col gap-1.5">{charSouls.map(renderSoulRow)}</div>
            ) : (
              <button onClick={() => { setNewSoulPreset("full_soul"); setCreatingSoul(true); }} className="w-full rounded-xl border border-dashed py-3 text-[12px] text-muted-foreground hover:border-primary/50 hover:text-foreground">
                + 创建一个角色灵魂
              </button>
            )}
          </div>

          <div className="mt-4 border-t pt-3.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11.5px] text-faint">
              <span className="inline-flex items-center gap-1"><Bot className="size-3" />个人与专业助手</span>
              <button onClick={() => go("vessels")} className="text-primary hover:underline">容器</button>
            </div>
            {assistSouls.length ? (
              <div className="flex flex-col gap-1.5">{assistSouls.map(renderSoulRow)}</div>
            ) : (
              <button onClick={() => { setNewSoulPreset("memory_only"); setCreatingSoul(true); }} className="w-full rounded-xl border border-dashed py-3 text-[12px] text-muted-foreground hover:border-primary/50 hover:text-foreground">
                + 创建极简助手 / 接入工具
              </button>
            )}
          </div>
        </div>

        {/* Separated Public Base Card */}
        <div className="rounded-2xl border bg-card/75 p-3">
          <button
            type="button"
            onClick={() => setSelectedId("owner_card")}
            className={cn(
              "w-full rounded-xl border p-2.5 text-left transition-colors",
              selectedId === "owner_card" ? "border-primary/55 bg-primary/[0.08]" : "border-transparent hover:bg-[var(--hover)]",
            )}
          >
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-[13.5px] font-medium">
                <ShieldCheck className="size-3.5 text-primary" />公共用户记忆（名片）
              </span>
              <span className={cn(mono, "text-faint")}>{ownerCardMems.length} 条</span>
            </div>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              仅存放可跨角色复用的客观基础事实，默认隔离，只递交给你授权的灵魂。
            </p>
          </button>
        </div>
      </aside>

      {/* MAIN STAGE */}
      <div className="min-w-0">
        <ErrorNote error={act.error} className="mb-4" />

        {selectedId === "owner_card" ? (
          <section className="rounded-2xl border bg-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-primary">
                  <ShieldCheck className="size-3.5" />四层作用域 · 公共用户记忆
                </div>
                <h1 className="soul-serif mt-1 text-[26px] font-normal">公共用户记忆（基础名片）</h1>
                <p className="mt-1 text-[13.5px] text-muted-foreground">
                  记录你希望在授权后共享给不同助手与角色的客观信息（如过敏源、常用语言）。未获授权的灵魂完全无法读取。
                </p>
              </div>
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />添加公共事实
              </Button>
            </div>
            {digests.global?.summary && (
              <div className="mt-4 rounded-xl border bg-muted/35 px-4 py-3 text-[13.5px] text-foreground">
                <span className="mr-2 font-mono text-[11px] text-faint">名片摘要</span>
                {digests.global.summary}
              </div>
            )}
            <div className="mt-5 flex flex-col divide-y">
              {ownerCardMems.length === 0 ? (
                <Empty title="公共名片为空">写下第一条你的基础背景或偏好。</Empty>
              ) : (
                ownerCardMems.map((m) => (
                  <div key={m.id} className="flex items-start justify-between gap-4 py-3">
                    <div className="min-w-0">
                      <button onClick={() => setPeek(m.id)} className="text-left text-[15px] hover:text-primary">{m.content}</button>
                      <div className="mt-1 flex flex-wrap gap-2 text-[11.5px] text-faint">
                        <span>{kindLabel(m.kind)}</span>·<span>来自 {platformLabel(m.source_platform)}</span>·<span>{fmtTime(memDate(m), false)}</span>
                      </div>
                    </div>
                    {m.pinned ? <Pin className="mt-1 size-3.5 shrink-0 text-[#c78d42] dark:text-[#e6c286]" /> : null}
                  </div>
                ))
              )}
            </div>
          </section>
        ) : !soul ? (
          <Empty title="欢迎使用 Anima">在左侧新建你的第一个个人助手或角色灵魂，无需外部软件即可在体验台中试用。</Empty>
        ) : (
          <div className="flex flex-col gap-5">
            {/* TOP HEADER CARD */}
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-3.5">
                  <span
                    className="grid size-12 shrink-0 place-items-center rounded-2xl border-[1.5px]"
                    style={{ borderColor: soulAccent(soul) + "aa", color: soulAccent(soul) }}
                  >
                    {soul.soul_type === "character" ? <UserRound className="size-5" /> : <Bot className="size-5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="soul-serif text-[26px] font-normal leading-tight">{soul.name}</h1>
                      <Tag color={soul.soul_type === "character" ? "pink" : "green"}>{presetLabel(soul.preset)}</Tag>
                      {soul.soul_type === "character" && soul.modules?.persona_facets && (
                        <button onClick={() => go(`characters/${soul.id}`)} className="inline-flex items-center gap-0.5 text-[12px] text-muted-foreground hover:text-primary">
                          人格与角色卡<ArrowUpRight className="size-3" />
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-[13.5px] text-muted-foreground">
                      {soul.description || "独立隔离空间：此灵魂下的记忆、情感与目标仅属于它自己。"}
                    </p>
                  </div>
                </div>

                {/* Clean View Tabs + Quick Mode Switch */}
                <div className="flex flex-col items-end gap-2">
                  <div className="inline-flex rounded-xl border bg-muted/40 p-1 text-[12.5px]">
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("eco")}
                      className={cn("flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition-colors", soul.default_mode === "eco" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
                      title="节能模式：短上下文（≤750t），纯本地毫秒检索"
                    >
                      <Zap className="size-3.5" />节能
                    </button>
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("deep")}
                      className={cn("flex items-center gap-1.5 rounded-lg px-2.5 py-1 transition-colors", soul.default_mode === "deep" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                      title="深度思考：长上下文（≤3200t），向量+重排+沉睡唤醒"
                    >
                      <Brain className="size-3.5" />深度
                    </button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted-foreground">
                    {soul.share_global ? <ShieldCheck className="size-3.5 text-primary" /> : <ShieldOff className="size-3.5 text-faint" />}
                    <span>读取公共名片</span>
                    <Switch checked={soul.share_global} onCheckedChange={(v) => void toggleShareGlobal(v)} />
                  </label>
                </div>
              </div>

              {/* Sub-Navigation Tabs inside Soul Workbench */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t pt-3">
                <div className="flex gap-1.5" role="tablist">
                  {[
                    { id: "overview" as const, label: "记忆与状态", Icon: Sparkles },
                    { id: "playground" as const, label: "交互体验台", Icon: MessageSquareText },
                    { id: "modules" as const, label: "模块与迁移", Icon: SlidersHorizontal },
                  ].map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={tab === t.id}
                      onClick={() => setTab(t.id)}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-[12.5px] transition-colors",
                        tab === t.id ? "border-primary/55 bg-primary/12 font-medium text-foreground" : "border-transparent text-muted-foreground hover:bg-[var(--hover)] hover:text-foreground",
                      )}
                    >
                      <t.Icon className="size-3.5" />
                      {t.label}
                    </button>
                  ))}
                </div>
                <span className="font-mono text-[11px] text-faint">
                  受众隐私闸门已常驻开启 · {Object.values(soul.modules || {}).filter(Boolean).length} 个模块启用中
                </span>
              </div>
            </section>

            {/* ================= TAB 1: OVERVIEW ================= */}
            {tab === "overview" && (
              <>
                {/* Channels Strip */}
                <section className="rounded-2xl border bg-card px-5 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                      <Radio className="size-3.5 text-primary" />
                      <span className="font-medium text-foreground">跨群 / 跨平台渠道（{soul.channels.length}）</span>
                      <span className="hidden text-faint sm:inline">· 群聊渠道会自动开启隐私闸门屏蔽私密记忆</span>
                    </div>
                    <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setAddingChannel((v) => !v)}>
                      <Plus className="size-3" />绑定通道
                    </Button>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {soul.channels.length === 0 ? (
                      <span className="text-[12px] text-faint">尚未绑定外部渠道，可直接打开「交互体验台」测试对话。</span>
                    ) : (
                      soul.channels.map((c) => {
                        const pLabel = platformLabel(c.platform);
                        const showPlat = !c.label.toLowerCase().startsWith(pLabel.toLowerCase());
                        return (
                          <span key={c.id} className="inline-flex items-center gap-1.5 rounded-full border bg-muted/40 py-1 pl-2.5 pr-2 text-[12px]">
                            <span className="rounded-full border px-1.5 py-0 text-[10px] text-primary">{AUDIENCE_LABEL[c.audience ?? "dm"]}</span>
                            {showPlat && <span className="font-mono text-[10.5px] text-muted-foreground">{pLabel}</span>}
                            <span className="text-foreground">{c.label}</span>
                            <button
                              type="button"
                              aria-label={`解绑 ${c.label}`}
                              onClick={() => void unbindChannel(c.id, c.label)}
                              className="rounded-full p-0.5 text-faint hover:bg-[var(--hover)] hover:text-destructive"
                            >
                              <X className="size-3" />
                            </button>
                          </span>
                        );
                      })
                    )}
                  </div>

                  {addingChannel && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void bindChannel();
                      }}
                      className="mt-3 grid gap-2.5 rounded-xl border bg-muted/30 p-3 sm:grid-cols-[120px_110px_1fr_1fr_auto]"
                    >
                      <Select value={chForm.platform} onValueChange={(v) => setChForm({ ...chForm, platform: v })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="qq">QQ</SelectItem>
                          <SelectItem value="wechat">微信</SelectItem>
                          <SelectItem value="sillytavern">SillyTavern</SelectItem>
                          <SelectItem value="astrbot">AstrBot</SelectItem>
                          <SelectItem value="claude-code">Claude Code</SelectItem>
                          <SelectItem value="mcp">MCP</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value={chForm.audience} onValueChange={(v) => setChForm({ ...chForm, audience: v as Audience })}>
                        <SelectTrigger className="h-8 text-[12px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="dm">私聊 DM</SelectItem>
                          <SelectItem value="group">公开群聊</SelectItem>
                          <SelectItem value="public">公开场合</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        className="h-8 font-mono text-[12px]"
                        placeholder="渠道键（如 group:102488）"
                        value={chForm.channel_key}
                        onChange={(e) => setChForm({ ...chForm, channel_key: e.target.value })}
                        required
                      />
                      <Input
                        className="h-8 text-[12px]"
                        placeholder="显示名称"
                        value={chForm.label}
                        onChange={(e) => setChForm({ ...chForm, label: e.target.value })}
                      />
                      <Button size="sm" type="submit" className="h-8" disabled={act.busy || !chForm.channel_key.trim()}>
                        <Check className="size-3.5" />绑定
                      </Button>
                    </form>
                  )}
                </section>

                {/* AFFECT CARD (Progressive: ONLY if affect module enabled) */}
                {soul.modules?.affect && (
                  <section className="rounded-2xl border bg-card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Heart className="size-4 text-[#c78d42] dark:text-[#e6c286]" />
                        <h2 className="text-[16px] font-medium">情感状态与「TA 眼中的你」</h2>
                        <span className="rounded-full border border-[#c78d42]/45 bg-[#c78d42]/12 px-2.5 py-0.5 text-[12px] font-medium text-[#9c621b] dark:text-[#e6c286]">
                          {soul.affect.mood}
                        </span>
                        {soul.affect.locked && (
                          <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">
                            <Lock className="size-3" />已锁定
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setShowAffectHistory((v) => !v)}>
                          <History className="size-3" />演化记录（{soul.affect_history?.length ?? 0}）
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={() => setEditingAffect((v) => !v)}>
                          <SlidersHorizontal className="size-3" />校准
                        </Button>
                      </div>
                    </div>

                    <div className="mt-3.5 grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                      <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3.5">
                        <div>
                          <div className="flex justify-between text-[12px]">
                            <span className="text-muted-foreground">情感温度</span>
                            <span className="font-mono tabular-nums">{Math.round(soul.affect.warmth * 100)}%</span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full" style={{ width: `${Math.round(soul.affect.warmth * 100)}%`, background: "var(--soul-warm)" }} />
                          </div>
                        </div>
                        <div>
                          <div className="flex justify-between text-[12px]">
                            <span className="text-muted-foreground">关系信任度</span>
                            <span className="font-mono tabular-nums">{Math.round(soul.affect.trust * 100)}%</span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-primary" style={{ width: `${Math.round(soul.affect.trust * 100)}%` }} />
                          </div>
                        </div>
                        {soul.affect.mood_note && <p className="border-t pt-2.5 text-[12.5px] leading-relaxed text-muted-foreground">{soul.affect.mood_note}</p>}
                      </div>

                      <div className="flex flex-col justify-between rounded-xl border bg-muted/20 p-3.5">
                        <div>
                          <div className="text-[12px] text-faint">TA 眼中的你</div>
                          <p className="mt-1.5 text-[14px] leading-relaxed text-foreground">
                            {soul.affect.impression || "还没有积累足够对话；交互后会自动凝练出此灵魂对你的独立印象。"}
                          </p>
                        </div>
                        <div className="mt-3 flex items-center justify-between border-t pt-2 font-mono text-[11px] text-faint">
                          <span>独立演化 · 绝不串台</span>
                          <span>更新于 {fmtRel(soul.affect.updated_at)}</span>
                        </div>
                      </div>
                    </div>

                    {editingAffect && (
                      <div className="mt-4 rounded-xl border bg-muted/30 p-4">
                        <div className="grid gap-3 md:grid-cols-3">
                          <label className="text-[12.5px]">
                            <span className="text-muted-foreground">心境</span>
                            <Select value={affForm.mood} onValueChange={(v) => setAffForm({ ...affForm, mood: v })}>
                              <SelectTrigger className="mt-1 h-8"><SelectValue /></SelectTrigger>
                              <SelectContent>{MOOD_PRESETS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                            </Select>
                          </label>
                          <label className="text-[12.5px]">
                            <span className="flex justify-between text-muted-foreground"><span>温度</span><span className="font-mono">{affForm.warmth}%</span></span>
                            <input type="range" min={0} max={100} value={affForm.warmth} onChange={(e) => setAffForm({ ...affForm, warmth: +e.target.value })} className="mt-2 w-full accent-[var(--soul-warm)]" />
                          </label>
                          <label className="text-[12.5px]">
                            <span className="flex justify-between text-muted-foreground"><span>信任度</span><span className="font-mono">{affForm.trust}%</span></span>
                            <input type="range" min={0} max={100} value={affForm.trust} onChange={(e) => setAffForm({ ...affForm, trust: +e.target.value })} className="mt-2 w-full accent-[var(--primary)]" />
                          </label>
                        </div>
                        <div className="mt-3 grid gap-3 md:grid-cols-2">
                          <Input className="h-8" value={affForm.mood_note} onChange={(e) => setAffForm({ ...affForm, mood_note: e.target.value })} placeholder="心境说明" />
                          <Input className="h-8" value={affForm.impression} onChange={(e) => setAffForm({ ...affForm, impression: e.target.value })} placeholder="TA 眼中的你" />
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                            {affForm.locked ? <Lock className="size-3.5 text-primary" /> : <LockOpen className="size-3.5" />}
                            <Switch checked={affForm.locked} onCheckedChange={(v) => setAffForm({ ...affForm, locked: v })} />
                            锁定心境
                          </label>
                          <div className="flex gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEditingAffect(false)}>取消</Button>
                            <Button size="sm" disabled={act.busy} onClick={() => void saveAffect()}><Check className="size-3.5" />保存</Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {showAffectHistory && (
                      <div className="mt-4 border-t pt-3">
                        <div className="text-[12px] text-faint">情感演化历史</div>
                        {!soul.affect_history?.length ? (
                          <p className="mt-2 text-[12.5px] text-muted-foreground">尚无历史变化记录。</p>
                        ) : (
                          <ul className="mt-2 flex flex-col divide-y">
                            {soul.affect_history.map((h) => (
                              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                                <div className="min-w-0">
                                  <span className="font-medium text-foreground">{h.mood}</span>
                                  <span className="mx-1.5 font-mono text-[11px] text-faint">{Math.round(h.warmth * 100)}%/{Math.round(h.trust * 100)}%</span>
                                  <span className="text-muted-foreground">{h.reason}</span>
                                </div>
                                <Button size="sm" variant="ghost" className="h-6 text-[11.5px]" onClick={() => void revertAffect(h.id)}>
                                  <RotateCcw className="size-3" />回退
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* VALUES & SELF NARRATIVE + WILL MODULE GRID (Progressive: ONLY if enabled!) */}
                {(soul.modules?.values_self || soul.modules?.will) && (
                  <div className={cn("grid gap-5", soul.modules?.values_self && soul.modules?.will ? "lg:grid-cols-2" : "")}>
                    {soul.modules?.values_self && (
                      <section className="rounded-2xl border bg-card p-5">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="flex items-center gap-2 text-[15.5px] font-medium">
                            <ShieldCheck className="size-4 text-primary" />价值观底线与自我认知
                          </h2>
                          <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setEditingIdentity((v) => !v)}>
                            {editingIdentity ? "完成" : "编辑自我"}
                          </Button>
                        </div>

                        {editingIdentity ? (
                          <div className="mt-3 flex flex-col gap-2">
                            <textarea
                              rows={2}
                              value={narrativeDraft}
                              onChange={(e) => setNarrativeDraft(e.target.value)}
                              placeholder="我是谁、我用什么方式陪伴/协助用户……"
                              className="w-full rounded-xl border bg-muted/30 px-3 py-2 text-[13px] outline-none focus:border-primary"
                            />
                            <div className="flex justify-end">
                              <Button size="sm" className="h-7 text-[12px]" onClick={() => void saveIdentity()}>保存叙事</Button>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2.5 text-[13px] leading-relaxed text-muted-foreground">
                            {soul.self_narrative || "尚未填写自我认知叙事。"}
                          </p>
                        )}

                        <div className="mt-3.5 border-t pt-3">
                          <div className="text-[12px] text-faint">坚守原则（对话决策时会优先对齐）</div>
                          <ul className="mt-2 flex flex-col gap-1.5">
                            {(soul.core_values || []).map((v, idx) => (
                              <li key={v.id} className="flex items-center justify-between gap-2 rounded-lg border bg-muted/25 px-3 py-1.5 text-[12.5px]">
                                <span>{v.rule}</span>
                                <button type="button" onClick={() => void removeValueRule(idx)} className="text-faint hover:text-destructive" title="移除">
                                  <X className="size-3.5" />
                                </button>
                              </li>
                            ))}
                          </ul>
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void addValueRule();
                            }}
                            className="mt-2.5 flex gap-2"
                          >
                            <Input
                              className="h-8 text-[12.5px]"
                              placeholder="添加一条原则（如：修改核心逻辑前必须先写测试）"
                              value={newRule}
                              onChange={(e) => setNewRule(e.target.value)}
                            />
                            <Button size="sm" type="submit" variant="outline" className="h-8 shrink-0" disabled={!newRule.trim()}>
                              <Plus className="size-3.5" />添加
                            </Button>
                          </form>
                        </div>
                      </section>
                    )}

                    {soul.modules?.will && (
                      <section className="rounded-2xl border bg-card p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="flex items-center gap-2 text-[15.5px] font-medium">
                            <Compass className="size-4 text-[#c78d42] dark:text-[#e6c286]" />意志与长期目标（Will）
                          </h2>
                          <div className="flex items-center gap-2">
                            <Select value={soul.will?.autonomy ?? "suggest"} onValueChange={(v) => void setWillAutonomy(v as "passive" | "suggest" | "proactive")}>
                              <SelectTrigger className="h-7 w-[124px] text-[11.5px]"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="passive">被动（仅回应）</SelectItem>
                                <SelectItem value="suggest">适时建议（默认）</SelectItem>
                                <SelectItem value="proactive">主动推进</SelectItem>
                              </SelectContent>
                            </Select>
                            <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setAddingGoal((v) => !v)}>
                              <Plus className="size-3" />新目标
                            </Button>
                          </div>
                        </div>
                        <p className="mt-1 text-[12px] text-muted-foreground">
                          长期目标、主动意图与稳定偏好会随自主度参与对话行动选择。
                        </p>

                        {addingGoal && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void createGoal();
                            }}
                            className="mt-3 flex flex-col gap-2 rounded-xl border bg-muted/30 p-3"
                          >
                            <div className="flex gap-2">
                              <Select value={goalForm.kind} onValueChange={(v) => setGoalForm({ ...goalForm, kind: v as "goal" | "intention" | "preference" })}>
                                <SelectTrigger className="h-8 w-[108px] text-[12px]"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="goal">长期目标</SelectItem>
                                  <SelectItem value="intention">主动意图</SelectItem>
                                  <SelectItem value="preference">稳定偏好</SelectItem>
                                </SelectContent>
                              </Select>
                              <Input
                                className="h-8 flex-1 text-[12.5px]"
                                placeholder="例如：陪用户完成本周论文初稿 / 留意休息提醒"
                                value={goalForm.title}
                                onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })}
                                required
                              />
                            </div>
                            <div className="flex gap-2">
                              <Input
                                className="h-8 flex-1 text-[12px]"
                                placeholder="补充说明（可选）"
                                value={goalForm.detail}
                                onChange={(e) => setGoalForm({ ...goalForm, detail: e.target.value })}
                              />
                              <Button size="sm" type="submit" className="h-8" disabled={!goalForm.title.trim()}>保存</Button>
                            </div>
                          </form>
                        )}

                        <ul className="mt-3 flex flex-col divide-y">
                          {(soul.will?.goals || []).length === 0 ? (
                            <p className="py-4 text-center text-[12.5px] text-faint">暂无意志或目标项；点击右上角添加。</p>
                          ) : (
                            (soul.will?.goals || []).map((g) => (
                              <li key={g.id} className="flex items-center justify-between gap-2 py-2.5">
                                <div className="flex min-w-0 items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => void toggleGoalStatus(g)}
                                    className={cn("shrink-0", g.status === "completed" ? "text-primary" : "text-muted-foreground hover:text-primary")}
                                    title={g.status === "completed" ? "标记为活跃" : "标记已完成"}
                                  >
                                    <CheckCircle2 className="size-4" />
                                  </button>
                                  <div className="min-w-0">
                                    <div className={cn("truncate text-[13.5px]", g.status === "completed" && "line-through text-faint")}>
                                      <span className="mr-1.5 font-mono text-[10.5px] text-primary">
                                        {g.kind === "goal" ? "目标" : g.kind === "intention" ? "意图" : "偏好"}
                                      </span>
                                      {g.title}
                                    </div>
                                    {g.detail && <div className="truncate text-[11.5px] text-faint">{g.detail}</div>}
                                  </div>
                                </div>
                                <button type="button" onClick={() => void deleteGoal(g.id)} className="text-faint hover:text-destructive" title="删除">
                                  <Trash2 className="size-3.5" />
                                </button>
                              </li>
                            ))
                          )}
                        </ul>
                      </section>
                    )}
                  </div>
                )}

                {/* MEMORIES LIST (4-tier Scope Badges + Optional Forgetting Tiers) */}
                <section className="rounded-2xl border bg-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-[16px] font-medium">「{soul.name}」的记忆列表</h2>
                      <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                        {soul.modules?.forgetting
                          ? "按自然遗忘清晰度自动分层；情境私密记忆会在群聊场景下被隐私闸门自动拦截。"
                          : "已关闭自然遗忘，所有记忆持久保持清晰可读。"}
                      </p>
                    </div>
                    <div className="flex gap-2">
                      {soul.modules?.forgetting && (
                        <Button size="sm" variant="outline" className="h-8 text-[12px]" disabled={act.busy} onClick={() => void runDecay()}>
                          <RefreshCw className="size-3" />更新遗忘度
                        </Button>
                      )}
                      <Button size="sm" className="h-8 text-[12px]" onClick={() => setCreating(true)}>
                        <Plus className="size-3" />写入记忆
                      </Button>
                    </div>
                  </div>

                  {soul.modules?.forgetting && (
                    <div className="mt-3.5 flex flex-wrap gap-1.5 border-b pb-3">
                      <button
                        type="button"
                        onClick={() => setClarity("all")}
                        className={cn("rounded-full border px-3 py-1 text-[12px]", clarity === "all" ? "border-primary/55 bg-primary/12 text-foreground" : "text-muted-foreground hover:text-foreground")}
                      >
                        全部 {soul.memory_counts.total}
                      </button>
                      {(["pinned", "vivid", "fading", "dormant"] as const).map((k) => {
                        const meta = CLARITY_META[k];
                        const Icon = meta.Icon;
                        return (
                          <button
                            key={k}
                            type="button"
                            onClick={() => setClarity(k)}
                            className={cn(
                              "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] transition-colors",
                              clarity === k ? "border-primary/55 bg-primary/12 text-foreground" : "text-muted-foreground hover:text-foreground",
                            )}
                          >
                            <Icon className={cn("size-3", meta.cls)} />
                            {meta.label} {soul.memory_counts[k]}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {filteredMemories.length === 0 ? (
                    <Empty title="当前暂无记忆" className="mt-4">写下一条记忆，或在上方切换到「交互体验台」直接对话尝试。</Empty>
                  ) : (
                    <ul className="mt-2 flex flex-col divide-y">
                      {filteredMemories.map((m) => {
                        const st = clarityStateOf(m);
                        const meta = CLARITY_META[st];
                        const Icon = meta.Icon;
                        const scope = memoryScopeBadge(m, overview.global_namespace_id);
                        const pct = Math.round((m.pinned ? 1 : m.activation ?? 1) * 100);
                        return (
                          <li key={m.id} className={cn("flex flex-wrap items-start justify-between gap-3 py-3.5", soul.modules?.forgetting && st === "dormant" && "opacity-75")}>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                                <Tag color={scope.color}>{scope.label}</Tag>
                                {soul.modules?.forgetting && (
                                  <span className={cn("inline-flex items-center gap-1 font-medium", meta.cls)}>
                                    <Icon className="size-3" />{meta.label} {pct}%
                                  </span>
                                )}
                                {m.emotion_tag && soul.modules?.affect && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-[#c78d42]/40 px-2 py-0 text-[10.5px] text-[#9c621b] dark:text-[#e6c286]">
                                    <Heart className="size-2.5" />{m.emotion_tag}
                                  </span>
                                )}
                                <span className="text-faint">{m.source_channel || platformLabel(m.source_platform)}</span>
                                {m.locked ? <Lock className="size-3 text-faint" /> : null}
                              </div>
                              <button onClick={() => setPeek(m.id)} className="mt-1.5 text-left text-[15px] leading-relaxed text-foreground hover:text-primary">
                                {m.content}
                              </button>
                              <div className="mt-1 flex flex-wrap gap-2 text-[11.5px] text-faint">
                                <span>{kindLabel(m.kind)}</span>·<span>{fmtTime(memDate(m), false)}</span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {soul.modules?.forgetting && (st === "fading" || st === "dormant") && (
                                <Button size="sm" variant="outline" className="h-7 text-[12px]" disabled={act.busy} onClick={() => void wakeMemory(m)}>
                                  <RotateCcw className="size-3" />{st === "dormant" ? "唤醒" : "强化"}
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setPeek(m.id)}>详情</Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </>
            )}

            {/* ================= TAB 2: BUILT-IN SOUL PLAYGROUND ================= */}
            {tab === "playground" && (
              <div className="grid gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
                <section className="flex flex-col rounded-2xl border bg-card p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
                    <div>
                      <h2 className="text-[16px] font-medium">轻量交互体验台</h2>
                      <p className="text-[12px] text-muted-foreground">无需接入 QQ 或酒馆，直接在 Anima 内测试人格、受众隐私闸门与双模召回。</p>
                    </div>
                    <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setShowPgContext((v) => !v)}>
                      {showPgContext ? "收起上下文透视" : "展开上下文透视"}
                    </Button>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[12px]">
                    <Select value={pgAudience} onValueChange={(v) => setPgAudience(v as Audience)}>
                      <SelectTrigger className="h-8 w-[124px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="dm">场景：私聊 DM</SelectItem>
                        <SelectItem value="group">场景：公开群聊</SelectItem>
                        <SelectItem value="public">场景：公开场合</SelectItem>
                      </SelectContent>
                    </Select>
                    <Select value={pgMode} onValueChange={(v) => setPgMode(v as "auto" | "eco" | "deep")}>
                      <SelectTrigger className="h-8 w-[144px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="auto">模式：智能自动</SelectItem>
                        <SelectItem value="eco">模式：节能（≤750t）</SelectItem>
                        <SelectItem value="deep">模式：深度（≤3200t）</SelectItem>
                      </SelectContent>
                    </Select>
                    <label className="ml-auto flex cursor-pointer items-center gap-1.5 text-muted-foreground">
                      <Switch checked={pgCommit} onCheckedChange={setPgCommit} />
                      <span>记录对话</span>
                    </label>
                  </div>

                  <div className="mt-4 flex min-h-[260px] flex-1 flex-col gap-3 rounded-xl border bg-muted/25 p-4">
                    {pgHistory.length === 0 ? (
                      <div className="m-auto max-w-[340px] text-center text-[13px] text-muted-foreground">
                        试着输入一句提问：切换到「公开群聊」观察私密记忆如何被物理拦截，或问“上次那个桂花拿铁怎么样”观察自动升档唤醒沉睡记忆。
                      </div>
                    ) : (
                      pgHistory.map((item, idx) => (
                        <div key={idx} className="flex flex-col gap-2">
                          <div className="self-end rounded-2xl rounded-br-sm bg-foreground px-3.5 py-2 text-[13.5px] text-background">
                            {item.q}
                          </div>
                          <div className="self-start whitespace-pre-wrap rounded-2xl rounded-bl-sm border bg-card px-3.5 py-2.5 text-[13.5px] leading-relaxed text-foreground">
                            {item.res.reply}
                          </div>
                        </div>
                      ))
                    )}
                  </div>

                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      void sendPlayground();
                    }}
                    className="mt-3 flex gap-2"
                  >
                    <Input
                      value={pgInput}
                      onChange={(e) => setPgInput(e.target.value)}
                      placeholder={`以当前场景和 ${soul.name} 试聊一句……`}
                      className="h-9"
                    />
                    <Button size="sm" type="submit" className="h-9 shrink-0" disabled={act.busy || !pgInput.trim()}>
                      <Send className="size-3.5" />发送体验
                    </Button>
                  </form>
                </section>

                {/* Context & Decision Inspector */}
                {showPgContext && (
                  <section className="rounded-2xl border bg-card p-5">
                    <h2 className="text-[15.5px] font-medium">决策与上下文透视</h2>
                    {!latestPg ? (
                      <p className="mt-3 text-[13px] text-muted-foreground">发送一条消息后，这里会实时拆解触发的运行模式、受众闸门拦截情况与喂给模型的完整上下文。</p>
                    ) : (
                      <div className="mt-3 flex flex-col gap-3">
                        <div className="grid grid-cols-2 gap-2 text-[12px]">
                          <div className="rounded-xl border bg-muted/30 p-2.5">
                            <div className="text-faint">实际运行模式</div>
                            <div className="mt-0.5 font-medium text-foreground">
                              {latestPg.runtime_mode === "deep" ? "深度思考模式" : "节能模式"}
                              {latestPg.decision.auto_escalated && <span className="ml-1 text-[11px] text-primary">（自动升档）</span>}
                            </div>
                          </div>
                          <div className="rounded-xl border bg-muted/30 p-2.5">
                            <div className="text-faint">受众隐私闸门</div>
                            <div className="mt-0.5 font-medium text-foreground">
                              {latestPg.decision.blocked_private_count > 0
                                ? `已拦截 ${latestPg.decision.blocked_private_count} 条私密`
                                : "无私密受限拦截"}
                            </div>
                          </div>
                        </div>
                        {latestPg.decision.escalation_reason && (
                          <div className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-[12px] text-primary">
                            {latestPg.decision.escalation_reason}
                          </div>
                        )}
                        <div className="flex justify-between font-mono text-[11px] text-muted-foreground">
                          <span>上下文占用：{latestPg.compiled_context.estimated_tokens} / {latestPg.compiled_context.budget_tokens} tokens</span>
                          <span>{latestPg.meta.latency_ms} ms</span>
                        </div>
                        <pre className="max-h-[300px] overflow-auto whitespace-pre-wrap rounded-xl border bg-muted/35 p-3 font-sans text-[12.5px] leading-relaxed">
                          {latestPg.compiled_context.text || "（当前场景无可注入上下文）"}
                        </pre>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* ================= TAB 3: MODULES & MIGRATION ================= */}
            {tab === "modules" && (
              <div className="flex flex-col gap-5">
                {/* Immutable Infrastructure Banner */}
                <section className="rounded-2xl border border-primary/30 bg-primary/[0.05] p-5">
                  <div className="flex items-center gap-2 text-[14.5px] font-medium text-foreground">
                    <ShieldCheck className="size-4 text-primary" />底层安全与数据主权基础设施（永久开启，不依赖任何人格模块）
                  </div>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {moduleSpecs.infrastructure.map((inf) => (
                      <div key={inf.id} className="rounded-xl border bg-card/85 px-3.5 py-2.5">
                        <div className="text-[13px] font-medium text-foreground">{inf.label}</div>
                        <div className="mt-0.5 text-[12px] text-muted-foreground">{inf.description}</div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* 5 Presets + Per-Module Switches */}
                <section className="rounded-2xl border bg-card p-5">
                  <h2 className="text-[16px] font-medium">功能预设与按需启停模块</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    不同用户可一键选用不同预设，也可独立启停任意模块；依赖关系会自动维护，关闭模块不消耗任何提示词与模型费用。
                  </p>

                  <div className="mt-3.5 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                    {moduleSpecs.presets.map((p) => {
                      const active = soul.preset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void switchPreset(p.id)}
                          className={cn(
                            "rounded-xl border p-3 text-left transition-colors",
                            active ? "border-primary bg-primary/10" : "hover:border-foreground/30",
                          )}
                        >
                          <div className="flex items-center justify-between text-[13.5px] font-medium">
                            <span>{p.label}</span>
                            {active && <Check className="size-3.5 text-primary" />}
                          </div>
                          <div className="mt-1 text-[11.5px] leading-snug text-muted-foreground">{p.tagline}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-5 divide-y rounded-xl border px-4">
                    {moduleSpecs.modules.map((m) => {
                      const on = Boolean(soul.modules?.[m.id]);
                      return (
                        <div key={m.id} className="flex items-center justify-between gap-4 py-3">
                          <div>
                            <div className="flex items-center gap-2 text-[14px]">
                              <span className="font-medium">{m.label}</span>
                              {m.depends_on.length > 0 && (
                                <span className="font-mono text-[10.5px] text-faint">依赖: {m.depends_on.join(", ")}</span>
                              )}
                            </div>
                            <div className="text-[12px] text-muted-foreground">{m.description}</div>
                          </div>
                          <Switch
                            checked={on}
                            disabled={!m.toggleable || act.busy}
                            onCheckedChange={(v) => void toggleModule(m.id, v)}
                          />
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* .anima Portable Bundle Export & Import */}
                <section className="rounded-2xl border bg-card p-5">
                  <h2 className="text-[16px] font-medium">.anima 开放灵魂档案包（可迁移 / 可分享）</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    打包为带 SHA-256 校验与人类可读 <code className="font-mono">SOUL.md</code> 的开放 ZIP 档案，换电脑、换服务器或分享给朋友时直接携带或导入。
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2.5">
                    <a
                      href={`/api/souls/${soul.id}/export?mode=private_full`}
                      download
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-[13px] text-background"
                    >
                      <Download className="size-3.5" />导出完整私密版（.anima）
                    </a>
                    <a
                      href={`/api/souls/${soul.id}/export?mode=share_sanitized`}
                      download
                      className="inline-flex h-9 items-center gap-1.5 rounded-lg border px-4 text-[13px] hover:bg-[var(--hover)]"
                    >
                      <Download className="size-3.5" />导出脱敏分享版（自动剔除私密记忆）
                    </a>
                    <Button variant="outline" className="h-9" onClick={() => importInputRef.current?.click()}>
                      <Upload className="size-3.5" />导入其他 .anima 灵魂包
                    </Button>
                  </div>
                </section>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
