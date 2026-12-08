import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { Agent, Character, Memory, Namespace } from "../api";
import { memYear, toDots } from "../labels";

/* Anima Soul Field model:
   - Centre: "Anima" (your living core soul — global about-me memories breathe around it)
   - Character Vessels: warm translucent pearl cocoons (memories about you + character's own lore)
   - Tool / Agent Vessels: crystalline lantern wisps (what each tool/plugin remembers about you) */
export type SoulKind = "soul" | "char" | "agent" | "mem";
export type Group = "关于我" | "角色对我的记忆" | "角色设定" | "工具对我的记忆";
export type SoulNode = {
  id: string; kind: SoulKind; label: string; r: number; color: string; hub: string;
  m?: Memory; c?: Character; a?: Agent; group?: Group; year?: number; imp: number; pinned: boolean;
  x: number; y: number; s: number; sleeping: boolean; recent: boolean; d: number;
};
export type SoulLink = { a: string; b: string; kind: "own" | "rel" | "vessel" | "grant" };
export type SoulField = { nodes: SoulNode[]; links: SoulLink[]; byId: Map<string, SoulNode>; adj: Map<string, Set<string>> };

export const GCOL: Record<Group, string> = {
  关于我: "#88ddd1",
  角色对我的记忆: "#e2b2c8",
  角色设定: "#9ebeff",
  工具对我的记忆: "#a9d6b2",
};
export const GDESC: Record<Group, string> = {
  关于我: "所有授权容器共同感知的现实自我",
  角色对我的记忆: "某个角色与你之间的专属脉络与约定",
  角色设定: "角色自身的灵魂底色与背景，不混入现实",
  工具对我的记忆: "某个插件、Agent 或应用沉淀的你的偏好",
};

const INK: Record<string, string> = {
  "#88ddd1": "#1d6f72", "#e2b2c8": "#9d466d", "#9ebeff": "#2f5db3", "#a9d6b2": "#2a7550", "#ffffff": "#191b22",
  "#d8a4b8": "#a1496e", "#8fc7b2": "#257862", "#e2b47c": "#9c621b", "#aaa4ea": "#5249b8", "#7fc2d9": "#1c7591", "#e39b8f": "#aa4739",
  "#7fd6ca": "#1b6e6d", "#9dbbff": "#2a5ab3", "#b8d6a8": "#337544", "#c5b3f2": "#5948b5", "#e6c286": "#9c681c",
};
export const tone = (hex: string, dark: boolean) => (dark ? hex : INK[hex.toLowerCase()] ?? hex);

export const groupOf = (kind: string): Group =>
  kind === "global"
    ? "关于我"
    : kind === "character"
      ? "角色对我的记忆"
      : kind === "character_self"
        ? "角色设定"
        : "工具对我的记忆";

export const memR = (imp: number) => 2.4 + imp * 0.9;

function lcg(seed = 13) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

const layoutCache = new Map<string, Map<string, [number, number]>>();
function layout(nodes: SoulNode[], links: SoulLink[]) {
  const key = nodes.map((n) => n.id).join(",") + "|" + links.length;
  const hit = layoutCache.get(key); if (hit) return hit;
  const rnd = lcg(19);
  const hubs = nodes.filter((n) => n.kind === "char" || n.kind === "agent");
  const hubAngle = new Map(hubs.map((n, i) => [n.id, -0.45 + (i * Math.PI * 2) / Math.max(1, hubs.length)]));
  const sim = nodes.map((n) => {
    const a = hubAngle.get(n.kind === "mem" ? n.hub : n.id) ?? rnd() * 6.28;
    const base = n.kind === "soul" ? 0 : n.kind !== "mem" ? 230 : n.hub === "soul" ? 56 : 255;
    return {
      id: n.id, kind: n.kind, r: n.r, imp: n.imp,
      x: Math.cos(a) * base + (rnd() - 0.5) * 52,
      y: Math.sin(a) * base + (rnd() - 0.5) * 52,
      ...(n.kind === "soul" ? { fx: 0, fy: 0 } : {}),
    };
  });
  const L = links.map((l) => ({ source: l.a, target: l.b, kind: l.kind }));
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const s = forceSimulation(sim as any).randomSource(lcg(5))
    .force("link", forceLink(L as any).id((d: any) => d.id)
      .distance((l: any) => (l.kind === "vessel" ? 195 : l.kind === "grant" ? 215 : l.kind === "own" ? 36 + (6 - l.target.imp) * 7 : 44))
      .strength((l: any) => (l.kind === "rel" ? 0.08 : l.kind === "grant" ? 0.02 : l.kind === "own" ? 0.85 : 0.95)))
    .force("charge", forceManyBody().strength((d: any) => (d.kind === "mem" ? -28 : -290)).distanceMax(290))
    .force("collide", forceCollide((d: any) => d.r + (d.kind === "mem" ? 5 : 28)))
    .force("x", forceX(0).strength(0.025)).force("y", forceY(0).strength(0.05))
    .stop();
  const ticks = nodes.length > 1500 ? 150 : 400;
  for (let i = 0; i < ticks; i++) s.tick();
  const out = new Map<string, [number, number]>(sim.map((n: any) => [n.id, [n.x, n.y]]));
  layoutCache.set(key, out); return out;
}

export function buildSoulField(
  mems: Memory[],
  chars: Character[],
  agents: Agent[],
  namespaces: Namespace[],
  charColor: (id: string) => string,
  agentColor: (id: string) => string,
): SoulField {
  const nodes: SoulNode[] = [];
  const links: SoulLink[] = [];
  const base = { x: 0, y: 0, s: 1, sleeping: false, recent: false, d: 0, imp: 3, pinned: false };
  const nsById = new Map(namespaces.map((n) => [n.id, n]));
  const charIds = new Set(chars.map((c) => c.id));
  const agentIds = new Set(agents.map((a) => a.id));
  const hubOfNs = (nsId: string) => {
    const o = nsById.get(nsId)?.owner_principal_id;
    if (o && charIds.has(o)) return "char:" + o;
    if (o && agentIds.has(o)) return "agent:" + o;
    return "soul";
  };

  nodes.push({ ...base, id: "soul", kind: "soul", label: "Anima · 关于我", r: 22, color: "#7fd6ca", hub: "soul" });
  for (const c of chars) {
    nodes.push({ ...base, id: "char:" + c.id, kind: "char", label: c.name, r: 17, color: charColor(c.id), hub: "char:" + c.id, c });
    links.push({ a: "soul", b: "char:" + c.id, kind: "vessel" });
  }
  for (const a of agents) {
    nodes.push({ ...base, id: "agent:" + a.id, kind: "agent", label: a.name, r: 15, color: agentColor(a.id), hub: "agent:" + a.id, a });
    links.push({ a: "soul", b: "agent:" + a.id, kind: a.share_global ? "vessel" : "grant" });
  }
  const ids = new Set(mems.map((m) => m.id));
  for (const m of mems) {
    const ns = nsById.get(m.namespace_id);
    const group = groupOf(ns?.kind ?? m.namespace_kind ?? "");
    const imp = toDots(m.importance);
    const hub = hubOfNs(m.namespace_id);
    nodes.push({
      ...base, id: m.id, kind: "mem", label: m.content, r: memR(imp), color: GCOL[group], hub, m, group, imp,
      pinned: !!m.pinned, year: memYear(m), s: Math.max(0.2, Math.min(1, m.activation ?? 1)), sleeping: m.temporal === "expired",
    });
    links.push({ a: hub, b: m.id, kind: "own" });
  }
  for (const m of mems) {
    const sup = (m as Memory & { supersedes_id?: string | null }).supersedes_id;
    if (sup && ids.has(sup)) links.push({ a: m.id, b: sup, kind: "rel" });
  }
  const pos = layout(nodes, links);
  let far = 1;
  for (const n of nodes) { const p = pos.get(n.id)!; n.x = p[0]; n.y = p[1]; far = Math.max(far, Math.hypot(n.x, n.y)); }
  for (const n of nodes) n.d = n.kind === "soul" ? 0 : n.kind !== "mem" ? 0.1 : Math.hypot(n.x, n.y) / far;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set<string>()]));
  for (const l of links) { adj.get(l.a)!.add(l.b); adj.get(l.b)!.add(l.a); }
  return { nodes, links, byId, adj };
}
