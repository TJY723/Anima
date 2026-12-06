import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, type Character, type Memory, type Namespace, type Overview } from "./api";

/* One place that holds what the server knows. Pages read from here and call reload() after a write,
   so every view (graph, lists, counts) stays in step with the database. Nothing here is invented. */

export type Route =
  | { page: "home" }
  | { page: "graph"; id?: string }
  | { page: "memories"; view: MemView }
  | { page: "characters" }
  | { page: "character"; id: string }
  | { page: "recall" }
  | { page: "timeline"; id?: string }
  | { page: "import" }
  | { page: "missing"; path: string };
export type MemView = "years" | "kinds" | "table";

function parse(): Route {
  const raw = location.hash.replace(/^#\/?/, "").split("?")[0];
  const [p = "", a] = raw.split("/").map(decodeURIComponent);
  switch (p) {
    case "": case "home": return { page: "home" };
    case "graph": return { page: "graph", id: a };
    case "memories": return { page: "memories", view: a === "kinds" || a === "table" ? a : "years" };
    case "characters": return a ? { page: "character", id: a } : { page: "characters" };
    case "recall": return { page: "recall" };
    case "timeline": return { page: "timeline", id: a };
    case "import": case "migrate": return { page: "import" };
    default: return { page: "missing", path: raw };
  }
}

const MEM_PAGE = 500;
async function loadAll() {
  const [overview, list, namespaces] = await Promise.all([
    api.get<Overview>("/overview"), api.get<Character[]>("/characters"), api.get<Namespace[]>("/namespaces"),
  ]);
  const chars = await Promise.all(list.map((c) => api.get<Character>(`/characters/${c.id}`)));
  const mems: Memory[] = [];
  for (let offset = 0; ; offset += MEM_PAGE) {
    const page = await api.get<Memory[]>("/memories", { limit: MEM_PAGE, offset });
    mems.push(...page);
    if (page.length < MEM_PAGE || offset > 20000) break;
  }
  return { overview, chars, namespaces, mems };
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
  readersOf: (namespaceId: string) => Character[];
  charColor: (id: string) => string;
};

const C = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(C);

/* each character keeps one colour everywhere: graph, marks, lists */
export const CHAR_COLORS = ["#d8a4b8", "#8fc7b2", "#e2b47c", "#aaa4ea", "#7fc2d9", "#e39b8f"];

const THEME_KEY = "jiurecall.theme";
const initialDark = () => { try { return localStorage.getItem(THEME_KEY) === "dark"; } catch { return false; } };

export function AppProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Data>({ overview: null as unknown as Overview, chars: [], namespaces: [], mems: [] });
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
  const setDark = (v: boolean) => { setDarkState(v); try { localStorage.setItem(THEME_KEY, v ? "dark" : "light"); } catch { /* theme just won't persist */ } };
  const go = (p: string) => { location.hash = "/" + p.replace(/^[#/]+/, ""); };

  const derived = useMemo(() => {
    const nsById = new Map(data.namespaces.map((n) => [n.id, n]));
    const color = new Map(data.chars.map((c, i) => [c.id, CHAR_COLORS[i % CHAR_COLORS.length]]));
    const readersOf = (namespaceId: string) => data.chars.filter((c) => c.grants?.some((g) => g.namespace_id === namespaceId && g.can_read));
    return { nsById, readersOf, charColor: (id: string) => color.get(id) ?? "#9fb0c8" };
  }, [data]);

  return (
    <C.Provider value={{ ...data, ...derived, ready, error, reload, route, go, peek, setPeek, creating, setCreating, dark, setDark, cmd, setCmd }}>
      {children}
    </C.Provider>
  );
}

/* namespaces a character can read, straight from its active grants */
export const readable = (c: Character) => new Set((c.grants ?? []).filter((g) => g.can_read).map((g) => g.namespace_id));
