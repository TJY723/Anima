import type { BotPlatform } from "./astrbot";

export type Place = "qq" | "wechat" | "deepseek" | "gemini";
export type Delivery = { token_id: string; soul: string; on: boolean; hint: "" | "busy" | "home" };
export type Connection = {
  key: Place; state: "none" | "pending" | "quiet" | "live" | "expired"; soul: { id: string; name: string } | null; count: number;
  last_read_at: string | null; last_write_at: string | null; delivery: Delivery | null; installed?: boolean;
};

export const PLACES: Record<Place, { name: string; way: string; once?: string }> = {
  qq: { name: "QQ", way: "经过 AstrBot 连接，每一轮对话都能自动读取和记录" },
  wechat: { name: "微信", way: "经过 AstrBot 连接，每一轮对话都能自动读取和记录" },
  deepseek: { name: "DeepSeek", way: "在 DeepSeek Harness 里每轮自动读写", once: "网页版只能带一份记忆过去" },
  gemini: { name: "Gemini", way: "指谷歌的编程助手 Antigravity，它随时能读，写入要等它主动记", once: "Gemini 网页版只能带一份记忆过去" },
};

/* What the card says first. It never claims more than what was really seen. */
export function stateWords(c: Connection) {
  if (c.state === "live") return c.soul ? c.soul.name + "住在这里" : "已连接，没带伙伴";
  if (c.state === "quiet") return c.soul ? "已配对，还没有动静" : "已连接，没带伙伴";
  if (c.state === "pending") return "等着对方填配对串";
  if (c.state === "expired") return "授权已失效，需要重连";
  return "还没有连接";
}

export function deliveryWords(d: Delivery) {
  if (!d.on) return "TA 想先开口时，把那句话送到你的 QQ 私聊";
  if (d.hint === "busy") return "先不送：AstrBot 里还开着别的主动聊天插件，两个会抢着说话";
  if (d.hint === "home") return "还差一步：用你的 QQ 先跟机器人说句话，它才知道送到哪里";
  return "每句只送一次，不打扰的时段不送";
}

export const isBot = (place: Place): place is BotPlatform => place === "qq" || place === "wechat";
