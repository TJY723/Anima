import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CloudFog,
  CornerDownLeft,
  Heart,
  History,
  Lock,
  LockOpen,
  Moon,
  Pin,
  Plus,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sun,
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
import { api, type Memory, type RecallResponse, type SoulProfile } from "../api";
import { useApp } from "../store";
import { Empty, ErrorNote, Tag, mono, useAction } from "../bits";
import { MOOD_PRESETS, clarityStateOf, fmtRel, fmtTime, kindLabel, memDate, platformLabel, tone } from "../labels";

/* 独立灵魂工作台（Independent Soul Workbench）:
   Every UI block and icon maps 1:1 to a real backend mechanism — zero decorative star-map blobs.
   - Left rail: physically isolated Souls (Character Souls / Assistant Souls + separate optional Owner Card)
   - Main stage (strictly ONE Soul at a time):
       1. Identity, isolation toggle & Eco / Deep runtime mode switch
       2. Cross-platform / cross-group bound channels (e.g. QQ Group A + QQ Group B + SillyTavern -> same Soul)
       3. Traceable Soul Affect & "TA 眼中的你" impression (calibrate, lock, history rollback)
       4. Memory clarity tiers matching real Ebbinghaus decay (Pinned / Vivid / Fading / Dormant + one-click Wake)
       5. Eco vs Deep Dual-Mode Context Inspector (live compiled prompt + token budget + woken dormant memories) */

type ClarityFilter = "all" | "pinned" | "vivid" | "fading" | "dormant";

const CLARITY_META = {
  pinned: { label: "铭刻常驻", desc: "永不遗忘", Icon: Pin, cls: "text-[#c78d42] dark:text-[#e6c286]" },
  vivid: { label: "鲜活清晰", desc: "日常优先进入上下文", Icon: Sun, cls: "text-primary" },
  fading: { label: "正在淡化", desc: "久未提及，清晰度缓慢下降", Icon: CloudFog, cls: "text-muted-foreground" },
  dormant: { label: "已沉睡", desc: "节能模式跳过，深度思考可唤醒", Icon: Moon, cls: "text-faint" },
} as const;

export default function Home({ initialSoulId }: { initialSoulId?: string }) {
  const { souls, mems, overview, digests, reload, go, setPeek, setCreating, charColor, agentColor, dark } = useApp();

  const defaultSelected =
    (initialSoulId && (initialSoulId === "owner_card" || souls.some((s) => s.id === initialSoulId)) ? initialSoulId : null) ??
    souls[0]?.id ??
    "owner_card";

  const [selectedId, setSelectedId] = useState<string>(defaultSelected);
  const [detail, setDetail] = useState<SoulProfile | null>(null);
  const [clarity, setClarity] = useState<ClarityFilter>("all");
  const [addingChannel, setAddingChannel] = useState(false);
  const [chForm, setChForm] = useState({ platform: "qq", channel_key: "", label: "" });

  const [editingAffect, setEditingAffect] = useState(false);
  const [showAffectHistory, setShowAffectHistory] = useState(false);
  const [affForm, setAffForm] = useState({ mood: "平静", mood_note: "", warmth: 60, trust: 60, impression: "", locked: false });

  /* Dual-Mode Context Inspector state */
  const [ctxMode, setCtxMode] = useState<"eco" | "deep">("eco");
  const [ctxQuery, setCtxQuery] = useState("");
  const [ctxRes, setCtxRes] = useState<RecallResponse | null>(null);
  const [ctxBusy, setCtxBusy] = useState(false);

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
      setCtxMode(full.default_mode);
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

  const runContextPreview = useCallback(async (sid: string, mode: "eco" | "deep", query: string) => {
    setCtxBusy(true);
    try {
      const res = await api.post<RecallResponse>("/recall", {
        as_principal_id: sid,
        query: query.trim(),
        mode,
        limit: mode === "deep" ? 10 : 5,
        include_knowledge: true,
        include_history: true,
        rehearse: false,
      });
      setCtxRes(res);
    } catch {
      setCtxRes(null);
    } finally {
      setCtxBusy(false);
    }
  }, []);

  useEffect(() => {
    if (selectedId && selectedId !== "owner_card") {
      setEditingAffect(false);
      setShowAffectHistory(false);
      setAddingChannel(false);
      setClarity("all");
      setCtxQuery("");
      void fetchSoulDetail(selectedId);
    } else {
      setDetail(null);
      setCtxRes(null);
    }
  }, [selectedId, fetchSoulDetail]);

  useEffect(() => {
    if (detail && detail.id === selectedId) {
      void runContextPreview(detail.id, ctxMode, ctxQuery);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [detail?.id, ctxMode]);

  const soul = detail && detail.id === selectedId ? detail : activeSummary;

  const soulMemories = useMemo(() => {
    if (selectedId === "owner_card") {
      return mems.filter((m) => m.namespace_id === overview.global_namespace_id);
    }
    if (!soul) return [];
    const ownSet = new Set(soul.own_namespace_ids);
    return mems
      .filter((m) => ownSet.has(m.namespace_id))
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.activation ?? 1) - (a.activation ?? 1) || b.importance - a.importance);
  }, [mems, overview.global_namespace_id, selectedId, soul]);

  const filteredMemories = useMemo(() => {
    if (clarity === "all") return soulMemories;
    return soulMemories.filter((m) => clarityStateOf(m) === clarity);
  }, [soulMemories, clarity]);

  const charSouls = souls.filter((s) => s.soul_type === "character");
  const assistSouls = souls.filter((s) => s.soul_type === "assistant");
  const ownerCardMems = useMemo(() => mems.filter((m) => m.namespace_id === overview.global_namespace_id), [mems, overview.global_namespace_id]);

  /* Mutations */
  const switchDefaultMode = async (mode: "eco" | "deep") => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { default_mode: mode }));
    if (updated) {
      setDetail(updated);
      setCtxMode(mode);
      toast(`已将「${soul.name}」默认切换为${mode === "deep" ? "深度思考模式（精准长上下文）" : "节能模式（快速短上下文）"}`);
      await reload();
    }
  };

  const toggleShareGlobal = async (share: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { share_global: share }));
    if (updated) {
      setDetail(updated);
      toast(share ? `已将「我的基础名片」递交给 ${soul.name}` : `已收回 ${soul.name} 对「我的基础名片」的读取权`);
      await Promise.all([reload(), runContextPreview(soul.id, ctxMode, ctxQuery)]);
    }
  };

  const toggleAffectEnabled = async (enabled: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { affect_enabled: enabled }));
    if (updated) {
      setDetail(updated);
      toast(enabled ? `已为「${soul.name}」开启情感脉络` : `已关闭「${soul.name}」的情感脉络`);
      await Promise.all([reload(), runContextPreview(soul.id, ctxMode, ctxQuery)]);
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
      toast(`已更新「${soul.name}」的心境与印象`);
      await Promise.all([reload(), runContextPreview(soul.id, ctxMode, ctxQuery)]);
    }
  };

  const revertAffect = async (hid: string) => {
    if (!soul) return;
    const updated = await act.run(() => api.post<SoulProfile>(`/souls/${soul.id}/affect/${hid}/revert`, {}));
    if (updated) {
      setDetail(updated);
      toast("已回退到所选历史心境");
      await Promise.all([reload(), runContextPreview(soul.id, ctxMode, ctxQuery)]);
    }
  };

  const bindChannel = async () => {
    if (!soul || !chForm.channel_key.trim()) return;
    const created = await act.run(() =>
      api.post(`/souls/${soul.id}/channels`, {
        platform: chForm.platform,
        channel_key: chForm.channel_key.trim(),
        label: chForm.label.trim() || `${platformLabel(chForm.platform)} · ${chForm.channel_key.trim()}`,
      }),
    );
    if (created) {
      toast(`已为「${soul.name}」绑定新渠道，跨群/跨平台记忆将自动汇入此灵魂`);
      setChForm({ platform: "qq", channel_key: "", label: "" });
      setAddingChannel(false);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const unbindChannel = async (cid: string, label: string) => {
    if (!soul) return;
    if (await act.run(() => api.del(`/souls/${soul.id}/channels/${cid}`))) {
      toast(`已解绑渠道「${label}」（已有记忆保留）`);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const runDecay = async () => {
    if (!soul) return;
    const res = await act.run(() => api.post<{ scanned: number; decayed: number; newly_dormant: number }>(`/souls/${soul.id}/decay`, {}));
    if (res) {
      toast(`扫描 ${res.scanned} 条记忆：${res.decayed} 条自然衰减，${res.newly_dormant} 条进入沉睡`);
      await Promise.all([fetchSoulDetail(soul.id), reload(), runContextPreview(soul.id, ctxMode, ctxQuery)]);
    }
  };

  const wakeMemory = async (m: Memory) => {
    const res = await act.run(() => api.post<{ activation: number; woken_from_dormant: boolean }>(`/memories/${m.id}/wake`, {}));
    if (res) {
      toast(res.woken_from_dormant ? `已唤醒沉睡记忆，清晰度恢复至 ${Math.round(res.activation * 100)}%` : `已强化记忆，清晰度提升至 ${Math.round(res.activation * 100)}%`);
      await Promise.all([soul ? fetchSoulDetail(soul.id) : Promise.resolve(), reload()]);
      if (soul) void runContextPreview(soul.id, ctxMode, ctxQuery);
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
              title={s.soul_type === "character" ? "角色灵魂" : "助手灵魂"}
            >
              {s.soul_type === "character" ? <UserRound className="size-3.5" /> : <Bot className="size-3.5" />}
            </span>
            <span className="truncate text-[14.5px] font-medium text-foreground">{s.name}</span>
          </div>
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-0.5 rounded-full border px-1.5 py-0.5 font-mono text-[10px]",
              s.default_mode === "deep" ? "border-primary/50 text-primary" : "text-muted-foreground",
            )}
            title={s.default_mode === "deep" ? "默认：深度思考模式" : "默认：节能模式"}
          >
            {s.default_mode === "deep" ? <Brain className="size-2.5" /> : <Zap className="size-2.5" />}
            {s.default_mode === "deep" ? "深度" : "节能"}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted-foreground">
          {s.affect_enabled && (
            <span className="inline-flex items-center gap-1" title="当前真实心境">
              <Heart className="size-3 text-[#c78d42] dark:text-[#e6c286]" />
              {s.affect.mood}
            </span>
          )}
          <span className="inline-flex items-center gap-1" title="已绑定的跨平台/跨群渠道数">
            <Radio className="size-3" />
            {s.channels.length} 渠道
          </span>
          <span className="ml-auto font-mono text-[11px] tabular-nums">{mc.total} 条</span>
        </div>

        {/* Real 4-state clarity composition bar (Pinned / Vivid / Fading / Dormant) */}
        <div className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-muted" title={`铭刻 ${mc.pinned} · 鲜活 ${mc.vivid} · 淡化 ${mc.fading} · 沉睡 ${mc.dormant}`}>
          {mc.pinned > 0 && <span style={{ width: `${(mc.pinned / totalBar) * 100}%`, background: "var(--soul-warm)" }} />}
          {mc.vivid > 0 && <span style={{ width: `${(mc.vivid / totalBar) * 100}%`, background: "var(--primary)" }} />}
          {mc.fading > 0 && <span style={{ width: `${(mc.fading / totalBar) * 100}%`, background: "color-mix(in srgb, var(--foreground) 28%, transparent)" }} />}
          {mc.dormant > 0 && <span style={{ width: `${(mc.dormant / totalBar) * 100}%`, background: "color-mix(in srgb, var(--foreground) 10%, transparent)" }} />}
        </div>
      </button>
    );
  };

  return (
    <div className="mx-auto grid w-full max-w-[1320px] gap-6 px-4 pb-24 pt-6 md:px-7 lg:grid-cols-[276px_minmax(0,1fr)]">
      {/* LEFT RAIL: Physically isolated Soul Roster */}
      <aside className="flex flex-col gap-5">
        <div className="rounded-2xl border bg-card/85 p-3.5">
          <div className="flex items-center justify-between px-1">
            <span className="text-[12px] font-medium text-muted-foreground">独立灵魂（彼此记忆隔离）</span>
            <span className={cn(mono, "text-faint")}>{souls.length}</span>
          </div>
          <p className="mt-1 px-1 text-[11.5px] leading-relaxed text-faint">
            不同灵魂互不互通；同一个灵魂跨群、跨平台延续同一份记忆与情感。
          </p>

          <div className="mt-3.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11.5px] text-faint">
              <span className="inline-flex items-center gap-1"><UserRound className="size-3" />角色灵魂（完整情感 + 遗忘）</span>
              <button onClick={() => go("characters/new")} className="text-primary hover:underline">+ 新建</button>
            </div>
            {charSouls.length ? (
              <div className="flex flex-col gap-1.5">{charSouls.map(renderSoulRow)}</div>
            ) : (
              <button onClick={() => go("characters/new")} className="w-full rounded-xl border border-dashed py-3 text-[12px] text-muted-foreground hover:border-primary/50 hover:text-foreground">
                + 创建第一个角色灵魂
              </button>
            )}
          </div>

          <div className="mt-4 border-t pt-3.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[11.5px] text-faint">
              <span className="inline-flex items-center gap-1"><Bot className="size-3" />助手灵魂（偏好 + 知识 + 遗忘）</span>
              <button onClick={() => go("vessels")} className="text-primary hover:underline">接入</button>
            </div>
            {assistSouls.length ? (
              <div className="flex flex-col gap-1.5">{assistSouls.map(renderSoulRow)}</div>
            ) : (
              <button onClick={() => go("vessels")} className="w-full rounded-xl border border-dashed py-3 text-[12px] text-muted-foreground hover:border-primary/50 hover:text-foreground">
                + 感应并接入本机助手
              </button>
            )}
          </div>
        </div>

        {/* Separated Optional Personal Base Card (NOT auto-shared!) */}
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
                <ShieldCheck className="size-3.5 text-primary" />我的基础名片
              </span>
              <span className={cn(mono, "text-faint")}>{ownerCardMems.length} 条</span>
            </div>
            <p className="mt-1 text-[11.5px] text-muted-foreground">
              仅保存你愿意复用的基础事实（如过敏源）。默认不互通，只递给你显式授权的灵魂。
            </p>
          </button>
        </div>
      </aside>

      {/* MAIN STAGE: Focused strictly on ONE Soul (or Owner Base Card) */}
      <div className="min-w-0">
        <ErrorNote error={act.error} className="mb-4" />

        {selectedId === "owner_card" ? (
          <section className="rounded-2xl border bg-card p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <div className="inline-flex items-center gap-1.5 font-mono text-[11px] text-primary">
                  <ShieldCheck className="size-3.5" />可选共享 · 严格按授权递交
                </div>
                <h1 className="soul-serif mt-1 text-[26px] font-normal">我的基础名片</h1>
                <p className="mt-1 text-[13.5px] text-muted-foreground">
                  这里只放你愿意在多个灵魂间复用的客观基础事实（如饮食禁忌、作息、职业背景）。每个灵魂默认不可见，需在该灵魂顶栏手动开启「递交基础名片」。
                </p>
              </div>
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />添加基础事实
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
                <Empty title="基础名片为空">写下你希望在授权后共享给指定灵魂的基础信息。</Empty>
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
          <Empty title="还没有创建任何灵魂">
            先创建一个角色灵魂，或在「容器」页接入你的 AI 助手，每个灵魂都将拥有独立的记忆、情感脉络与跨群渠道。
          </Empty>
        ) : (
          <div className="flex flex-col gap-5">
            {/* 1. IDENTITY + ISOLATION + ECO/DEEP MODE BAR */}
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3.5 min-w-0">
                  <span
                    className="grid size-12 shrink-0 place-items-center rounded-2xl border-[1.5px]"
                    style={{ borderColor: soulAccent(soul) + "aa", color: soulAccent(soul) }}
                  >
                    {soul.soul_type === "character" ? <UserRound className="size-5" /> : <Bot className="size-5" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h1 className="soul-serif text-[26px] font-normal leading-tight">{soul.name}</h1>
                      <Tag color={soul.soul_type === "character" ? "pink" : "green"}>
                        {soul.soul_type === "character" ? "角色灵魂" : "助手灵魂"}
                      </Tag>
                      {soul.soul_type === "character" && (
                        <button onClick={() => go(`characters/${soul.id}`)} className="inline-flex items-center gap-0.5 text-[12px] text-muted-foreground hover:text-primary">
                          人格与档案<ArrowUpRight className="size-3" />
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-[13.5px] text-muted-foreground">
                      {soul.description || "独立灵魂空间：与其他灵魂完全隔离，所有绑定渠道的记忆自动对齐至此。"}
                    </p>
                  </div>
                </div>

                {/* First-class Eco vs Deep Runtime Mode Switch */}
                <div className="flex flex-col items-end gap-2">
                  <div className="inline-flex rounded-xl border bg-muted/40 p-1 text-[12.5px]" role="group" aria-label="默认运行模式">
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("eco")}
                      className={cn(
                        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors",
                        soul.default_mode === "eco" ? "bg-foreground text-background shadow-xs" : "text-muted-foreground hover:text-foreground",
                      )}
                      title="短上下文（~750 tokens），纯本地毫秒检索，适合快速回答"
                    >
                      <Zap className="size-3.5" />节能模式（快回）
                    </button>
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("deep")}
                      className={cn(
                        "flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-colors",
                        soul.default_mode === "deep" ? "bg-primary text-primary-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                      )}
                      title="长上下文（~3200 tokens），语义向量 + 重排 + 沉睡记忆唤醒 + 跨群历史原文，适合精准回答"
                    >
                      <Brain className="size-3.5" />深度思考（精准）
                    </button>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 text-[12px] text-muted-foreground">
                    {soul.share_global ? <ShieldCheck className="size-3.5 text-primary" /> : <ShieldOff className="size-3.5 text-faint" />}
                    <span>递交「我的基础名片」</span>
                    <Switch checked={soul.share_global} onCheckedChange={(v) => void toggleShareGlobal(v)} />
                  </label>
                </div>
              </div>

              {/* 2. CROSS-PLATFORM / CROSS-GROUP CHANNEL CONTINUITY STRIP */}
              <div className="mt-4 border-t pt-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
                    <Radio className="size-3.5 text-primary" />
                    <span className="font-medium text-foreground">跨群 / 跨平台记忆通道（{soul.channels.length}）</span>
                    <span className="hidden text-faint sm:inline">· 同一灵魂在下列群与平台间无缝延续记忆</span>
                  </div>
                  <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setAddingChannel((v) => !v)}>
                    <Plus className="size-3" />绑定新群 / 平台
                  </Button>
                </div>

                <div className="mt-2.5 flex flex-wrap gap-2">
                  {soul.channels.length === 0 ? (
                    <span className="text-[12.5px] text-faint">尚未绑定外部群或平台入口，点击右侧添加（如 QQ 群号、SillyTavern、MCP）。</span>
                  ) : (
                    soul.channels.map((c) => {
                      const pLabel = platformLabel(c.platform);
                      const showPlat = !c.label.toLowerCase().startsWith(pLabel.toLowerCase());
                      return (
                        <span key={c.id} className="inline-flex items-center gap-2 rounded-full border bg-muted/40 py-1 pl-3 pr-2 text-[12px]">
                          {showPlat && <span className="font-mono text-[10.5px] text-primary">{pLabel}</span>}
                          <span className="text-foreground">{c.label}</span>
                          {c.message_count > 0 && <span className="font-mono text-[10.5px] text-faint">{c.message_count} 条</span>}
                          <span className="font-mono text-[10px] text-faint">{fmtRel(c.last_active_at)}</span>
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
                    className="mt-3 grid gap-2.5 rounded-xl border bg-muted/30 p-3 sm:grid-cols-[130px_1fr_1fr_auto]"
                  >
                    <Select value={chForm.platform} onValueChange={(v) => setChForm({ ...chForm, platform: v })}>
                      <SelectTrigger className="h-8 text-[12.5px]"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="qq">QQ</SelectItem>
                        <SelectItem value="wechat">微信</SelectItem>
                        <SelectItem value="sillytavern">SillyTavern</SelectItem>
                        <SelectItem value="astrbot">AstrBot</SelectItem>
                        <SelectItem value="telegram">Telegram</SelectItem>
                        <SelectItem value="claude-code">Claude Code</SelectItem>
                        <SelectItem value="mcp">MCP</SelectItem>
                      </SelectContent>
                    </Select>
                    <Input
                      className="h-8 font-mono text-[12.5px]"
                      placeholder="渠道键（如 group:102488）"
                      value={chForm.channel_key}
                      onChange={(e) => setChForm({ ...chForm, channel_key: e.target.value })}
                      required
                    />
                    <Input
                      className="h-8 text-[12.5px]"
                      placeholder="显示名称（如 QQ · 深夜闲聊群）"
                      value={chForm.label}
                      onChange={(e) => setChForm({ ...chForm, label: e.target.value })}
                    />
                    <Button size="sm" type="submit" className="h-8" disabled={act.busy || !chForm.channel_key.trim()}>
                      <Check className="size-3.5" />绑定
                    </Button>
                  </form>
                )}
              </div>
            </section>

            {/* 3. SOUL AFFECT & "TA 眼中的你" (Traceable, calibratable, lockable, reversible) */}
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Heart className="size-4 text-[#c78d42] dark:text-[#e6c286]" />
                  <h2 className="text-[16px] font-medium">
                    {soul.affect_enabled ? "情感状态与「TA 眼中的你」" : "「TA 眼中的你」（工作偏好印象）"}
                  </h2>
                  {soul.affect_enabled && (
                    <span className="rounded-full border border-[#c78d42]/45 bg-[#c78d42]/12 px-2.5 py-0.5 text-[12px] font-medium text-[#9c621b] dark:text-[#e6c286]">
                      {soul.affect.mood}
                    </span>
                  )}
                  {soul.affect.locked && (
                    <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground" title="已锁定，自动整理不会改动心境">
                      <Lock className="size-3" />已锁定
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {soul.soul_type === "assistant" && (
                    <label className="flex cursor-pointer items-center gap-1.5 text-[12px] text-muted-foreground">
                      <span>启用情感</span>
                      <Switch checked={soul.affect_enabled} onCheckedChange={(v) => void toggleAffectEnabled(v)} />
                    </label>
                  )}
                  {soul.affect_enabled && (
                    <>
                      <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setShowAffectHistory((v) => !v)}>
                        <History className="size-3" />演化记录（{soul.affect_history?.length ?? 0}）
                      </Button>
                      <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={() => setEditingAffect((v) => !v)}>
                        <SlidersHorizontal className="size-3" />校准 / 锁定
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {soul.affect_enabled ? (
                <div className="mt-3.5 grid gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
                  <div className="flex flex-col gap-3 rounded-xl border bg-muted/30 p-3.5">
                    <div>
                      <div className="flex justify-between text-[12px]">
                        <span className="text-muted-foreground">情感温度 / 亲近</span>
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
                    {soul.affect.mood_note && (
                      <p className="border-t pt-2.5 text-[12.5px] leading-relaxed text-muted-foreground">{soul.affect.mood_note}</p>
                    )}
                  </div>

                  <div className="flex flex-col justify-between rounded-xl border bg-muted/20 p-3.5">
                    <div>
                      <div className="text-[12px] text-faint">TA 眼中的你（独立于其他灵魂）</div>
                      <p className="mt-1.5 text-[14px] leading-relaxed text-foreground">
                        {soul.affect.impression || "还没有积累足够对话；开始对话或导入记录后，此灵魂会形成只属于它自己的印象。"}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center justify-between border-t pt-2 font-mono text-[11px] text-faint">
                      <span>随真实对话静默演化，绝不与其他灵魂串台</span>
                      <span>更新于 {fmtRel(soul.affect.updated_at)}</span>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="mt-2.5 text-[13.5px] leading-relaxed text-muted-foreground">
                  {soul.affect.impression || soul.digest?.summary || "该助手灵魂聚焦于你的协作习惯与授权知识库；如需让它拥有情感温度与心境演化，可在右上角开启。"}
                </p>
              )}

              {editingAffect && (
                <div className="mt-4 rounded-xl border bg-muted/30 p-4">
                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="text-[12.5px]">
                      <span className="text-muted-foreground">当前心境</span>
                      <Select value={affForm.mood} onValueChange={(v) => setAffForm({ ...affForm, mood: v })}>
                        <SelectTrigger className="mt-1 h-8"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {MOOD_PRESETS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                        </SelectContent>
                      </Select>
                    </label>
                    <label className="text-[12.5px]">
                      <span className="flex justify-between text-muted-foreground"><span>情感温度</span><span className="font-mono">{affForm.warmth}%</span></span>
                      <input type="range" min={0} max={100} value={affForm.warmth} onChange={(e) => setAffForm({ ...affForm, warmth: +e.target.value })} className="mt-2 w-full accent-[var(--soul-warm)]" />
                    </label>
                    <label className="text-[12.5px]">
                      <span className="flex justify-between text-muted-foreground"><span>信任度</span><span className="font-mono">{affForm.trust}%</span></span>
                      <input type="range" min={0} max={100} value={affForm.trust} onChange={(e) => setAffForm({ ...affForm, trust: +e.target.value })} className="mt-2 w-full accent-[var(--primary)]" />
                    </label>
                  </div>
                  <div className="mt-3 grid gap-3 md:grid-cols-2">
                    <label className="text-[12.5px]">
                      <span className="text-muted-foreground">心境说明</span>
                      <Input className="mt-1 h-8" value={affForm.mood_note} onChange={(e) => setAffForm({ ...affForm, mood_note: e.target.value })} placeholder="此刻的心情或惦记的事" />
                    </label>
                    <label className="text-[12.5px]">
                      <span className="text-muted-foreground">TA 眼中的你</span>
                      <Input className="mt-1 h-8" value={affForm.impression} onChange={(e) => setAffForm({ ...affForm, impression: e.target.value })} placeholder="这个灵魂对你形成的独立印象" />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                      {affForm.locked ? <Lock className="size-3.5 text-primary" /> : <LockOpen className="size-3.5" />}
                      <Switch checked={affForm.locked} onCheckedChange={(v) => setAffForm({ ...affForm, locked: v })} />
                      锁定心境（自动整理不可改动）
                    </label>
                    <div className="flex gap-2">
                      <Button size="sm" variant="ghost" onClick={() => setEditingAffect(false)}>取消</Button>
                      <Button size="sm" disabled={act.busy} onClick={() => void saveAffect()}><Check className="size-3.5" />保存校准</Button>
                    </div>
                  </div>
                </div>
              )}

              {showAffectHistory && (
                <div className="mt-4 border-t pt-3">
                  <div className="text-[12px] text-faint">心境与印象演化轨迹（任意节点可一键回退）</div>
                  {!soul.affect_history?.length ? (
                    <p className="mt-2 text-[12.5px] text-muted-foreground">尚无历史变化记录。</p>
                  ) : (
                    <ul className="mt-2 flex flex-col divide-y">
                      {soul.affect_history.map((h) => (
                        <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                          <div className="min-w-0">
                            <span className="font-medium text-foreground">{h.mood}</span>
                            <span className="mx-1.5 font-mono text-[11px] text-faint">温度 {Math.round(h.warmth * 100)}% · 信任 {Math.round(h.trust * 100)}%</span>
                            <span className="text-muted-foreground">{h.reason}</span>
                            <span className="ml-2 font-mono text-[10.5px] text-faint">{fmtTime(h.created_at)}</span>
                          </div>
                          <Button size="sm" variant="ghost" className="h-6 text-[11.5px]" onClick={() => void revertAffect(h.id)}>
                            <RotateCcw className="size-3" />回退到此
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>

            {/* 4. ECO vs DEEP DUAL-MODE CONTEXT INSPECTOR */}
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-medium">节能 / 深度 双模上下文透视</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    真实预览两种模式下实际会喂给 AI 的上下文长度与内容——节能短答省 Token，深度长思考唤醒沉睡记忆与跨群原文。
                  </p>
                </div>
                <div className="inline-flex rounded-xl border bg-muted/40 p-0.5 text-[12px]">
                  <button
                    type="button"
                    onClick={() => setCtxMode("eco")}
                    className={cn("flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors", ctxMode === "eco" ? "bg-foreground text-background" : "text-muted-foreground hover:text-foreground")}
                  >
                    <Zap className="size-3" />节能（≤750t）
                  </button>
                  <button
                    type="button"
                    onClick={() => setCtxMode("deep")}
                    className={cn("flex items-center gap-1 rounded-lg px-2.5 py-1 transition-colors", ctxMode === "deep" ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}
                  >
                    <Brain className="size-3" />深度（≤3200t）
                  </button>
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runContextPreview(soul.id, ctxMode, ctxQuery);
                }}
                className="mt-3 flex gap-2"
              >
                <Input
                  value={ctxQuery}
                  onChange={(e) => setCtxQuery(e.target.value)}
                  placeholder="输入一句用户提问测试对比（留空则预览常驻背景上下文）……"
                  className="h-9 text-[13.5px]"
                />
                <Button size="sm" type="submit" className="h-9 shrink-0" disabled={ctxBusy}>
                  <CornerDownLeft className="size-3.5" />{ctxBusy ? "编译中…" : "实时编译"}
                </Button>
              </form>

              {ctxRes?.compiled_context && (
                <div className="mt-3.5">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-muted-foreground">
                    <span>
                      上下文用量：<b className="text-foreground">{ctxRes.compiled_context.estimated_tokens}</b> / {ctxRes.compiled_context.budget_tokens} tokens
                    </span>
                    <span>耗时 <b className="text-foreground">{ctxRes.meta.latency_ms} ms</b></span>
                    <span>记忆 <b className="text-foreground">{ctxRes.memories.length}</b> 条</span>
                    {(ctxRes.meta.woken_count ?? 0) > 0 && (
                      <span className="text-primary">深度唤醒沉睡记忆 <b>{ctxRes.meta.woken_count}</b> 条</span>
                    )}
                    {(ctxRes.meta.dormant_skipped ?? 0) > 0 && (
                      <span className="text-[#c78d42] dark:text-[#e6c286]">节能跳过沉睡记忆 {ctxRes.meta.dormant_skipped} 条</span>
                    )}
                    {ctxRes.knowledge.length > 0 && <span>知识库 {ctxRes.knowledge.length} 段</span>}
                    {ctxRes.history.length > 0 && <span>跨群历史 {ctxRes.history.length} 段</span>}
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className={cn("h-full rounded-full transition-all", ctxMode === "deep" ? "bg-primary" : "bg-foreground")}
                      style={{ width: `${Math.min(100, Math.round((ctxRes.compiled_context.estimated_tokens / Math.max(1, ctxRes.compiled_context.budget_tokens)) * 100))}%` }}
                    />
                  </div>
                  <pre className="mt-3 max-h-[240px] overflow-auto whitespace-pre-wrap rounded-xl border bg-muted/35 p-3.5 font-sans text-[12.5px] leading-relaxed text-foreground">
                    {ctxRes.compiled_context.text || "当前条件下无可注入内容。"}
                  </pre>
                </div>
              )}
            </section>

            {/* 5. MEMORY CLARITY TIERS (Real Forgetting & Rehearsal) */}
            <section className="rounded-2xl border bg-card p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-[16px] font-medium">「{soul.name}」的记忆与遗忘清晰度</h2>
                  <p className="mt-0.5 text-[12.5px] text-muted-foreground">
                    真实模拟记忆衰减与重温强化：久未提及会淡化至沉睡，点击「唤醒」或深度检索命中即可恢复清晰。
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" className="h-8 text-[12px]" disabled={act.busy} onClick={() => void runDecay()}>
                    <RefreshCw className="size-3" />更新遗忘度
                  </Button>
                  <Button size="sm" className="h-8 text-[12px]" onClick={() => setCreating(true)}>
                    <Plus className="size-3" />写入记忆
                  </Button>
                </div>
              </div>

              {/* 1:1 Semantic Clarity Filter Tabs */}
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
                      title={meta.desc}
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

              {filteredMemories.length === 0 ? (
                <Empty title="当前状态暂无记忆" className="mt-4">
                  {clarity === "dormant"
                    ? "还没有进入沉睡状态的记忆；普通记忆久未提及后会自然淡化到这里。"
                    : "写入记忆或导入与该灵魂相关的聊天记录即可在此呈现。"}
                </Empty>
              ) : (
                <ul className="mt-2 flex flex-col divide-y">
                  {filteredMemories.map((m) => {
                    const st = clarityStateOf(m);
                    const meta = CLARITY_META[st];
                    const Icon = meta.Icon;
                    const pct = Math.round((m.pinned ? 1 : m.activation ?? 1) * 100);
                    return (
                      <li key={m.id} className={cn("flex flex-wrap items-start justify-between gap-3 py-3.5", st === "dormant" && "opacity-75")}>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-muted-foreground">
                            <span className={cn("inline-flex items-center gap-1 font-medium", meta.cls)} title={meta.desc}>
                              <Icon className="size-3" />{meta.label}
                            </span>
                            <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] text-faint" title="真实记忆清晰度（activation）">
                              <span className="inline-block h-1.5 w-12 overflow-hidden rounded-full bg-muted">
                                <span
                                  className="block h-full rounded-full"
                                  style={{
                                    width: `${pct}%`,
                                    background: st === "pinned" ? "var(--soul-warm)" : st === "vivid" ? "var(--primary)" : "var(--faint)",
                                  }}
                                />
                              </span>
                              {pct}%
                            </span>
                            {m.emotion_tag && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#c78d42]/40 px-2 py-0 text-[10.5px] text-[#9c621b] dark:text-[#e6c286]">
                                <Heart className="size-2.5" />{m.emotion_tag}
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1 text-faint">
                              <Radio className="size-2.5" />{m.source_channel || platformLabel(m.source_platform)}
                            </span>
                            {(m.recall_count ?? 0) > 0 && (
                              <span className="font-mono text-[10.5px] text-faint" title="历史唤起次数">唤起 ×{m.recall_count}</span>
                            )}
                            {m.locked ? (
                              <span className="inline-flex items-center gap-0.5 text-faint" title="已锁定，防自动修改与淡化">
                                <Lock className="size-2.5" />锁定
                              </span>
                            ) : null}
                          </div>

                          <button onClick={() => setPeek(m.id)} className="mt-1.5 text-left text-[15px] leading-relaxed text-foreground hover:text-primary">
                            {m.content}
                          </button>
                          <div className="mt-1 flex flex-wrap gap-2 text-[11.5px] text-faint">
                            <span>{m.namespace_title}</span>·<span>{kindLabel(m.kind)}</span>·<span>{fmtTime(memDate(m), false)}</span>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {(st === "fading" || st === "dormant") && (
                            <Button size="sm" variant="outline" className="h-7 text-[12px]" disabled={act.busy} onClick={() => void wakeMemory(m)}>
                              <RotateCcw className="size-3" />{st === "dormant" ? "唤醒" : "强化"}
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setPeek(m.id)}>
                            详情
                          </Button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
}
