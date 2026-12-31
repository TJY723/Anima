import { ownerHeaders } from "../access.ts";
import type { Overview } from "../api";

type Identity = Pick<Overview, "owner_id" | "global_namespace_id" | "data_dir" | "remote_mode" | "preview_mode">;
export type ConnectionState = "ok" | "offline" | "changed" | "invalid" | "expired" | "denied" | "cancelled";

// A server can legitimately be reached through 127.0.0.1. Use its declared mode.
export function serviceKind(value: Identity) {
  return value.preview_mode ? "独立试用库" : value.remote_mode ? "服务器库" : "本机库";
}

function sameLibrary(expected: Identity, current: Partial<Identity> | null): ConnectionState {
  if (!current || typeof current.remote_mode !== "boolean" || typeof current.preview_mode !== "boolean"
      || ![current.owner_id, current.global_namespace_id, current.data_dir].every(v => typeof v === "string" && v.trim())) {
    return "invalid";
  }
  return expected.owner_id === current.owner_id && expected.global_namespace_id === current.global_namespace_id
    && expected.data_dir === current.data_dir && expected.remote_mode === current.remote_mode
    && expected.preview_mode === current.preview_mode ? "ok" : "changed";
}

// Never accept a destination from the caller. A redirect must not carry the current session to another origin.
export async function checkConnection(expected: Identity, signal: AbortSignal): Promise<ConnectionState> {
  const options: RequestInit = { headers: ownerHeaders(), cache: "no-store", redirect: "error", mode: "same-origin", signal };
  try {
    for (const endpoint of ["/api/access/check", "/api/overview"]) {
      signal.throwIfAborted();
      const response = await fetch(endpoint, options);
      signal.throwIfAborted();
      if (response.status === 401) return "expired";
      if (response.status === 403) return "denied";
      if (!response.ok) return "offline";
      const value = await response.json().catch(() => null);
      signal.throwIfAborted();
      if (endpoint === "/api/overview") return sameLibrary(expected, value);
      if (value?.authorized !== true) return "invalid";
    }
    return "invalid";
  } catch {
    return signal.aborted ? "cancelled" : "offline";
  }
}
