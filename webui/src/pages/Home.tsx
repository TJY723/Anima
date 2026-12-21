import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Bot,
  Brain,
  Check,
  CheckCircle2,
  CloudFog,
  Compass,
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
  ShieldCheck,
  ShieldOff,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Feather,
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
  type SoulGoal,
  type SoulProfile,
} from "../api";
import { useApp, type WorkbenchPanel } from "../store";
import Playground from "./Playground";
import SoulPackage from "./SoulPackage";
import { Empty, ErrorNote, Tag, useAction } from "../bits";
import { MOOD_PRESETS, clarityStateOf, fmtRel, fmtTime, kindLabel, memDate, platformLabel, tone } from "../labels";

type WorkbenchTab = "memory" | "playground" | "personality" | "settings";
type ClarityFilter = "all" | "pinned" | "vivid" | "fading" | "dormant";

const CLARITY_META = {
  pinned: { label: "铭刻常驻", desc: "永不遗忘", Icon: Pin, tagColor: "yellow" as const, cls: "text-[#a6691b] dark:text-[#e6c286]" },
  vivid: { label: "鲜活清晰", desc: "日常优先想起", Icon: Sun, tagColor: "green" as const, cls: "text-primary" },
  fading: { label: "正在淡化", desc: "久未提起，慢慢变淡", Icon: CloudFog, tagColor: "gray" as const, cls: "text-muted-foreground" },
  dormant: { label: "已沉睡", desc: "平时不占篇幅，深度回忆可唤醒", Icon: Moon, tagColor: "gray" as const, cls: "text-faint" },
} as const;

const AUDIENCE_LABEL: Record<Audience, string> = {
  dm: "私聊",
  group: "群聊",
  public: "公开场合",
};

const PRESET_SHORT: Record<string, string> = {
  memory_only: "极简备忘",
  pro_assistant: "专业协作",
  creative_lore: "创作角色",
  full_soul: "完整陪伴",
  app_backend: "应用底座",
};

function memoryScopeBadge(m: Memory, globalNsId: string): { label: string; color: "blue" | "purple" | "orange" | "yellow" | "green" } {
  if (m.visibility === "private" && m.namespace_id !== globalNsId) {
    return { label: "私密心事", color: "yellow" };
  }
  if (m.namespace_id === globalNsId || m.namespace_kind === "global") {
    return { label: "关于我", color: "blue" };
  }
  if (m.namespace_kind === "project") {
    return { label: "项目共享", color: "green" };
  }
  return { label: "灵魂专属", color: "purple" };
}

export default function Home({ initialSoulId, playground, create, panel }: {
  initialSoulId?: string; playground?: boolean; create?: boolean;
  panel?: WorkbenchPanel;
}) {
  const { selectSoul, souls, mems, overview, digests, moduleSpecs, reload, go, setPeek, setCreating, charColor, agentColor, dark } = useApp();

  const defaultSelected =
    (initialSoulId && (initialSoulId === "owner_card" || souls.some((s) => s.id === initialSoulId)) ? initialSoulId : null) ??
    souls[0]?.id ??
    "owner_card";

  const selectedId = defaultSelected;
  function setSelectedId(id: string) {
    if (id !== "owner_card") selectSoul(id);
    go("workbench/" + id);
  }
  const [detail, setDetail] = useState<SoulProfile | null>(null);
  const [tab, setTab] = useState<WorkbenchTab>(playground ? "playground" :
    panel === "package" || panel === "settings" ? "settings" : panel === "personality" || panel === "channels" ? "personality" : "memory");

  /* Quick New Soul creator (preset-driven) */
  const [creatingSoul, setCreatingSoul] = useState(!!create);
  const [newSoulName, setNewSoulName] = useState("");
  const [newSoulPreset, setNewSoulPreset] = useState<string>("full_soul");

  /* Memory & Affect states */
  const [clarity, setClarity] = useState<ClarityFilter>("all");
  const [visible, setVisible] = useState(80);
  useEffect(() => { setVisible(80); }, [selectedId, clarity]);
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

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const act = useAction();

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
      void fetchSoulDetail(selectedId);
    } else {
      setDetail(null);
    }
  }, [selectedId, fetchSoulDetail]);

  // Open the editor only after the selected profile has supplied its real values.
  const entered = useRef(false);
  useEffect(() => {
    if (!panel || entered.current || detail?.id !== selectedId) return;
    entered.current = true;
    if (panel === "calibrate" && detail.modules.affect) setEditingAffect(true);
    const frame = requestAnimationFrame(() => {
      document.getElementById("partner-" + panel)?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(frame);
  }, [detail, panel, selectedId]);

  const soul = detail && detail.id === selectedId ? detail : activeSummary;

  const hasPersonalityModules = Boolean(
    soul && (soul.modules?.affect || soul.modules?.values_self || soul.modules?.will || soul.modules?.persona_facets),
  );

  useEffect(() => {
    if (soul && tab === "personality" && !hasPersonalityModules) {
      setTab("memory");
    }
  }, [soul, tab, hasPersonalityModules]);

  const countMemoriesForSoul = useCallback(
    (s: SoulProfile) => {
      const ownSet = new Set(s.own_namespace_ids);
      const sharedSet = new Set(s.shared_project_namespace_ids ?? []);
      return mems.filter(
        (m) => ownSet.has(m.namespace_id) || (m.namespace_kind === "project" && sharedSet.has(m.namespace_id)),
      ).length;
    },
    [mems],
  );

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

  const clarityCounts = useMemo(() => {
    const counts = { pinned: 0, vivid: 0, fading: 0, dormant: 0 };
    for (const m of soulMemories) {
      counts[clarityStateOf(m)] += 1;
    }
    return counts;
  }, [soulMemories]);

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
    const isChar = newSoulPreset === "full_soul" || newSoulPreset === "creative_lore";
    const createdId = await act.run(async () => {
      let sid: string;
      if (isChar) {
        const res = await api.post<{ id: string }>("/characters", {
          name: clean,
          persona: { description: preset?.tagline || "" },
          share_global: false,
        });
        sid = res.id;
      } else {
        const res = await api.post<{ id: string }>("/agents", {
          name: clean,
          platform: "manual",
          category: newSoulPreset === "app_backend" ? "app" : "agent",
          description: preset?.tagline || "",
          share_global: false,
        });
        sid = res.id;
      }
      await api.patch(`/souls/${sid}/modules`, { preset: newSoulPreset });
      return sid;
    });
    if (createdId) {
      toast(`已创建「${clean}」（${preset?.label ?? newSoulPreset}）`);
      setNewSoulName("");
      setCreatingSoul(false);
      await reload();
      setSelectedId(createdId);
      setTab("memory");
    }
  };

  const switchDefaultMode = async (mode: "eco" | "deep") => {
    if (!soul || soul.default_mode === mode) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { default_mode: mode }));
    if (updated) {
      setDetail(updated);
      toast(mode === "eco" ? "已切换为快速省流模式" : "已切换为深度回忆模式");
      await reload();
    }
  };

  const toggleShareGlobal = async (share: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}`, { share_global: share }));
    if (updated) {
      setDetail(updated);
      toast(share ? `已允许「${soul.name}」读取「关于我」` : `已收回「${soul.name}」对「关于我」的读取权`);
      await reload();
    }
  };

  const switchPreset = async (presetId: string) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/modules`, { preset: presetId }));
    if (updated) {
      setDetail(updated);
      toast(`已切换为「${presetLabel(presetId)}」功能方案`);
      await reload();
    }
  };

  const toggleModule = async (modId: string, enabled: boolean) => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/modules`, { modules: { [modId]: enabled } }));
    if (updated) {
      setDetail(updated);
      toast(`已${enabled ? "开启" : "关闭"}模块（关联依赖已自动同步）`);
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
        reason: "用户在工作台校准状态与印象",
      }),
    );
    if (updated) {
      setDetail(updated);
      setEditingAffect(false);
      toast(`已更新「${soul.name}」的状态与印象`);
      await reload();
    }
  };

  const revertAffect = async (hid: string) => {
    if (!soul) return;
    const updated = await act.run(() => api.post<SoulProfile>(`/souls/${soul.id}/affect/${hid}/revert`, {}));
    if (updated) {
      setDetail(updated);
      toast("已恢复至所选历史状态");
      await reload();
    }
  };

  const saveIdentity = async () => {
    if (!soul) return;
    const updated = await act.run(() => api.patch<SoulProfile>(`/souls/${soul.id}/identity`, { self_narrative: narrativeDraft }));
    if (updated) {
      setDetail(updated);
      setEditingIdentity(false);
      toast("已更新自我介绍");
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
      toast("已添加坚守原则");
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
      toast("已更新主动习惯");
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
      toast("已添加新目标");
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
      toast(`已连接「${AUDIENCE_LABEL[chForm.audience]}」位置`);
      setChForm({ platform: "qq", channel_key: "", label: "", audience: "group" });
      setAddingChannel(false);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const unbindChannel = async (cid: string, label: string) => {
    if (!soul) return;
    if (await act.run(() => api.del(`/souls/${soul.id}/channels/${cid}`))) {
      toast(`已移除「${label}」`);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const runDecay = async () => {
    if (!soul) return;
    const res = await act.run(() => api.post<{ scanned: number; decayed: number; newly_dormant: number }>(`/souls/${soul.id}/decay`, {}));
    if (res) {
      toast(`已整理 ${res.scanned} 条记忆：${res.decayed} 条略微变淡，${res.newly_dormant} 条转入沉睡`);
      await Promise.all([fetchSoulDetail(soul.id), reload()]);
    }
  };

  const wakeMemory = async (m: Memory) => {
    const res = await act.run(() => api.post<{ activation: number; woken_from_dormant: boolean }>(`/memories/${m.id}/wake`, {}));
    if (res) {
      toast(res.woken_from_dormant ? `已唤醒记忆，清晰度恢复至 ${Math.round(res.activation * 100)}%` : `已加深记忆印象（${Math.round(res.activation * 100)}%）`);
      await Promise.all([soul ? fetchSoulDetail(soul.id) : Promise.resolve(), reload()]);
    }
  };

  const handleImportAnima = async (file: File | undefined) => {
    if (!file) return;
    const up = await act.run(() => api.upload(file));
    if (!up) return;
    const res = await act.run(() => api.post<{ soul_id: string; name: string; imported_memories: number; skipped_channels: number }>("/souls/import", { upload_id: up.upload_id }));
    if (res) {
      toast(`已导入「${res.name}」（共 ${res.imported_memories} 条记忆）`);
      if (res.skipped_channels) toast("有 " + res.skipped_channels + " 个渠道已绑定其他角色，保留了原绑定。");
      await reload();
      setSelectedId(res.soul_id);
      setTab("memory");
    }
  };

  const soulAccent = (s: SoulProfile) => tone(s.soul_type === "character" ? charColor(s.id) : agentColor(s.id), dark);

  const renderSoulRow = (s: SoulProfile) => {
    const active = selectedId === s.id;
    const accent = soulAccent(s);
    const totalCount = countMemoriesForSoul(s);
    const shortMode = PRESET_SHORT[s.preset] ?? presetLabel(s.preset).slice(0, 4);
    const subtitle = s.modules?.affect ? `${shortMode} · ${s.affect.mood}` : shortMode;
    return (
      <button
        key={s.id}
        type="button"
        onClick={() => setSelectedId(s.id)}
        className={cn(
          "flex w-full items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors",
          active ? "border-primary/45 bg-primary/10 shadow-2xs" : "border-transparent hover:border-border hover:bg-muted/50",
        )}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="grid size-9 shrink-0 place-items-center rounded-xl border"
            style={{
              borderColor: accent + "55",
              backgroundColor: accent + "18",
              color: accent,
            }}
          >
            {s.soul_type === "character" ? <Feather className="size-4" /> : <Bot className="size-4" />}
          </span>
          <div className="min-w-0">
            <div className="truncate text-[15px] font-medium text-foreground">{s.name}</div>
            <div className="truncate text-[12px] text-muted-foreground">{subtitle}</div>
          </div>
        </div>
        <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground">
          {totalCount} 条
        </span>
      </button>
    );
  };

  const activeGoals = (soul?.will?.goals || []).filter((g) => g.status === "active");

  return (
    <div className={cn("mx-auto grid w-full max-w-[1280px] px-3 pb-24 md:px-7 lg:grid-cols-[276px_minmax(0,1fr)]",
      tab === "playground" ? "gap-3 pt-3 lg:gap-6 lg:pt-5" : "gap-6 pt-6")}>
      {/* LEFT SIDEBAR */}
      <aside className="flex min-w-0 flex-col gap-4 max-lg:order-2">
        <div className="surface-card rounded-2xl border p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[13.5px] font-semibold text-foreground">我的伙伴与助手</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => importInputRef.current?.click()}
                className="rounded-full px-2 py-1 text-[12px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                title="导入 .anima 档案包"
              >
                导入
              </button>
              <button
                type="button"
                onClick={() => setCreatingSoul((v) => !v)}
                className="rounded-full bg-primary/10 px-2.5 py-1 text-[12px] font-medium text-primary transition-colors hover:bg-primary/15"
              >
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
              className="mt-3 flex flex-col gap-2.5 rounded-xl border bg-muted/40 p-3"
            >
              <Input
                className="h-9 bg-card text-[13px]"
                placeholder="起个名字（如 日常伙伴 / 编程助手）"
                value={newSoulName}
                onChange={(e) => setNewSoulName(e.target.value)}
                required
              />
              <Select value={newSoulPreset} onValueChange={setNewSoulPreset}>
                <SelectTrigger className="h-9 bg-card text-[12.5px]"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {moduleSpecs.presets.map((p) => (
                    <SelectItem key={p.id} value={p.id}>{p.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-[11.5px] leading-snug text-muted-foreground">
                {moduleSpecs.presets.find((p) => p.id === newSoulPreset)?.tagline}
              </p>
              <div className="flex justify-end gap-1.5">
                <Button size="sm" type="button" variant="ghost" className="h-8 text-[12px]" onClick={() => setCreatingSoul(false)}>取消</Button>
                <Button size="sm" type="submit" className="h-8 text-[12px]" disabled={act.busy || !newSoulName.trim()}>创建</Button>
              </div>
            </form>
          )}

          <div className="mt-4">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[12px] font-medium text-faint">
              <span>数字伙伴</span>
              <span>{charSouls.length}</span>
            </div>
            {charSouls.length ? (
              <div className="flex flex-col gap-1">{charSouls.map(renderSoulRow)}</div>
            ) : (
              <button
                type="button"
                onClick={() => { setNewSoulPreset("full_soul"); setCreatingSoul(true); }}
                className="w-full rounded-xl border border-dashed py-3 text-[12.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
              >
                + 新建一个数字伙伴
              </button>
            )}
          </div>

          <div className="mt-4 border-t pt-3.5">
            <div className="mb-1.5 flex items-center justify-between px-1 text-[12px] font-medium text-faint">
              <span>个人与专业助手</span>
              <button type="button" onClick={() => go("vessels")} className="text-primary hover:underline">管理连接</button>
            </div>
            {assistSouls.length ? (
              <div className="flex flex-col gap-1">{assistSouls.map(renderSoulRow)}</div>
            ) : (
              <button
                type="button"
                onClick={() => { setNewSoulPreset("memory_only"); setCreatingSoul(true); }}
                className="w-full rounded-xl border border-dashed py-3 text-[12.5px] text-muted-foreground hover:border-primary/50 hover:text-foreground"
              >
                + 新建极简个人助手
              </button>
            )}
          </div>
        </div>

        {/* Separated Public Base Card */}
        <div className="surface-card rounded-2xl border p-3">
          <button
            type="button"
            onClick={() => setSelectedId("owner_card")}
            className={cn(
              "w-full rounded-xl border p-2.5 text-left transition-colors",
              selectedId === "owner_card" ? "border-primary/45 bg-primary/10" : "border-transparent hover:bg-muted/50",
            )}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[14px] font-medium text-foreground">
                <span className="grid size-7 place-items-center rounded-lg bg-primary/12 text-primary">
                  <ShieldCheck className="size-4" />
                </span>
                「关于我」
              </span>
              <span className="rounded-full bg-muted px-2 py-0.5 text-[11.5px] font-medium tabular-nums text-muted-foreground">
                {ownerCardMems.length} 条
              </span>
            </div>
            <p className="mt-2 text-[12px] leading-relaxed text-muted-foreground">
              存放过敏源、作息等基础事实，仅发给你点头的伙伴。
            </p>
          </button>
        </div>
      </aside>

      {/* MAIN STAGE */}
      <div className="min-w-0">
        <ErrorNote error={act.error} className="mb-4" />

        {selectedId === "owner_card" ? (
          <section className="surface-card rounded-2xl border p-6">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b pb-4">
              <div>
                <Tag color="blue">跨助手可授权共享</Tag>
                <h1 className="mt-2 text-[24px] font-semibold">「关于我」</h1>
                <p className="mt-1 text-[14px] text-muted-foreground">
                  记录希望在授权后共享给不同助手的客观信息（如过敏源、作息、常用语言）。未获许可的助手完全无法看到。
                </p>
              </div>
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />添加一条名片信息
              </Button>
            </div>
            {digests.global?.summary && (
              <div className="mt-4 rounded-xl bg-muted/60 px-4 py-3 text-[13.5px] text-foreground">
                <span className="mr-2 font-medium text-primary">自动名片摘要</span>
                {digests.global.summary}
              </div>
            )}
            <div className="mt-5 flex flex-col divide-y">
              {ownerCardMems.length === 0 ? (
                <Empty title="还没有记录关于你的事">写下第一条基础偏好，以后切换不同工具或角色都无需重复自我介绍。</Empty>
              ) : (
                ownerCardMems.slice(0, visible).map((m) => (
                  <div key={m.id} className="flex items-start justify-between gap-4 py-3.5">
                    <div className="min-w-0">
                      <button onClick={() => setPeek(m.id)} className="text-left text-[15.5px] font-normal hover:text-primary">{m.content}</button>
                      <div className="mt-1 flex flex-wrap gap-2 text-[12px] text-faint">
                        <span>{kindLabel(m.kind)}</span>·<span>来自 {platformLabel(m.source_platform)}</span>·<span>{fmtTime(memDate(m), false)}</span>
                      </div>
                    </div>
                    {m.pinned ? <Pin className="mt-1 size-4 shrink-0 text-[#c78d42] dark:text-[#e6c286]" /> : null}
                  </div>
                ))
              )}
            </div>
            {visible < ownerCardMems.length && <Button size="sm" variant="link" onClick={() => setVisible(visible + 80)}>
              继续查看 · 还有 {ownerCardMems.length - visible} 条
            </Button>}
          </section>
        ) : !soul ? (
          <Empty title="欢迎使用 Anima">在左侧新建你的第一个个人助手或数字伙伴，无需任何外部配置即可开始体验。</Empty>
        ) : (
          <div className="flex min-w-0 flex-col gap-3 lg:gap-4">
            <section className={cn("surface-card rounded-2xl border", tab === "playground" ? "p-2 sm:p-3" : "p-4 sm:p-6")}>
              {tab !== "playground" && <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex min-w-0 items-start gap-4">
                  <span
                    className="grid size-14 shrink-0 place-items-center rounded-2xl border"
                    style={{
                      borderColor: soulAccent(soul) + "55",
                      backgroundColor: soulAccent(soul) + "16",
                      color: soulAccent(soul),
                    }}
                  >
                    {soul.soul_type === "character" ? <Feather className="size-6" /> : <Bot className="size-6" />}
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-[24px] font-semibold leading-tight text-foreground [overflow-wrap:anywhere]">{soul.name}</h1>
                      <Tag color={soul.soul_type === "character" ? "pink" : "green"}>{presetLabel(soul.preset)}</Tag>
                      <button className="inline-flex items-center gap-0.5 text-[12.5px] text-muted-foreground hover:text-primary"
                        onClick={() => go(`people/${soul.id}`)}>
                        人物与关系<ArrowUpRight className="size-3.5" />
                      </button>
                      {soul.soul_type === "character" && soul.modules?.persona_facets && (
                        <button
                          type="button"
                          onClick={() => go(`characters/${soul.id}`)}
                          className="inline-flex items-center gap-0.5 text-[12.5px] text-muted-foreground hover:text-primary"
                        >
                          角色卡设定<ArrowUpRight className="size-3.5" />
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-[14px] text-muted-foreground">
                      {soul.description || "拥有独立记忆与边界的数字空间，和其他伙伴彼此隔离。"}
                    </p>
                    <div className="mt-2 inline-flex items-center gap-1.5 rounded-full bg-[#e0f3ee] px-2.5 py-0.5 text-[12px] font-medium text-[#156358] dark:bg-[#7fd6ca]/15 dark:text-[#9ce8dc]">
                      <ShieldCheck className="size-3.5" />
                      群聊和公开场合仅使用允许分享的记忆
                    </div>
                  </div>
                </div>

                {/* Primary Consumer Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" className="h-9 px-3.5" onClick={() => setCreating(true)}>
                    <Plus className="size-4" />记一件事
                  </Button>
                  <Button size="sm" className="h-9 px-4" onClick={() => setTab("playground")}>
                    <MessageSquareText className="size-4" />跟 TA 聊一句
                  </Button>
                </div>
              </div>}

              <div className={cn("flex flex-wrap items-center justify-between gap-3", tab !== "playground" && "mt-5 border-t pt-4")}>
                <div className="flex w-full flex-wrap justify-between gap-0.5 sm:w-auto sm:gap-1.5" role="tablist">
                  {[
                    { id: "memory" as const, label: "记忆", Icon: Sparkles, show: true },
                    { id: "playground" as const, label: "试聊", Icon: MessageSquareText, show: true },
                    { id: "personality" as const, label: "性格与目标", Icon: Compass, show: hasPersonalityModules },
                    { id: "settings" as const, label: "功能与备份", Icon: SlidersHorizontal, show: true },
                  ]
                    .filter((t) => t.show)
                    .map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={tab === t.id}
                        onClick={() => setTab(t.id)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-full px-1.5 py-2 text-[12px] font-medium transition-colors sm:px-4 sm:text-[13.5px]",
                          tab === t.id
                            ? "bg-primary/12 text-primary"
                            : "text-muted-foreground hover:bg-muted hover:text-foreground",
                        )}
                      >
                        <t.Icon className="hidden size-3.5 sm:block" />
                        {t.label}
                      </button>
                    ))}
                </div>

                {tab !== "playground" && <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex rounded-full border bg-muted/60 p-0.5 text-[12px]">
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("eco")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors",
                        soul.default_mode === "eco" ? "bg-card font-medium text-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                      )}
                      title="快速模式：简短上下文、纯本地毫秒检索、省流快速回复"
                    >
                      <Zap className="size-3" />快速
                    </button>
                    <button
                      type="button"
                      onClick={() => void switchDefaultMode("deep")}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2.5 py-1 transition-colors",
                        soul.default_mode === "deep" ? "bg-primary font-medium text-primary-foreground shadow-2xs" : "text-muted-foreground hover:text-foreground",
                      )}
                      title="深度模式：唤醒沉睡记忆、联系资料库与长历史上下文"
                    >
                      <Brain className="size-3" />深度
                    </button>
                  </div>

                  <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                    {soul.share_global ? <ShieldCheck className="size-3.5 text-primary" /> : <ShieldOff className="size-3.5 text-faint" />}
                    <span>可读「关于我」</span>
                    <Switch checked={soul.share_global} onCheckedChange={(v) => void toggleShareGlobal(v)} />
                  </label>
                </div>}
              </div>
            </section>

            {/* ================= TAB 1: MEMORY & STATUS ================= */}
            {tab === "memory" && (
              <>
                {/* Compact Single-Layer Affect Strip (only when affect enabled) */}
                {soul.modules?.affect && (
                  <section id="partner-calibrate" className="surface-card rounded-2xl border px-5 py-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <img src="/anima-small.svg" alt="" className="soul-mark size-6" />
                        <span className="text-[15px] font-semibold text-foreground">此刻状态</span>
                        <Tag color="blue">{soul.affect.mood}</Tag>
                        {soul.affect.locked && (
                          <span className="inline-flex items-center gap-1 text-[12px] text-muted-foreground">
                            <Lock className="size-3" />已锁定
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => setShowAffectHistory((v) => !v)}>
                          <History className="size-3" />校准记录 ({soul.affect_history?.length ?? 0})
                        </Button>
                        <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={() => setEditingAffect((v) => !v)}>
                          校准
                        </Button>
                      </div>
                    </div>

                    <div className="mt-2.5 flex flex-col gap-1 border-t pt-2.5 text-[13.5px]">
                      <div>
                        <span className="mr-2 text-[12px] font-medium text-faint">工作台印象</span>
                        <span className="text-foreground">
                          {soul.affect.impression || "再多聊几次后，这里会自动形成 TA 对你的专属印象。"}
                        </span>
                        <button className="mt-1 block text-xs text-primary hover:underline" onClick={() => go("people/" + soul.id)}>
                          查看人物、相处记录与心境变化 →
                        </button>
                      </div>
                      {soul.affect.mood_note && (
                        <div className="text-[12.5px] text-muted-foreground">
                          {soul.affect.mood_note}
                          <span className="ml-2 text-faint">· 更新于 {fmtRel(soul.affect.updated_at)}</span>
                        </div>
                      )}
                    </div>

                    {editingAffect && (
                      <div className="mt-3 rounded-xl border bg-muted/40 p-4">
                        <p className="mb-3 text-sm leading-6 text-muted-foreground">这里的参数用于调整角色表现。保存会以此刻为新起点，旧记录仍然可查。只想纠正一句话时，请到「相处记录」。</p>
                        <div className="grid gap-3 md:grid-cols-3">
                          <label className="text-[12.5px]">
                            <span className="text-muted-foreground">当前心情</span>
                            <Select value={affForm.mood} onValueChange={(v) => setAffForm({ ...affForm, mood: v })}>
                              <SelectTrigger className="mt-1 h-8 bg-card"><SelectValue /></SelectTrigger>
                              <SelectContent>{MOOD_PRESETS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
                            </Select>
                          </label>
                          <label className="text-[12.5px]">
                            <span className="flex justify-between text-muted-foreground"><span>亲近程度</span><span className="font-mono">{affForm.warmth}%</span></span>
                            <input type="range" min={0} max={100} value={affForm.warmth} onChange={(e) => setAffForm({ ...affForm, warmth: +e.target.value })} className="mt-2 w-full accent-[var(--soul-warm)]" />
                          </label>
                          <label className="text-[12.5px]">
                            <span className="flex justify-between text-muted-foreground"><span>信任程度</span><span className="font-mono">{affForm.trust}%</span></span>
                            <input type="range" min={0} max={100} value={affForm.trust} onChange={(e) => setAffForm({ ...affForm, trust: +e.target.value })} className="mt-2 w-full accent-[var(--primary)]" />
                          </label>
                        </div>
                        <div className="mt-3 grid gap-3 md:grid-cols-2">
                          <Input className="h-8 bg-card" value={affForm.mood_note} onChange={(e) => setAffForm({ ...affForm, mood_note: e.target.value })} placeholder="近况说明" />
                          <Input className="h-8 bg-card" value={affForm.impression} onChange={(e) => setAffForm({ ...affForm, impression: e.target.value })} placeholder="TA 眼中的你" />
                        </div>
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                          <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted-foreground">
                            {affForm.locked ? <Lock className="size-3.5 text-primary" /> : <LockOpen className="size-3.5" />}
                            <Switch checked={affForm.locked} onCheckedChange={(v) => setAffForm({ ...affForm, locked: v })} />
                            锁定状态，暂不随对话自动变化
                          </label>
                          <div className="flex gap-2">
                            <Button size="sm" variant="ghost" onClick={() => setEditingAffect(false)}>取消</Button>
                            <Button size="sm" disabled={act.busy} onClick={() => void saveAffect()}><Check className="size-3.5" />保存</Button>
                          </div>
                        </div>
                      </div>
                    )}

                    {showAffectHistory && (
                      <div className="mt-3 border-t pt-3">
                        <div className="text-[12px] font-medium text-faint">状态变化记录</div>
                        {!soul.affect_history?.length ? (
                          <p className="mt-1.5 text-[12.5px] text-muted-foreground">暂无变化记录。</p>
                        ) : (
                          <ul className="mt-1.5 flex flex-col divide-y">
                            {soul.affect_history.map((h) => (
                              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-[12.5px]">
                                <div className="min-w-0">
                                  <span className="font-medium text-foreground">{h.mood}</span>
                                  <span className="mx-1.5 font-mono text-[11.5px] text-faint">{Math.round(h.warmth * 100)}%/{Math.round(h.trust * 100)}%</span>
                                  <span className="text-muted-foreground">{h.reason}</span>
                                </div>
                                <Button size="sm" variant="ghost" className="h-7 text-[12px]" onClick={() => void revertAffect(h.id)}>
                                  <RotateCcw className="size-3" />恢复到这条
                                </Button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </section>
                )}

                {/* Slim Active Goal Strip (if Will has active goals) */}
                {soul.modules?.will && activeGoals.length > 0 && (
                  <div className="surface-card flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-5 py-3 text-[13px]">
                    <div className="flex min-w-0 items-center gap-2">
                      <Compass className="size-4 shrink-0 text-[#c78d42] dark:text-[#e6c286]" />
                      <span className="shrink-0 font-medium text-muted-foreground">当前惦记：</span>
                      <span className="truncate font-medium text-foreground">{activeGoals[0].title}</span>
                      {activeGoals.length > 1 && <span className="shrink-0 text-[12px] text-faint">等 {activeGoals.length} 项</span>}
                    </div>
                    <button
                      type="button"
                      onClick={() => setTab("personality")}
                      className="inline-flex shrink-0 items-center gap-1 text-[12.5px] font-medium text-primary hover:underline"
                    >
                      查看全部目标<ArrowRight className="size-3.5" />
                    </button>
                  </div>
                )}

                {/* MAIN MEMORIES LIST (Immediately visible above the fold!) */}
                <section className="surface-card rounded-2xl border p-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <h2 className="text-[17px] font-semibold text-foreground">「{soul.name}」记住的事</h2>
                        <span className="rounded-full bg-muted px-2.5 py-0.5 text-[12px] font-medium tabular-nums text-muted-foreground">
                          共 {soulMemories.length} 条
                        </span>
                      </div>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {soul.modules?.forgetting
                          ? "随时间自然分出深浅；标注「私密心事」的内容在群聊里会自动隐藏。"
                          : "已关闭自然遗忘，所有记录都会始终保持清晰。"}
                      </p>
                    </div>
                    {soul.modules?.forgetting && (
                      <Button size="sm" variant="outline" className="h-8 text-[12px]" disabled={act.busy} onClick={() => void runDecay()}>
                        <RefreshCw className="size-3.5" />更新记忆深浅
                      </Button>
                    )}
                  </div>

                  {soul.modules?.forgetting && (
                    <div className="mt-4 flex flex-wrap gap-1.5 border-b pb-3.5">
                      <button
                        type="button"
                        onClick={() => setClarity("all")}
                        className={cn(
                          "rounded-full px-3.5 py-1 text-[12.5px] font-medium transition-colors",
                          clarity === "all" ? "bg-primary/12 text-primary" : "bg-muted/60 text-muted-foreground hover:text-foreground",
                        )}
                      >
                        全部 {soulMemories.length}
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
                              "inline-flex items-center gap-1.5 rounded-full px-3.5 py-1 text-[12.5px] font-medium transition-colors",
                              clarity === k ? "bg-primary/12 text-primary" : "bg-muted/60 text-muted-foreground hover:text-foreground",
                            )}
                          >
                            <Icon className={cn("size-3.5", meta.cls)} />
                            {meta.label} {clarityCounts[k]}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {filteredMemories.length === 0 ? (
                    <Empty title="还没有相关记录" className="mt-4">点击右上角「记一件事」，或切到「试聊」跟 TA 说两句。</Empty>
                  ) : (
                    <ul className="mt-2 flex flex-col divide-y">
                      {filteredMemories.slice(0, visible).map((m) => {
                        const st = clarityStateOf(m);
                        const meta = CLARITY_META[st];
                        const scope = memoryScopeBadge(m, overview.global_namespace_id);
                        const pct = Math.round((m.pinned ? 1 : m.activation ?? 1) * 100);
                        return (
                          <li key={m.id} className={cn("flex flex-wrap items-start justify-between gap-4 py-4", soul.modules?.forgetting && st === "dormant" && "opacity-75")}>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <Tag color={scope.color}>{scope.label}</Tag>
                                {soul.modules?.forgetting && (
                                  <span className={cn("text-[12px] font-medium", meta.cls)}>
                                    {meta.label} {pct}%
                                  </span>
                                )}
                                {m.emotion_tag && soul.modules?.affect && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-[#fbeee2] px-2 py-0.5 text-[11.5px] font-medium text-[#8c471b] dark:bg-[#e6c286]/15 dark:text-[#e6c286]">
                                    <Heart className="size-3" />{m.emotion_tag}
                                  </span>
                                )}
                                {m.locked ? <Lock className="size-3.5 text-faint" /> : null}
                              </div>
                              <button onClick={() => setPeek(m.id)} className="mt-2 text-left text-[15.5px] leading-relaxed text-foreground hover:text-primary">
                                {m.content}
                              </button>
                              <div className="mt-1.5 flex flex-wrap gap-2 text-[12px] text-faint">
                                <span>{kindLabel(m.kind)}</span>·<span>来自 {m.source_channel || platformLabel(m.source_platform)}</span>·<span>{fmtTime(memDate(m), false)}</span>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5 pt-1">
                              {soul.modules?.forgetting && (st === "fading" || st === "dormant") && (
                                <Button size="sm" variant="outline" className="h-8 text-[12px]" disabled={act.busy} onClick={() => void wakeMemory(m)}>
                                  <RotateCcw className="size-3.5" />{st === "dormant" ? "唤醒" : "加深"}
                                </Button>
                              )}
                              <Button size="sm" variant="ghost" className="h-8 text-[12px] text-muted-foreground" onClick={() => setPeek(m.id)}>查看</Button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  {visible < filteredMemories.length && <Button size="sm" variant="link" onClick={() => setVisible(visible + 80)}>
                    继续查看 · 还有 {filteredMemories.length - visible} 条
                  </Button>}
                </section>
              </>
            )}

            {/* ================= TAB 2: PLAYGROUND ================= */}
            {tab === "playground" && <Playground key={soul.id} soul={soul}/>}

            {/* ================= TAB 3: PERSONALITY, GOALS & CHANNELS ================= */}
            {tab === "personality" && hasPersonalityModules && (
              <div id="partner-personality" className="flex flex-col gap-5">
                {(soul.modules?.values_self || soul.modules?.will) && (
                  <div className={cn("grid gap-5", soul.modules?.values_self && soul.modules?.will ? "lg:grid-cols-2" : "")}>
                    {soul.modules?.values_self && (
                      <section className="surface-card rounded-2xl border p-5">
                        <div className="flex items-center justify-between gap-2">
                          <h2 className="flex items-center gap-2 text-[16.5px] font-semibold">
                            <ShieldCheck className="size-4 text-primary" />自我认知与坚守原则
                          </h2>
                          <Button size="sm" variant="ghost" className="h-8 text-[12.5px]" onClick={() => setEditingIdentity((v) => !v)}>
                            {editingIdentity ? "完成" : "编辑介绍"}
                          </Button>
                        </div>

                        {editingIdentity ? (
                          <div className="mt-3 flex flex-col gap-2">
                            <textarea
                              rows={3}
                              value={narrativeDraft}
                              onChange={(e) => setNarrativeDraft(e.target.value)}
                              placeholder="我是谁、我用什么方式陪伴或协助你……"
                              className="w-full rounded-xl border bg-muted/30 px-3 py-2 text-[13.5px] outline-none focus:border-primary"
                            />
                            <div className="flex justify-end">
                              <Button size="sm" className="h-8 text-[12.5px]" onClick={() => void saveIdentity()}>保存介绍</Button>
                            </div>
                          </div>
                        ) : (
                          <p className="mt-2.5 text-[13.5px] leading-relaxed text-muted-foreground">
                            {soul.self_narrative || "尚未填写自我认知介绍。"}
                          </p>
                        )}

                        <div className="mt-4 border-t pt-3.5">
                          <div className="text-[12.5px] font-medium text-faint">始终遵守的底线原则</div>
                          <ul className="mt-2 flex flex-col gap-2">
                            {(soul.core_values || []).map((v, idx) => (
                              <li key={v.id} className="flex items-center justify-between gap-2 rounded-xl bg-muted/55 px-3.5 py-2 text-[13px]">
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
                            className="mt-3 flex gap-2"
                          >
                            <Input
                              className="h-9 bg-card text-[13px]"
                              placeholder="添加一条原则（如：回答保持简练克制）"
                              value={newRule}
                              onChange={(e) => setNewRule(e.target.value)}
                            />
                            <Button size="sm" type="submit" variant="outline" className="h-9 shrink-0" disabled={!newRule.trim()}>
                              <Plus className="size-3.5" />添加
                            </Button>
                          </form>
                        </div>
                      </section>
                    )}

                    {soul.modules?.will && (
                      <section className="surface-card rounded-2xl border p-5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h2 className="flex items-center gap-2 text-[16.5px] font-semibold">
                            <Compass className="size-4 text-[#c78d42] dark:text-[#e6c286]" />TA 的目标与主动习惯
                          </h2>
                          <div className="flex items-center gap-2">
                            <Select value={soul.will?.autonomy ?? "suggest"} onValueChange={(v) => void setWillAutonomy(v as "passive" | "suggest" | "proactive")}>
                              <SelectTrigger className="h-8 min-w-[164px] bg-card text-[12.5px]"><SelectValue /></SelectTrigger>
                              <SelectContent>
                                <SelectItem value="passive">被动（仅回应）</SelectItem>
                                <SelectItem value="suggest">适时建议（默认）</SelectItem>
                                <SelectItem value="proactive">主动推进</SelectItem>
                              </SelectContent>
                            </Select>
                            <Button size="sm" variant="outline" className="h-8 text-[12.5px]" onClick={() => setAddingGoal((v) => !v)}>
                              <Plus className="size-3.5" />新目标
                            </Button>
                          </div>
                        </div>
                        <p className="mt-1.5 text-[13px] text-muted-foreground">
                          设定的长期目标、主动习惯和偏好会按选择的自主度自然融入对话。
                        </p>

                        {addingGoal && (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void createGoal();
                            }}
                            className="mt-3 flex flex-col gap-2.5 rounded-xl border bg-muted/40 p-3"
                          >
                            <div className="flex gap-2">
                              <Select value={goalForm.kind} onValueChange={(v) => setGoalForm({ ...goalForm, kind: v as "goal" | "intention" | "preference" })}>
                                <SelectTrigger className="h-9 min-w-[120px] bg-card text-[12.5px]"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="goal">长期目标</SelectItem>
                                  <SelectItem value="intention">主动习惯</SelectItem>
                                  <SelectItem value="preference">稳定偏好</SelectItem>
                                </SelectContent>
                              </Select>
                              <Input
                                className="h-9 flex-1 bg-card text-[13px]"
                                placeholder="例如：陪用户完成本周论文初稿"
                                value={goalForm.title}
                                onChange={(e) => setGoalForm({ ...goalForm, title: e.target.value })}
                                required
                              />
                            </div>
                            <div className="flex gap-2">
                              <Input
                                className="h-9 flex-1 bg-card text-[12.5px]"
                                placeholder="补充说明（可选）"
                                value={goalForm.detail}
                                onChange={(e) => setGoalForm({ ...goalForm, detail: e.target.value })}
                              />
                              <Button size="sm" type="submit" className="h-9" disabled={!goalForm.title.trim()}>保存</Button>
                            </div>
                          </form>
                        )}

                        <ul className="mt-3 flex flex-col divide-y">
                          {(soul.will?.goals || []).length === 0 ? (
                            <p className="py-5 text-center text-[13px] text-faint">还没有目标或习惯；点击右上角添加。</p>
                          ) : (
                            (soul.will?.goals || []).map((g) => (
                              <li key={g.id} className="flex items-center justify-between gap-2 py-3">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <button
                                    type="button"
                                    onClick={() => void toggleGoalStatus(g)}
                                    className={cn("shrink-0", g.status === "completed" ? "text-primary" : "text-muted-foreground hover:text-primary")}
                                    title={g.status === "completed" ? "标记为进行中" : "标记已完成"}
                                  >
                                    <CheckCircle2 className="size-4.5" />
                                  </button>
                                  <div className="min-w-0">
                                    <div className={cn("truncate text-[14px]", g.status === "completed" && "line-through text-faint")}>
                                      <span className="mr-2 rounded bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary">
                                        {g.kind === "goal" ? "目标" : g.kind === "intention" ? "习惯" : "偏好"}
                                      </span>
                                      {g.title}
                                    </div>
                                    {g.detail && <div className="truncate text-[12px] text-faint">{g.detail}</div>}
                                  </div>
                                </div>
                                <button type="button" onClick={() => void deleteGoal(g.id)} className="text-faint hover:text-destructive" title="删除">
                                  <Trash2 className="size-4" />
                                </button>
                              </li>
                            ))
                          )}
                        </ul>
                      </section>
                    )}
                  </div>
                )}

                {/* Connected Chat Locations (Channels) */}
                <section id="partner-channels" className="surface-card rounded-2xl border p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="flex items-center gap-2 text-[16.5px] font-semibold">
                        <Radio className="size-4 text-primary" />已连接的聊天位置（{soul.channels.length}）
                      </h2>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        同一个伙伴在不同 QQ 群或客户端之间自动共用记忆，并在群聊时自动隐藏私密内容。
                      </p>
                    </div>
                    <Button size="sm" variant="outline" className="h-8 text-[12.5px]" onClick={() => setAddingChannel((v) => !v)}>
                      <Plus className="size-3.5" />绑定新位置
                    </Button>
                  </div>

                  <div className="mt-3.5 flex flex-wrap gap-2">
                    {soul.channels.length === 0 ? (
                      <span className="text-[13px] text-faint">暂未绑定外部聊天位置。</span>
                    ) : (
                      soul.channels.map((c) => {
                        const pLabel = platformLabel(c.platform);
                        const showPlat = !c.label.toLowerCase().startsWith(pLabel.toLowerCase());
                        return (
                          <span key={c.id} className="inline-flex items-center gap-2 rounded-full border bg-muted/45 py-1.5 pl-2.5 pr-2.5 text-[12.5px]">
                            <Tag color={c.audience === "dm" ? "blue" : "green"}>{AUDIENCE_LABEL[c.audience ?? "dm"]}</Tag>
                            {showPlat && <span className="text-[11.5px] text-muted-foreground">{pLabel}</span>}
                            <span className="font-medium text-foreground">{c.label}</span>
                            <button
                              type="button"
                              aria-label={`移除 ${c.label}`}
                              onClick={() => void unbindChannel(c.id, c.label)}
                              className="rounded-full p-0.5 text-faint hover:bg-muted hover:text-destructive"
                            >
                              <X className="size-3.5" />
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
                      className="mt-4 grid gap-2.5 rounded-xl border bg-muted/40 p-3 sm:grid-cols-[136px_124px_1fr_1fr_auto]"
                    >
                      <Select value={chForm.platform} onValueChange={(v) => setChForm({ ...chForm, platform: v })}>
                        <SelectTrigger className="h-9 bg-card text-[12.5px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="qq">QQ</SelectItem>
                          <SelectItem value="wechat">微信</SelectItem>
                          <SelectItem value="sillytavern">SillyTavern</SelectItem>
                          <SelectItem value="dsh">DeepSeek Harness</SelectItem>
                          <SelectItem value="astrbot">AstrBot</SelectItem>
                          <SelectItem value="claude-code">Claude Code</SelectItem>
                          <SelectItem value="mcp">MCP</SelectItem>
                        </SelectContent>
                      </Select>
                      <Select value={chForm.audience} onValueChange={(v) => setChForm({ ...chForm, audience: v as Audience })}>
                        <SelectTrigger className="h-9 bg-card text-[12.5px]"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value="dm">私聊</SelectItem>
                          <SelectItem value="group">群聊</SelectItem>
                          <SelectItem value="public">公开场合</SelectItem>
                        </SelectContent>
                      </Select>
                      <Input
                        className="h-9 bg-card font-mono text-[12.5px]"
                        placeholder="渠道标识（如 group:102488）"
                        value={chForm.channel_key}
                        onChange={(e) => setChForm({ ...chForm, channel_key: e.target.value })}
                        required
                      />
                      <Input
                        className="h-9 bg-card text-[12.5px]"
                        placeholder="好记的名称"
                        value={chForm.label}
                        onChange={(e) => setChForm({ ...chForm, label: e.target.value })}
                      />
                      <Button size="sm" type="submit" className="h-9" disabled={act.busy || !chForm.channel_key.trim()}>
                        <Check className="size-3.5" />绑定
                      </Button>
                    </form>
                  )}
                </section>

                {soul.soul_type === "character" && soul.modules?.persona_facets && (
                  <section className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-2xl border px-5 py-4">
                    <div>
                      <div className="text-[15px] font-semibold">完整角色设定与世界观档案</div>
                      <div className="text-[13px] text-muted-foreground">查看或编辑 SillyTavern 角色卡字段、对话示例与版本历史。</div>
                    </div>
                    <Button variant="outline" size="sm" onClick={() => go(`characters/${soul.id}`)}>
                      编辑完整人格与角色卡<ArrowUpRight className="size-4" />
                    </Button>
                  </section>
                )}
              </div>
            )}

            {/* ================= TAB 4: FEATURES, MODULES & BACKUP ================= */}
            {tab === "settings" && (
              <div id="partner-settings" className="flex flex-col gap-5">
                {/* 5 Presets + Per-Module Switches */}
                <section className="surface-card rounded-2xl border p-5">
                  <h2 className="text-[17px] font-semibold">选择使用方式与开关功能</h2>
                  <p className="mt-0.5 text-[13px] text-muted-foreground">
                    你可以按需选择预设方案，或单独开关某个功能；关闭的功能不会在界面打扰你，也不会占用大模型费用。
                  </p>

                  <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {moduleSpecs.presets.map((p) => {
                      const active = soul.preset === p.id;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => void switchPreset(p.id)}
                          className={cn(
                            "rounded-xl border p-3.5 text-left transition-colors",
                            active ? "border-primary bg-primary/10" : "hover:border-foreground/25 hover:bg-muted/40",
                          )}
                        >
                          <div className="flex items-center justify-between text-[14px] font-semibold">
                            <span>{p.label}</span>
                            {active && <Check className="size-4 text-primary" />}
                          </div>
                          <div className="mt-1 text-[12px] leading-snug text-muted-foreground">{p.tagline}</div>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-5 divide-y rounded-xl border px-4">
                    {moduleSpecs.modules.map((m) => {
                      const on = Boolean(soul.modules?.[m.id]);
                      return (
                        <div key={m.id} className="flex items-center justify-between gap-4 py-3.5">
                          <div>
                            <div className="flex flex-wrap items-center gap-2 text-[14.5px]">
                              <span className="font-medium text-foreground">{m.label}</span>
                              {m.depends_on.length > 0 && (
                                <span className="text-[12px] text-faint">需要开启: {m.depends_on.join("、")}</span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[12.5px] text-muted-foreground">{m.description}</div>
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

                <div id="partner-package"><SoulPackage key={soul.id} id={soul.id} name={soul.name} upload={() => importInputRef.current?.click()} /></div>

                {/* Always-on Trust Banner */}
                <section className="rounded-2xl border border-[#156358]/20 bg-[#e0f3ee]/55 p-5 dark:border-[#7fd6ca]/20 dark:bg-[#7fd6ca]/8">
                  <div className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
                    <ShieldCheck className="size-4.5 text-primary" />始终为你开启的安全保护
                  </div>
                  <div className="mt-3 grid gap-2.5 sm:grid-cols-2">
                    {moduleSpecs.infrastructure.map((inf) => (
                      <div key={inf.id} className="rounded-xl border bg-card px-4 py-3">
                        <div className="text-[13.5px] font-medium text-foreground">{inf.label}</div>
                        <div className="mt-0.5 text-[12.5px] text-muted-foreground">{inf.description}</div>
                      </div>
                    ))}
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
