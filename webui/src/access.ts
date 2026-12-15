const KEY = "anima.tab.session.v2";
let session = "";

export function ownerHeaders(): Record<string, string> {
  return session ? { "X-Anima-Owner-Token": session } : {};
}

function remember(value: string) {
  session = value;
  try {
    if (value) sessionStorage.setItem(KEY, value);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Private browsing may disallow storage. In-memory access lasts until reload.
  }
}

export function forgetSession() {
  remember("");
  window.dispatchEvent(new Event("anima-lock"));
}

export async function lockSession() {
  const headers = { ...ownerHeaders(), "X-Anima-Client": "webui" };
  forgetSession();
  await fetch("/api/access/lock", { method: "POST", headers, redirect: "error" }).catch(() => null);
}

export async function loginWithToken(value: string) {
  const result = await fetch("/api/access/login", {
    method: "POST", headers: { "X-Anima-Owner-Token": value, "X-Anima-Client": "webui" }, redirect: "error",
  });
  if (!result.ok) throw new Error("配对码已失效或管理令牌不正确");
  const { session } = await result.json();
  if (!session || typeof session !== "string") throw new Error("未取得管理会话");
  remember(session);
}

export type RestartReceipt = { auto_restart: boolean; generation?: string; ticket?: string };

export async function resumeAfterRestore({ generation, ticket }: RestartReceipt) {
  remember("");
  if (!generation || !ticket) return false;
  const start = performance.now();
  while (performance.now() - start < 85000) {
    await new Promise(resolve => window.setTimeout(resolve, 650));
    let active = "";
    try {
      const health = await fetch("/api/health", { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(2500) });
      if (health.ok) active = (await health.json()).generation;
    } catch { continue; }
    if (active !== generation) continue;
    const response = await fetch("/api/access/exchange", {
      method: "POST", redirect: "error", headers: { "Content-Type": "application/json", "X-Anima-Client": "webui" },
      body: JSON.stringify({ ticket }),
    });
    if (!response.ok) return false;
    remember((await response.json()).session);
    history.replaceState(null, "", location.pathname + "#/settings");
    return true;
  }
  return false;
}

// Start exactly once, outside React's development double mount. The short-lived
// launch ticket is removed before the first route or an external request is read.
export async function openSession() {
  try { sessionStorage.removeItem("anima.tab.session"); } catch { /* Storage can be unavailable. */ }
  if (!window.isSecureContext) return false;
  if (location.hash.startsWith("#unlock=")) {
    const ticket = location.hash.slice(8);
    history.replaceState(null, "", location.pathname + location.search);
    remember("");
    const result = await fetch("/api/access/exchange", {
      method: "POST", headers: { "Content-Type": "application/json", "X-Anima-Client": "webui" },
      body: JSON.stringify({ ticket }), redirect: "error",
    });
    if (!result.ok) return false;
    remember((await result.json()).session);
  } else {
    try { session = sessionStorage.getItem(KEY) ?? ""; } catch { session = ""; }
  }
  return !!session;
}
