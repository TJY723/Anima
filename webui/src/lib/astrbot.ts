import type { Direction } from "./handoff";

export type BotMode = "recall" | "capture" | "both";
export type BotPlatform = "qq" | "wechat";
export type BotLink = {
  token_id: string; soul_id: string; soul_name: string; adapter_id: string; platform: BotPlatform;
  account_ids: string[]; persona: boolean; group_ids: string[]; mode: BotMode; state: "pending" | "paired" | "expired";
  /* Missing when the server does not know about picking up a topic. */
  can_handoff?: boolean; handoff?: boolean; handoff_revision?: number; handoff_directions?: Direction[];
  deliver?: boolean; can_deliver?: boolean; room?: boolean; can_room?: boolean; created_at: string; last_used_at: string | null; last_recall_at: string | null; last_capture_at: string | null;
};
export type ChatPerson = {
  id: string; name: string; is_owner: boolean;
  accounts: { id: string; platform: BotPlatform; external_id: string }[];
};

export const botModes = { recall: "只读取", capture: "只记录", both: "读取并记录" } as const;
export const botPlatforms = { qq: "QQ", wechat: "微信" } as const;
export const composeBase = "http://anima:8730";

// A pairing line carries a temporary secret. Reject addresses that can be interpreted
// differently by URL parsers, including userinfo, paths, escaped bytes and noncanonical IPs.
export function botBase(value: string): string | null {
  const base = value.trim().replace(/\/$/, "");
  if (base.length > 400 || /[\s@\\#?%\u0000-\u001f\u007f]/.test(base) ||
    !/^https?:\/\/[^/]+$/.test(base) || base.endsWith(":")) return null;
  try {
    const u = new URL(base);
    const authority = base.slice(u.protocol.length + 2).replace(/:\d+$/, "").toLowerCase();
    if (!u.hostname || u.hostname !== authority || u.port === "0") return null;
    if (u.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname) &&
      base !== composeBase) return null;
    return u.origin;
  } catch { return null; }
}

// QQ group numbers separated by spaces, commas or lines. Null when any of them is not a number.
export function botGroups(value: string): string[] | null {
  const ids = [...new Set(value.split(/[\s,，、;；]+/).filter(Boolean))];
  return ids.length <= 32 && ids.every(id => /^\d{4,16}$/.test(id)) ? ids : null;
}

export function botAccounts(people: ChatPerson[], platform: BotPlatform) {
  return people.flatMap(person => person.accounts.filter(a => a.platform === platform)
    .map(account => ({ ...account, owner: person.is_owner, name: person.name })))
    .sort((a, b) => Number(b.owner) - Number(a.owner));
}

export function botReceipt(link: BotLink) {
  if (link.state === "expired") return "配对已过期";
  if (!link.account_ids.length) return "账号已解绑";
  if (link.state === "pending") return "等待配对";
  if (!link.last_used_at) return "已配对，等待插件连接";
  const read = !!link.last_recall_at;
  const saved = !!link.last_capture_at;
  if (read && saved) return "已读取并记录";
  if (read) return link.mode === "both" ? "已读取，等待记录" : "已读取记忆";
  if (saved) return link.mode === "both" ? "已记录，等待读取" : "已记录对话";
  return "已连接，等待私聊";
}
