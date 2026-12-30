import { useMemo, useState } from "react";
import { Brain, Check, ChevronRight, Plus, RotateCcw, ShieldCheck, X, Zap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { api, type Audience, type SoulProfile } from "../api";
import { Block, ErrorNote } from "../bits";
import { LookPicker } from "../components/LookPicker";
import { hangPortrait } from "../lib/avatar";
import type { Appearance } from "../lib/look";
import { clarityStateOf, platformLabel } from "../labels";
import SoulPackage from "../pages/SoulPackage";
import { useApp } from "../store";
import { useSoulFile, type Companion } from "./useCompanion";
import { asYou } from "../lib/personal";

const audiences: Record<Audience, string> = { dm: "私聊", group: "群聊", public: "公开场合" };
const modes = {
  eco: { label: "快速", hint: "只想起最相关的几条，回应快、用量少", Icon: Zap },
  deep: { label: "深度", hint: "翻找旧事、资料库和聊天原文，用量更多", Icon: Brain },
};

export default function Settings({ companion }: { companion: Companion }) {
  const { soul, path, busy, change } = companion;
  const { moduleSpecs } = useApp();
  const file = useSoulFile();
  const names = new Map(moduleSpecs.modules.map(m => [m.id, m.label]));
  // Four everyday plans make an even grid. The one for developers waits below.
  const [everyday, technical] = [false, true].map(app => moduleSpecs.presets.filter(p => (p.id === "app_backend") === app));
  const plans = (list: typeof everyday) => list.map(p => <button key={p.id} aria-pressed={soul.preset === p.id} disabled={busy}
    onClick={() => void change(() => api.patch<SoulProfile>(path + "/modules", { preset: p.id }), `已切换为「${p.label}」`)}>
    <strong>{p.label}{soul.preset === p.id && <Check/>}</strong><span>{p.tagline}</span>
  </button>);
  return <div className="split">
    <div>
      <Dress {...companion}/>
      <Block title="记忆与权限">
        <label className="switch-line"><span>可读「关于我」<small>让 TA 知道你写在「关于我」里的基本情况。关闭后立即看不到。</small></span>
          <Switch checked={soul.share_global} disabled={busy} onCheckedChange={share => void change(
            () => api.patch<SoulProfile>(path, { share_global: share }),
            share ? `已允许「${soul.name}」读取「关于我」` : `已收回「${soul.name}」对「关于我」的读取权`)}/>
        </label>
        <div className="choices pairs" role="group" aria-label="回忆方式">
          {(["eco", "deep"] as const).map(m => {
            const { label, hint, Icon } = modes[m];
            return <button key={m} aria-pressed={soul.default_mode === m} disabled={busy} onClick={() => {
              if (soul.default_mode !== m) void change(() => api.patch<SoulProfile>(path, { default_mode: m }), "默认使用" + label + "回忆");
            }}><strong><Icon/>{label}回忆</strong><span>{hint}</span></button>;
          })}
        </div>
      </Block>
      {soul.modules.forgetting && <Fading {...companion}/>}
      <Channels {...companion}/>
      <Block title="使用方式" hint="先选一种方案，再按需要单独开关。关闭的功能不会出现在页面上，也不产生模型费用。">
        <div className="choices pairs" role="group" aria-label="使用方案">{plans(everyday)}</div>
        <details className="more" open={soul.preset === "app_backend" || undefined}>
          <summary>单独开关功能和开发者接入</summary>
          <div className="choices" role="group" aria-label="开发者接入">{plans(technical)}</div>
          {moduleSpecs.modules.map(m => <label key={m.id} className="switch-line">
            <span>{m.label}<small>{m.description}{m.depends_on.length > 0 && "需要先开启" + m.depends_on.map(d => "「" + (names.get(d) ?? d) + "」").join("、") + "。"}</small></span>
            <Switch checked={!!soul.modules[m.id]} disabled={!m.toggleable || busy}
              onCheckedChange={on => void change(() => api.patch<SoulProfile>(path + "/modules", { modules: { [m.id]: on } }), (on ? "已开启" : "已关闭") + "「" + m.label + "」")}/>
          </label>)}
        </details>
      </Block>
    </div>
    <aside>
      <div id="partner-package"><SoulPackage key={soul.id} id={soul.id} name={soul.name} upload={file.pick}/></div>
      {file.field}<ErrorNote error={file.error}/>
      <Block title={<><ShieldCheck/>始终开启的保护</>}>
        <dl className="notes">
          {moduleSpecs.infrastructure.map(i => <div key={i.id}><dt>{i.label}</dt><dd>{i.description}</dd></div>)}
        </dl>
      </Block>
    </aside>
  </div>;
}

/* How the companion looks. A choice shows here at once and everywhere else as soon as it is saved. */
function Dress({ soul, path, busy, change }: Companion) {
  const [draft, wear] = useState<Partial<Appearance>>({});
  const value = { ...soul.appearance, ...draft };
  return <Block id="partner-look" title="TA 的样子">
    <LookPicker id={soul.id} name={soul.name} value={value} busy={busy} onChange={async next => {
      wear(d => ({ ...d, ...next }));
      await change(() => api.patch<SoulProfile>(path, { appearance: next }), "已换上新样子");
      wear({});
    }} onPicture={picture => void change(async () => {
      await (picture ? hangPortrait(soul.id, picture.portrait) : api.del(path + "/portrait"));
      return api.patch<SoulProfile>(path, { appearance: { avatar: picture?.avatar ?? null } });
    }, picture ? "已挂上新肖像" : "已移除肖像")}/>
  </Block>;
}

/* Clarity belongs to forgetting: how much is fresh, and what is about to slip away. */
function Fading({ soul, path, busy, change }: Companion) {
  const { mems, setPeek } = useApp();
  const counts = soul.memory_counts;
  const slipping = useMemo(() => {
    const own = new Set(soul.own_namespace_ids);
    return mems.filter(m => own.has(m.namespace_id) && ["fading", "dormant"].includes(clarityStateOf(m)))
      .sort((a, b) => (a.activation ?? 1) - (b.activation ?? 1));
  }, [mems, soul.own_namespace_ids]);
  const parts = [["pinned", "铭刻"], ["vivid", "鲜活"], ["fading", "淡化"], ["dormant", "沉睡"]] as const;
  return <Block title="自然遗忘" hint="久未提起的事会慢慢变淡，沉睡后平时不会想起，深度回忆时仍能找到。"
    action={<Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(
      () => api.post<{ scanned: number; decayed: number; newly_dormant: number }>(path + "/decay", {}),
      r => `已核对 ${r.scanned} 条记忆，${r.decayed} 条变淡，${r.newly_dormant} 条沉睡`)}><RotateCcw/>立即更新</Button>}>
    <div className="clarity">
      {parts.map(([key, label]) => <div key={key} data-state={key} style={{ flexGrow: counts[key] }}><b>{counts[key]}</b>{label}</div>)}
    </div>
    {slipping.length > 0 && <ul className="lines">
      {slipping.slice(0, 5).map(m => <li key={m.id}>
        <button className="line-link" onClick={() => setPeek(m.id)}>{asYou(m.content)}</button>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(
          () => api.post<{ activation: number }>("/memories/" + m.id + "/wake", {}),
          r => `已重新想起，清晰度 ${Math.round(r.activation * 100)}%`)}>重新想起</Button>
      </li>)}
    </ul>}
  </Block>;
}

const platforms = ["qq", "wechat", "sillytavern", "dsh", "astrbot", "claude-code", "mcp"];

function Channels({ soul, path, busy, change }: Companion) {
  const blank = { platform: "qq", channel_key: "", label: "", audience: "group" as Audience };
  const [draft, edit] = useState<typeof blank>();
  return <Block id="partner-channels" title="聊天位置" hint="同一个伙伴在不同群和应用里共用记忆。群聊和公开场合只使用允许分享的内容。"
    action={!draft && <Button size="sm" variant="ghost" onClick={() => edit(blank)}><Plus/>绑定位置</Button>}>
    {draft && <form className="panel-form" onSubmit={async e => {
      e.preventDefault();
      const key = draft.channel_key.trim();
      if (await change(() => api.post(path + "/channels", {
        ...draft, channel_key: key, label: draft.label.trim() || platformLabel(draft.platform) + " · " + key,
      }), "已绑定" + audiences[draft.audience])) edit(undefined);
    }}>
      <div className="inline-form">
        <Select value={draft.platform} onValueChange={platform => edit({ ...draft, platform })}>
          <SelectTrigger aria-label="应用" className="min-w-36 bg-card"><SelectValue/></SelectTrigger>
          <SelectContent>{platforms.map(p => <SelectItem key={p} value={p}>{platformLabel(p)}</SelectItem>)}</SelectContent>
        </Select>
        <Select value={draft.audience} onValueChange={v => edit({ ...draft, audience: v as Audience })}>
          <SelectTrigger aria-label="场合" className="min-w-28 bg-card"><SelectValue/></SelectTrigger>
          <SelectContent>{Object.entries(audiences).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
        </Select>
        <Input className="bg-card" aria-label="好记的名称" value={draft.label} onChange={e => edit({ ...draft, label: e.target.value })} placeholder="好记的名称"/>
      </div>
      <Input required className="bg-card" aria-label="群号或会话标识" value={draft.channel_key} onChange={e => edit({ ...draft, channel_key: e.target.value })} placeholder="群号或会话标识，例如 group:102488"/>
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => edit(undefined)}>取消</Button>
        <Button disabled={busy || !draft.channel_key.trim()}>绑定</Button>
      </div>
    </form>}
    {soul.channels.length > 0 ? <ul className="lines">
      {soul.channels.map(c => <li key={c.id}>
        <span>{c.label}<small>{platformLabel(c.platform)} · {audiences[c.audience ?? "dm"]}</small></span>
        <button className="quiet-icon" aria-label={"移除 " + c.label} disabled={busy}
          onClick={() => void change(() => api.del(path + "/channels/" + c.id), `已移除「${c.label}」`)}><X/></button>
      </li>)}
    </ul> : !draft && <p className="empty-line">还没有绑定。从 QQ、酒馆或其他应用聊天时，可以把那里和 TA 连起来。</p>}
    <a className="text-link" href="#/vessels">连接新的应用<ChevronRight/></a>
  </Block>;
}
