import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Agent, type Character, type Digest, type Memory, type ModuleSpecsResponse, type Namespace, type Overview, type SoulProfile } from "./api";

/* One place that holds what the server knows. Pages read from here and call reload() after a write,
   so every view (graph, lists, digests, counts) stays in step with the database. Nothing here is invented. */

export type Route =
  | { page: "home"; soulId?: string }
  | { page: "memories"; view: MemView; subject?: string }
  | { page: "knowledge" }
  | { page: "dream" }
  | { page: "characters" }
  | { page: "character"; id: string }
  | { page: "vessels" }
  | { page: "recall" }
  | { page: "timeline"; id?: string }
  | { page: "import" }
  | { page: "settings" }
  | { page: "missing"; path: string };
export type MemView = "owners" | "years" | "table";

function parse(): Route {
  const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
  const [p = "", a, b] = raw.split("/").map(decodeURIComponent);
  switch (p) {
    case "": case "home": case "soul": case "souls": case "graph":
      return { page: "home", soulId: a ? a.replace(/^(char|agent):/, "") : undefined };
    case "memories": {
      const view: MemView = a === "years" || a === "table" ? a : "owners";
      return { page: "memories", view, subject: b || (a && a !== "owners" && a !== "years" && a !== "table" ? a : undefined) };
    }
    case "dream": case "dreaming": return { page: "dream" };
    case "knowledge": case "kb": return { page: "knowledge" };
    case "characters": return a ? { page: "character", id: a } : { page: "characters" };
    case "vessels": case "connect": case "agents": return { page: "vessels" };
    case "recall": return { page: "recall" };
    case "timeline": return { page: "timeline", id: a };
    case "import": case "migrate": return { page: "import" };
    case "settings": case "models": return { page: "settings" };
    default: return { page: "missing", path: raw };
  }
}

const MEM_PAGE = 500;
async function loadAll() {
  const [overview, list, agents, souls, namespaces, digests, moduleSpecs] = await Promise.all([
    api.get<Overview>("/overview"),
    api.get<Character[]>("/characters"),
    api.get<Agent[]>("/agents"),
    api.get<SoulProfile[]>("/souls"),
    api.get<Namespace[]>("/namespaces"),
    api.get<Record<string, Digest>>("/digests"),
    api.get<ModuleSpecsResponse>("/modules/specs"),
  ]);
  const chars = await Promise.all(list.map((c) => api.get<Character>(`/characters/${c.id}`)));
  const mems: Memory[] = [];
  for (let offset = 0; ; offset += MEM_PAGE) {
    const page = await api.get<Memory[]>("/memories", { limit: MEM_PAGE, offset });
    mems.push(...page);
    if (page.length < MEM_PAGE || offset > 20000) break;
  }
  return { overview, chars, agents, souls, namespaces, digests, moduleSpecs, mems };
}

type Data = Awaited<ReturnType<typeof loadAll>>;

type Ctx = Data & {
  ready: boolean; error: string | null; reload: () => Promise<void>;
  route: Route; go: (path: string) => void;
  peek: string | null; setPeek: (id: string | null) => void;
  creating: boolean; setCreating: (v: boolean) => void;
  dark: boolean; setDark: (v: boolean) => void;
  cmd: boolean; setCmd: (v: boolean) => void;
  /* derived */
  nsById: Map<string, Namespace>;
  readersOf: (namespaceId: string) => { id: string; name: string }[];
  charColor: (id: string) => string;
  agentColor: (id: string) => string;
};

const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

/* each character & vessel keeps one serene soul colour everywhere */
export const CHAR_COLORS = ["#e2b2c8", "#88ddd1", "#e6c286", "#c5b3f2", "#7fc2d9", "#e39b8f"];
export const AGENT_COLORS = ["#7fd6ca", "#9ebeff", "#a9d6b2", "#c5b3f2", "#e6c286"];

const THEME_KEY = "anima.theme";
const initialDark = () => { try { return localStorage.getItem(THEME_KEY) === "dark"; } catch { return false; } };

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>({
    overview: null as unknown as Overview,
    chars: [],
    agents: [],
    souls: [],
    namespaces: [],
    digests: {},
    moduleSpecs: { infrastructure: [], modules: [], presets: [] },
    mems: [],
  });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parse);
  const [peek, setPeek] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [dark, setDarkState] = useState(initialDark);
  const [cmd, setCmd] = useState(false);

  const reload = useCallback(async () => {
    try { setData(await loadAll()); setError(null); setReady(true); }
    catch (e) { setError((e as Error).message); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  useEffect(() => {
    const f = () => { setRoute(parse()); setPeek(null); document.querySelector("main")?.scrollTo(0, 0); };
    addEventListener("hashchange", f); return () => removeEventListener("hashchange", f);
  }, []);
  useEffect(() => { document.documentElement.classList.toggle("dark", dark); }, [dark]);
  const setDark = (v: boolean) => { setDarkState(v); try { localStorage.setItem(THEME_KEY, v ? "dark" : "light"); } catch { /* ignore */ } };
  const go = (p: string) => { location.hash = "/" + p.replace(/^[#/]+/, ""); };

  const derived = useMemo(() => {
    const nsById = new Map(data.namespaces.map((n) => [n.id, n]));
    const color = new Map(data.chars.map((c, i) => [c.id, CHAR_COLORS[i % CHAR_COLORS.length]]));
    const aColor = new Map(data.agents.map((a, i) => [a.id, AGENT_COLORS[i % AGENT_COLORS.length]]));
    const readersOf = (namespaceId: string) => [
      ...data.chars.filter((c) => c.grants?.some((g) => g.namespace_id === namespaceId && g.can_read)).map((c) => ({ id: c.id, name: c.name })),
      ...data.agents.filter((a) => a.namespace_id === namespaceId || (namespaceId === data.overview?.global_namespace_id && a.share_global)).map((a) => ({ id: a.id, name: a.name })),
    ];
    return {
      nsById,
      readersOf,
      charColor: (id: string) => color.get(id) ?? "#9fb0c8",
      agentColor: (id: string) => aColor.get(id) ?? "#64c5b1",
    };
  }, [data]);

  return (
    <C.Provider value={{ ...data, ...derived, ready, error, reload, route, go, peek, setPeek, creating, setCreating, dark, setDark, cmd, setCmd }}>
      {children}
    </C.Provider>
  );
}

/* namespaces a character can read, straight from its active grants */
export const readable = (c: Character) => new Set((c.grants ?? []).filter((g) => g.can_read).map((g) => g.namespace_id));
