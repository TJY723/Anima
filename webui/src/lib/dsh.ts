export type DshMode = "memory" | "soul";
export type DshLink = {
  token_id: string; soul_id: string; soul_name: string; label: string; state: "pending" | "paired" | "expired";
  mode: DshMode; can_write: boolean; include_global: boolean; created_at: string;
  last_recall_at: string | null; last_capture_at: string | null;
};
export type Plugin = { filename: string; sha256: string; version: string; local_path: string | null };
export const dshModes = { memory: "只补记忆", soul: "角色与记忆" } as const;

export function dshGrant(soul: { id: string; share_global: boolean }, options: {
  mode?: DshMode; label?: string; write?: boolean; includeGlobal?: boolean;
} = {}) {
  return {
    soul_id: soul.id, mode: options.mode ?? "memory", write: options.write ?? false,
    include_global: !!(soul.share_global && options.includeGlobal), label: options.label?.trim() || "我的工作区",
  };
}

// Use only the origin that already authenticated the owner. Never accept a redirect or a general app token.
export function invitation(origin: string, token: string) {
  if (!/^adp_[\w-]{32}$/.test(token)) return null;
  try {
    const u = new URL(origin);
    if (origin !== u.origin || u.port === "0" || origin.length > 350 ||
        !(u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)))) return null;
    return ["Anima1", origin, token].join("|");
  } catch { return null; }
}

export function dshReceipt(link: DshLink) {
  if (link.state === "expired") return "连接码已过期";
  if (link.state === "pending") return "等待配对";
  if (link.last_recall_at && link.last_capture_at) return "已请求记忆并写入";
  if (link.last_recall_at) return "已请求记忆";
  if (link.last_capture_at) return "已写入";
  return "已配对，等待新对话";
}

export function dshStep(links: DshLink[], focus: string, configuring: boolean, invited: boolean) {
  if (invited) return 2;
  if (configuring) return 1;
  return links.some(l => l.state === "paired" && (!focus || focus === l.token_id)) ? 3 : 0;
}
