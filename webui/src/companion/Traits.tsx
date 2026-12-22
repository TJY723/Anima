import { ChevronRight, Pencil } from "lucide-react";
import type { SoulProfile } from "../api";
import { platformLabel } from "../labels";
import { profileParts } from "../lib/soulHome";
import { Block } from "../bits";

const autonomy = { passive: "等你开口", suggest: "适时建议", proactive: "主动推进" };
const audience = { group: "群聊", dm: "私聊", public: "公开" };

export function Traits({ soul }: { soul: SoulProfile }) {
  const parts = profileParts(soul.modules);
  const goals = parts.will && soul.will.enabled ? soul.will.goals.filter(g => g.status === "active") : [];
  const rules = parts.identity ? soul.core_values : [];
  const personality = parts.voice && (soul.persona?.personality || soul.persona?.speaking_style);
  const places = new Map<string, number>();
  for (const channel of soul.channels) {
    const name = platformLabel(channel.platform) + audience[channel.audience ?? "dm"];
    places.set(name, (places.get(name) ?? 0) + 1);
  }
  const more = (n: number) => n > 2 && <small>还有 {n - 2} 项</small>;
  const base = "#/workbench/" + soul.id;
  return <>
    {!parts.simple && (parts.identity || parts.voice) && <Block title="TA 是怎样的"
      action={<a className="text-link" href={base + "/personality"}><Pencil/>修改</a>}>
      <dl className="traits">
        {personality && <div><dt>性格</dt><dd>{personality}</dd></div>}
        {parts.identity && <div><dt>原则</dt><dd>
          {rules.slice(0, 2).map(r => <p key={r.id}>{r.rule}</p>)}{more(rules.length)}
          {!rules.length && <span>还没有写下原则</span>}
        </dd></div>}
        {parts.will && soul.will.enabled && <div><dt>惦记着</dt><dd>
          {goals.slice(0, 2).map(g => <p key={g.id}>{g.title}</p>)}{more(goals.length)}
          {!goals.length && <span>还没有目标</span>}
          <small>{autonomy[soul.will.autonomy]}</small>
        </dd></div>}
      </dl>
    </Block>}
    <Block title="在哪里聊天" action={<a className="text-link" href={base + "/channels"}>管理<ChevronRight/></a>}>
      <p className="prose-line">{[...places].map(([name, n]) => n > 1 ? name + " × " + n : name).join("、") || "还没有绑定聊天位置，可以先在「试聊」里说几句。"}</p>
      {parts.simple && <p className="prose-line">{soul.share_global ? "可以读取「关于我」。" : "看不到「关于我」。"}</p>}
    </Block>
  </>;
}
