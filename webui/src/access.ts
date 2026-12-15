const KEY = "anima.tab.session";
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
  const result = await fetch("/api/access/check", {
    headers: { "X-Anima-Owner-Token": value }, redirect: "error",
  });
  if (!result.ok) throw new Error("管理令牌无效或已过期");
  remember(value);
}

// Start exactly once, outside React's development double mount. The short-lived
// launch ticket is removed before the first route or an external request is read.
export async function openSession() {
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
