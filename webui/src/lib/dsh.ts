export type DshMode = "memory" | "soul";
export type DshLink = {
  project_id?: string | null; project_title?: string | null; project_write?: boolean;
  token_id: string; soul_id: string; soul_name: string; label: string; state: "pending" | "paired" | "expired";
  mode: DshMode; can_write: boolean; include_global: boolean; created_at: string;
  last_recall_at: string | null; last_recall_count?: number | null; last_capture_at: string | null;
};
export type Plugin = { filename: string; sha256: string; version: string; local_path: string | null; url?: string | null };
export const dshModes = { memory: "只补记忆", soul: "角色与记忆" } as const;

// Reopening a tab must not revive an expired or consumed invitation.
export function pendingInvite<T extends { id: string; expires: number }>(
  invite: T | undefined, links: Pick<DshLink, "token_id" | "state">[], now: number,
): T | undefined {
  return invite && invite.expires > now && links.some(link => link.token_id === invite.id && link.state === "pending")
    ? invite : undefined;
}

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

export type Door = { available: boolean; open: boolean; addresses: string[]; origin: string; certificate: string };

// For a phone the code also carries this computer's certificate. The phone trusts no other, and checks it before it sends anything.
export function phoneInvitation(door: Pick<Door, "open" | "origin" | "certificate"> | undefined, token: string) {
  if (!door?.open || !/^adp_[\w-]{32}$/.test(token) || !/^[\w-]{200,1000}$/.test(door.certificate)) return null;
  const all = door.origin.split(",");
  return all.length <= 4 && all.every(o => /^https:\/\/\d{1,3}(?:\.\d{1,3}){3}:\d{2,5}$/.test(o))
    ? ["Anima2", door.origin, token, door.certificate].join("|") : null;
}

export function dshReceipt(link: DshLink) {
  if (link.state === "expired") return "连接码已过期";
  if (link.state === "pending") return "等待配对";
  if (link.last_recall_at && link.last_recall_count != null) {
    const read = link.last_recall_count ? "已返回 " + link.last_recall_count + " 条记忆" : "本次未返回记忆";
    return read + (link.last_capture_at ? " · 已写入" : "");
  }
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

// Keep just the scope of the note saved in this run. Its contents never go to a plugin without a recall.
export type SavedPreference = { soulId: string | null };

export function dshScopeTip(saved: SavedPreference | undefined, role: string, shared: boolean, allowed: boolean) {
  if (!saved) return "";
  if (saved.soulId !== null) return saved.soulId === role ? "" : "刚才的偏好属于另一个角色。选回原角色才能读取。";
  if (!allowed) return "刚才的偏好在「关于我」。此角色没有读取权限，可以只用专属记忆。";
  return shared ? "" : "刚才的偏好在「关于我」。想在 DSH 使用这条偏好，需开启「也能读取」。";
}

export function dshSetup(links: DshLink[], roles: { id: string; share_global: boolean }[], saved?: SavedPreference) {
  const paired = links.filter(l => l.state === "paired").map(link => {
    const allowed = !!roles.find(s => s.id === link.soul_id)?.share_global;
    const notice = dshScopeTip(saved, link.soul_id, link.include_global, allowed);
    return { link, notice, global: allowed && link.include_global };
  });
  return { paired, global: paired.some(row => row.global) };
}
