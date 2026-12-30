import { isCompanion } from "./lib/companions";
import { sweep } from "./feel";
import { useRef, createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { projectRoute } from "./lib/personal";
import { LEVELS, type Level } from "./lib/time";
import { applyPrefs, browserBox, otherTheme, readPrefs, savePrefs, type Prefs } from "./lib/prefs";
import { syncMemories, type Feed, type ListCache, type ListState } from "./lib/memorySync";
import { api, type Agent, type Character, type Digest, type ModuleSpecsResponse, type Namespace, type Overview, type SoulProfile } from "./api";

/* One place that holds what the server knows. Pages read from here and call reload() after a write,
   so every view (graph, lists, digests, counts) stays in step with the database. Nothing here is invented. */

/* Pages of one companion that live under #/workbench/<id>. A panel scrolls to one part of the page. */
export type CompanionTab = "chat" | "personality" | "card" | "voice" | "settings";
export type CompanionPanel = "calibrate" | "life" | "channels" | "package" | "look";

export type Route =
  | { page: "overview"; soulId?: string }
  | { page: "shared"; soulId?: string; topic?: string; level?: Level }
  | { page: "companion"; soulId?: string; tab: CompanionTab; panel?: CompanionPanel }
  | { page: "new" }
  | { page: "about" }
  | { page: "world"; id?: string }
  | { page: "together"; id?: string }
  | { page: "memories"; view: MemView; subject?: string }
  | { page: "knowledge" }
  | { page: "people"; soulId?: string; personId?: string }
  | { page: "projects"; projectId?: string; archive?: boolean }
  | { page: "setup" }
  | { page: "dream" }
  | { page: "vessels"; app?: string; dsh?: boolean }
  | { page: "recall" }
  | { page: "timeline"; id?: string; eventId?: string }
  | { page: "import" }
  | { page: "general" }
  | { page: "settings"; section: SettingsSection }
  | { page: "missing"; path: string };
export type SettingsSection = "models" | "plain" | "rules" | "data" | "help";
export type MemView = "owners" | "years" | "table";

function companion(id: string | undefined, part?: string): Route {
  const soulId = id?.replace(/^(char|agent):/, "");
  if (soulId === "owner_card") return { page: "memories", view: "owners", subject: "global" };
  if (part === "playground") return { page: "companion", soulId, tab: "chat" };
  if (part === "voice") return { page: "companion", soulId, tab: "voice" };
  if (part === "personality" || part === "calibrate" || part === "life")
    return { page: "companion", soulId, tab: "personality", panel: part === "personality" ? undefined : part };
  return { page: "companion", soulId, tab: "settings", panel: part === "channels" || part === "package" || part === "look" ? part : undefined };
}

function parse(): Route {
  const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
  const [p = "", a, b] = raw.split("/").map(part => {
    try { return decodeURIComponent(part); } catch { return part; }
  });
  switch (p) {
    case "": case "me": return { page: "overview", soulId: a };
    case "shared": return { page: "shared", soulId: a, level: LEVELS.find(l => l === b),
      topic: b === "book" ? raw.split("/")[3] || "" : undefined };
    case "home": return a ? companion(a, b) : { page: "overview" };
    case "world": return { page: "world", id: a };
    case "together": return { page: "together", id: a };
    case "new-soul": return { page: "new" };
    case "about": return { page: "about" };
    case "workbench": case "soul": case "souls": case "graph": return companion(a, b);
    case "memories": {
      const view: MemView = a === "years" || a === "table" ? a : "owners";
      return { page: "memories", view, subject: b || (a && a !== "owners" && a !== "years" && a !== "table" ? a : undefined) };
    }
    case "setup": return { page: "setup" };
    case "dream": case "dreaming": return { page: "dream" };
    case "knowledge": case "kb": return { page: "knowledge" };
    case "people": return { page: "people", soulId: a, personId: b };
    case "projects": return projectRoute(a, b);
    case "characters": return a === "new" ? { page: "new" } : { page: "companion", soulId: a, tab: "card" };
    case "vessels": case "connect": case "agents": return { page: "vessels", app: a === "astrbot" ? "qq" : a === "dsh" ? "deepseek" : a, dsh: a === "dsh" || a === "deepseek" };
    case "recall": return { page: "recall" };
    case "timeline": return { page: "timeline", id: a, eventId: b };
    case "import": case "migrate": return { page: "import" };
    case "general": return { page: "general" };
    case "settings": case "models": return { page: "settings", section: a === "plain" || a === "rules" || a === "data" || a === "help" ? a : "models" };
    default: return { page: "missing", path: raw };
  }
}

async function loadAll(previous?: ListCache) {
  const [changes, overview, list, agents, souls, namespaces, digests, moduleSpecs] = await Promise.all([
    api.get<ListState>("/memories/state"),
    api.get<Overview>("/overview"),
    api.get<Character[]>("/characters"),
    api.get<Agent[]>("/agents"),
    api.get<SoulProfile[]>("/souls"),
    api.get<Namespace[]>("/namespaces"),
    api.get<Record<string, Digest>>("/digests"),
    api.get<ModuleSpecsResponse>("/modules/specs"),
  ]);
  const [chars, cache] = await Promise.all([
    Promise.all(list.map((c) => api.get<Character>("/characters/" + c.id))),
    syncMemories(previous, changes, (after, until) => api.get<Feed>("/memories/feed", { after, until, limit: 1500 })),
  ]);
  return { ...cache, overview, chars, agents, everyone: souls, souls: souls.filter(isCompanion), namespaces, digests, moduleSpecs };
}

/* `souls` are your companions. `everyone` adds the apps that only borrow the memory, for permissions and pictures. */
type Data = Awaited<ReturnType<typeof loadAll>>;

type Ctx = Data & {
  currentSoul?: SoulProfile; selectSoul: (id: string) => void;
  ready: boolean; error: string | null; reload: () => Promise<void>;
  route: Route; go: (path: string) => void;
  peek: string | null; setPeek: (id: string | null) => void;
  creating: boolean; initialKind: string; initialProject?: string; setCreating: (v: boolean, kind?: string, project?: string) => void;
  prefs: Prefs; setPrefs: (change: Partial<Prefs>) => void;
  dark: boolean; flipTheme: () => void;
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

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>({
    cursor: -1, epoch: -1,
    overview: null as unknown as Overview,
    chars: [],
    agents: [],
    souls: [],
    everyone: [],
    namespaces: [],
    digests: {},
    moduleSpecs: { infrastructure: [], modules: [], presets: [] },
    mems: [],
  });
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [route, setRoute] = useState<Route>(parse);
  const [selected, selectSoul] = useState(() => {
    try { return localStorage.getItem("anima.activeSoul") ?? ""; } catch { return ""; }
  });
  const requested = "soulId" in route ? route.soulId : undefined;
  const currentSoul = data.everyone.find(s => s.id === requested) ?? data.souls.find(s => s.id === selected) ?? data.souls[0];
  useEffect(() => {
    if (!currentSoul) return;
    selectSoul(currentSoul.id);
    try { localStorage.setItem("anima.activeSoul", currentSoul.id); } catch { /* In-memory selection still works. */ }
  }, [currentSoul?.id]);
  const [peek, setPeek] = useState<string | null>(null);
  const [initialKind, setInitialKind] = useState("fact");
  const [creating, showCreating] = useState(false);
  const [initialProject, setInitialProject] = useState<string>();
  const setCreating = useCallback((open: boolean, kind = "fact", project?: string) => {
    setInitialProject(project);
    if (open) setInitialKind(kind);
    showCreating(open);
  }, []);
  const [prefs, keepPrefs] = useState(() => readPrefs(browserBox));
  const [cmd, setCmd] = useState(false);

  const requestId = useRef(0);
  const loaded = useRef<Data | undefined>(undefined);
  const reload = useCallback(async () => {
    const id = ++requestId.current;
    try {
      const next = await loadAll(loaded.current);
      if (id === requestId.current) {
        loaded.current = next;
        setData(next); setError(null); setReady(true);
      }
    } catch (e) { if (id === requestId.current) setError((e as Error).message); }
  }, []);
  useEffect(() => { void reload(); }, [reload]);
  // A mood can settle without a memory write. Refresh the desktop rail and mobile
  // switcher together, using the existing owner summaries instead of private journals.
  useEffect(() => {
    if (!ready || route.page !== "overview") return;
    let active = true, pending = false;
    const refresh = async () => {
      if (document.hidden || pending) return;
      pending = true;
      const request = requestId.current;
      try {
        const everyone = await api.get<SoulProfile[]>("/souls");
        if (active && request === requestId.current) {
          setData(previous => ({ ...previous, everyone, souls: everyone.filter(isCompanion) }));
        }
      } catch (e) {
        if (active && request === requestId.current) setError((e as Error).message);
      } finally { pending = false; }
    };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => { active = false; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [ready, route.page]);
  useEffect(() => {
    if (!ready) return;
    let active = true, checking = false;
    const check = async () => {
      if (document.hidden || checking) return;
      checking = true;
      const request = requestId.current;
      try {
        const { cursor, epoch } = await api.get<ListState>("/memories/state");
        if (active && request === requestId.current && (cursor !== data.cursor || epoch !== data.epoch || error)) {
          await reload();
        }
      } catch (e) {
        if (active && request === requestId.current) setError((e as Error).message);
      } finally { checking = false; }
    };
    const poll = window.setInterval(check, 8000);
    window.addEventListener("focus", check);
    window.addEventListener("hashchange", check);
    return () => {
      active = false;
      window.clearInterval(poll);
      window.removeEventListener("focus", check);
      window.removeEventListener("hashchange", check);
    };
  }, [ready, data.cursor, data.epoch, reload, error]);
  useEffect(() => {
    const f = () => { setRoute(parse()); setPeek(null); document.querySelector("main")?.scrollTo(0, 0); };
    addEventListener("hashchange", f); return () => removeEventListener("hashchange", f);
  }, []);
  useLayoutEffect(() => applyPrefs(prefs, document.documentElement), [prefs]);
  const dark = prefs.theme === "dark";
  const setPrefs = (change: Partial<Prefs>) => {
    const apply = () => keepPrefs(p => ({ ...p, ...change }));
    if (change.theme && change.theme !== prefs.theme) sweep(apply); else apply();
    savePrefs(browserBox, change);
  };
  const flipTheme = () => setPrefs({ theme: otherTheme(prefs.theme) });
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
    <C.Provider value={{ ...data, ...derived, currentSoul, selectSoul, ready, error, reload, route, go, peek, setPeek, creating, initialKind, initialProject, setCreating, prefs, setPrefs, dark, flipTheme, cmd, setCmd }}>
      {children}
    </C.Provider>
  );
}
