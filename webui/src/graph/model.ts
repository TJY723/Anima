import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from "d3-force";
import type { Character, Memory, Namespace } from "../api";
import { memYear, toDots } from "../labels";

/* The memory universe, built only from what the server returned: you at the centre, each character as a
   heavy hub, memories orbiting the owner of the space they live in.
   size = importance · brightness = activation · dashed ring = expired · white core = pinned (常驻). */
export type GKind = "you" | "char" | "mem";
export type Group = "公用" | "角色专属" | "角色设定" | "其他";
export type GNode = {
  id: string; kind: GKind; label: string; r: number; color: string; hub: string;
  m?: Memory; c?: Character; group?: Group; year?: number; imp: number; pinned: boolean;
  x: number; y: number; s: number; sleeping: boolean; recent: boolean; d: number;
};
export type GLink = { a: string; b: string; kind: "own" | "rel" | "char" | "grant" };
export type Graph = { nodes: GNode[]; links: GLink[]; byId: Map<string, GNode>; adj: Map<string, Set<string>> };

export const GCOL: Record<Group, string> = { 公用: "#dfe7f2", 角色专属: "#6aa5ff", 角色设定: "#4fd1c0", 其他: "#c9b98f" };
export const GDESC: Record<Group, string> = { 公用: "关于现实中的你", 角色专属: "你和某个角色之间的事", 角色设定: "角色自己的设定", 其他: "项目或会话空间" };
export const KB_COL = "#9fb0c8";

/* the same colours as ink on the silver-white sky: darker, so small points stay visible on a light ground */
const INK: Record<string, string> = {
  "#dfe7f2": "#3b4a60", "#6aa5ff": "#2a66cc", "#4fd1c0": "#11877a", "#c9b98f": "#8a7440", "#9fb0c8": "#66758c", "#ffffff": "#141a24",
  "#d8a4b8": "#a94d72", "#8fc7b2": "#2b8463", "#e2b47c": "#a8691c", "#aaa4ea": "#5c53c4", "#7fc2d9": "#1f7f9e", "#e39b8f": "#b4493a",
};
export const tone = (hex: string, dark: boolean) => (dark ? hex : INK[hex.toLowerCase()] ?? hex);

export const groupOf = (kind: string): Group => (kind === "global" ? "公用" : kind === "character" ? "角色专属" : kind === "character_self" ? "角色设定" : "其他");
export const memR = (imp: number) => 2.2 + imp * 0.9;

function lcg(seed = 7) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }

/* Layout depends only on which nodes exist and how they connect, so it is computed once and reused. */
const layoutCache = new Map<string, Map<string, [number, number]>>();
function layout(nodes: GNode[], links: GLink[]) {
  const key = nodes.map((n) => n.id).join(",") + "|" + links.length;
  const hit = layoutCache.get(key); if (hit) return hit;
  const rnd = lcg(11);
  const hubs = nodes.filter((n) => n.kind === "char");
  const hubAngle = new Map(hubs.map((n, i) => [n.id, -0.35 + (i * Math.PI * 2) / Math.max(1, hubs.length)]));
  const sim = nodes.map((n) => {
    const a = hubAngle.get(n.kind === "mem" ? n.hub : n.id) ?? rnd() * 6.28;
    const base = n.kind === "you" ? 0 : n.kind === "char" ? 230 : n.hub === "you" ? 40 : 250;
    return { id: n.id, kind: n.kind, r: n.r, imp: n.imp, x: Math.cos(a) * base + (rnd() - 0.5) * 60, y: Math.sin(a) * base + (rnd() - 0.5) * 60, ...(n.kind === "you" ? { fx: 0, fy: 0 } : {}) };
  });
  const L = links.map((l) => ({ source: l.a, target: l.b, kind: l.kind }));
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const s = forceSimulation(sim as any).randomSource(lcg(3))
    .force("link", forceLink(L as any).id((d: any) => d.id)
      .distance((l: any) => (l.kind === "char" ? 175 : l.kind === "grant" ? 200 : l.kind === "own" ? 26 + (6 - l.target.imp) * 7 : 40))
      .strength((l: any) => (l.kind === "rel" ? 0.08 : l.kind === "grant" ? 0.02 : l.kind === "own" ? 0.9 : 1)))
    .force("charge", forceManyBody().strength((d: any) => (d.kind === "mem" ? -26 : -260)).distanceMax(260))
    .force("collide", forceCollide((d: any) => d.r + (d.kind === "mem" ? 3.5 : 22)))
    .force("x", forceX(0).strength(0.03)).force("y", forceY(0).strength(0.06))
    .stop();
  const ticks = nodes.length > 1500 ? 160 : 420;
  for (let i = 0; i < ticks; i++) s.tick();
  const out = new Map<string, [number, number]>(sim.map((n: any) => [n.id, [n.x, n.y]]));
  layoutCache.set(key, out); return out;
}

export function buildGraph(mems: Memory[], chars: Character[], namespaces: Namespace[], charColor: (id: string) => string): Graph {
  const nodes: GNode[] = [];
  const links: GLink[] = [];
  const base = { x: 0, y: 0, s: 1, sleeping: false, recent: false, d: 0, imp: 3, pinned: false };
  const nsById = new Map(namespaces.map((n) => [n.id, n]));
  const charIds = new Set(chars.map((c) => c.id));
  const hubOfNs = (nsId: string) => { const o = nsById.get(nsId)?.owner_principal_id; return o && charIds.has(o) ? "char:" + o : "you"; };

  nodes.push({ ...base, id: "you", kind: "you", label: "你", r: 9, color: "#ffffff", hub: "you" });
  for (const c of chars) {
    nodes.push({ ...base, id: "char:" + c.id, kind: "char", label: c.name, r: 17, color: charColor(c.id), hub: "char:" + c.id, c });
    links.push({ a: "you", b: "char:" + c.id, kind: "char" });
  }
  /* a dashed line from a character to the hub of each other space it has been allowed to read */
  for (const c of chars) {
    const seen = new Set<string>();
    for (const g of c.grants ?? []) {
      if (!g.can_read) continue;
      const hub = hubOfNs(g.namespace_id);
      if (hub === "char:" + c.id || hub === "you" || seen.has(hub)) continue;
      seen.add(hub); links.push({ a: "char:" + c.id, b: hub, kind: "grant" });
    }
  }
  const ids = new Set(mems.map((m) => m.id));
  for (const m of mems) {
    const ns = nsById.get(m.namespace_id);
    const group = groupOf(ns?.kind ?? m.namespace_kind ?? "");
    const imp = toDots(m.importance);
    const hub = hubOfNs(m.namespace_id);
    nodes.push({ ...base, id: m.id, kind: "mem", label: m.content, r: memR(imp), color: GCOL[group], hub, m, group, imp,
      pinned: !!m.pinned, year: memYear(m), s: Math.max(0.15, Math.min(1, m.activation ?? 1)), sleeping: m.temporal === "expired" });
    links.push({ a: hub, b: m.id, kind: "own" });
  }
  /* the only memory-to-memory relation the server records today: one memory replacing another */
  for (const m of mems) {
    const sup = (m as Memory & { supersedes_id?: string | null }).supersedes_id;
    if (sup && ids.has(sup)) links.push({ a: m.id, b: sup, kind: "rel" });
  }
  const pos = layout(nodes, links);
  let far = 1;
  for (const n of nodes) { const p = pos.get(n.id)!; n.x = p[0]; n.y = p[1]; far = Math.max(far, Math.hypot(n.x, n.y)); }
  for (const n of nodes) n.d = n.kind === "you" ? 0 : n.kind === "char" ? 0.08 : Math.hypot(n.x, n.y) / far;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, Set<string>>(nodes.map((n) => [n.id, new Set<string>()]));
  for (const l of links) { adj.get(l.a)!.add(l.b); adj.get(l.b)!.add(l.a); }
  return { nodes, links, byId, adj };
}
