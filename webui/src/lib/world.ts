export type Cast = { id: string; name: string };
export type Line = { seq: number; soul_id: string; text: string; at: string };
export type WorldNote = { id: string; soul_id: string; text: string };
export type SceneRow = {
  id: string; topic: string; title: string; origin: "auto" | "manual"; state: "live" | "done" | "cut";
  model: string; started_at: string; ended_at: string | null; lines: number; preview: string | null; cast: Cast[];
};
export type Scene = SceneRow & { talk: Line[]; memories: WorldNote[] };
export type View = { id: string; name: string; text: string; at: string };
export type Resident = Cast & { memories: number; views: View[] };
export type WorldSettings = { enabled: boolean; members: string[]; daily: number; idle_minutes: number };
export type World = {
  settings: WorldSettings; model: { provider_name: string; model: string } | null; notice: string; today: number;
  people: Resident[]; scenes: SceneRow[]; more: boolean; live: Scene | null;
};
export type OwnWorld = Cast & {
  views: View[]; more: boolean;
  items: { id: string; scene_id: string; text: string; at: string; title: string; with: string[] }[];
};

/* The planet is a wide ellipse. Everyone stands on its edge, evenly spread. Units are percent of the stage. */
export const PLANET = { cx: 50, rx: 62, top: 60, ry: 46 };
export function stand(index: number, count: number) {
  const reach = Math.min(40, 9 + count * 6);
  const x = count < 2 ? 50 : 50 - reach + (2 * reach * index) / (count - 1);
  const k = (x - PLANET.cx) / PLANET.rx;
  return { x, y: PLANET.top + PLANET.ry * (1 - Math.sqrt(1 - k * k)) };
}

/* Those who live here come first, then everybody else who could move in. */
export function residents(world: World, limit = 8) {
  const home = new Set(world.settings.members);
  return [...world.people].sort((a, b) => Number(home.has(b.id)) - Number(home.has(a.id))).slice(0, limit)
    .map(p => ({ ...p, home: home.has(p.id) || !home.size }));
}

export const sceneTitle = (s: Pick<SceneRow, "title" | "topic" | "preview">) =>
  s.title || s.topic || (s.preview ? s.preview.slice(0, 18) + (s.preview.length > 18 ? "…" : "") : "一次闲聊");
