/* Words the UI shows for the server's codes. One meaning per word, everywhere. */
import type { Memory } from "./api";

export const REALM: Record<string, string> = { reality: "现实", character_self: "角色设定" };
export const realmLabel = (r: string) => REALM[r] ?? (r.startsWith("fiction:") ? `虚构 · ${r.slice(8)}` : r);

export const EPISTEMIC: Record<string, string> = { user_confirmed: "你确认过", user_stated: "你说过", ai_inferred: "AI 推断", speculative: "猜测" };
export const EPISTEMIC_DESC: Record<string, string> = {
  user_confirmed: "你明确确认过，最可信。", user_stated: "你在对话里说过。",
  ai_inferred: "AI 从对话推断，未经确认；不能铭刻。", speculative: "只是猜测，未经确认；不能铭刻。",
};
export const TEMPORAL: Record<string, string> = { timeless: "长期", planned: "计划中", ongoing: "进行中", completed: "已完成", expired: "已过期" };
export const TEMPORAL_DESC: Record<string, string> = {
  timeless: "一直成立的事", planned: "还没发生的打算", ongoing: "正在进行", completed: "已经结束，但仍是事实", expired: "不再成立，召回时默认跳过",
};

export const NS_KIND: Record<string, string> = { global: "关于我", character: "TA 对我的记忆", character_self: "角色设定", project: "工具对我的记忆", session: "会话" };
export const NS_DESC: Record<string, string> = {
  global: "关于现实中的你，被授权的角色和工具都能读。只接受现实事实。",
  character: "你和这个角色之间的事，默认只有 TA 能读。",
  character_self: "角色自己的设定与经历，不混入现实。",
  project: "某个插件、Agent 或应用记住的关于你的偏好与工作上下文，与其他主体隔离。",
};
export const NS_COLOR: Record<string, TagColor> = { global: "blue", character: "orange", character_self: "purple", project: "green" };

export const PLATFORM: Record<string, string> = {
  manual: "手动",
  playground: "Anima 对话",
  qq: "QQ",
  wechat: "微信",
  telegram: "Telegram",
  discord: "Discord",
  mcp: "MCP",
  astrbot: "AstrBot",
  dsh: "DeepSeek Harness",
  sillytavern: "SillyTavern",
  chatgpt: "ChatGPT",
  "claude-code": "Claude Code",
  antigravity: "Antigravity",
  cursor: "Cursor",
  codex: "Codex",
  text: "导入文本",
  json: "导入 JSON",
  plugin: "插件",
  api: "接口",
};
export const platformLabel = (p?: string | null) => {
  const k = (p ?? "").replace(/^import:/, "").trim().toLowerCase();
  if (!k) return "手动";
  return PLATFORM[k] ?? k;
};

export const AGENT_CATEGORY: Record<string, string> = { agent: "AI Agent", plugin: "平台插件", app: "桌面应用" };

export const KIND: Record<string, string> = { fact: "事实", preference: "偏好", habit: "习惯", address: "称呼", note: "手记", event: "经历", agreement: "约定", relationship: "关系", profile: "画像", plan: "计划" };
export const kindLabel = (k: string) => KIND[k] ?? k;

export const ROLE: Record<string, string> = { user: "我", assistant: "角色", system: "旁白 / 系统", skip: "跳过不导入", merge: "并入上一条" };
export const FORMAT: Record<string, string> = { chatgpt: "ChatGPT 导出", sillytavern: "SillyTavern 聊天", json: "通用 JSON", text: "纯文本" };
export const FORMAT_HINT: Record<string, string> = {
  chatgpt: "官方导出的 conversations.json 或 .zip", sillytavern: ".jsonl 聊天文件", json: "通用 JSON 消息数组", text: "每行“说话人：内容”",
};

export type TagColor = "gray" | "blue" | "orange" | "purple" | "green" | "yellow" | "red" | "pink" | "brown";

/* importance is 0..1 on the server; the UI edits it as 1..5 dots */
export const IMP_NAMES = ["", "琐碎", "一般", "值得记住", "重要", "非常重要"];
export const toDots = (v: number) => Math.min(5, Math.max(1, Math.round(v * 4) + 1));
export const fromDots = (n: number) => (n - 1) / 4;

export const memDate = (m: Pick<Memory, "occurred_at" | "created_at">) => m.occurred_at ?? m.created_at;
/* a bare "2026-11-02" is a calendar day, not UTC midnight: read it as local so it never shifts a day */
export const toDate = (iso: string) => { const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso); return d ? new Date(+d[1], +d[2] - 1, +d[3]) : new Date(iso); };
export const memWhen = (m: Pick<Memory, "occurred_at" | "created_at">) => toDate(memDate(m));
export const memYear = (m: Pick<Memory, "occurred_at" | "created_at">) => memWhen(m).getFullYear();

const p2 = (n: number) => String(n).padStart(2, "0");
export function fmtTime(iso: string | null | undefined, withTime = true): string {
  if (!iso) return "—";
  const d = toDate(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  return withTime ? `${date} ${p2(d.getHours())}:${p2(d.getMinutes())}` : date;
}
export function fmtRel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = (Date.now() - toDate(iso).getTime()) / 86400000;
  if (d < 1 / 24) return "刚刚";
  if (d < 1) return `${Math.floor(d * 24)} 小时前`;
  if (d < 30) return `${Math.floor(d)} 天前`;
  return fmtTime(iso, false);
}
export const fmtSize = (b: number) => (b < 1024 * 1024 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

export const MOOD_PRESETS = ["平静", "温暖", "愉悦", "挂念", "专注", "欣慰", "感慨", "低落", "委屈",
  "心疼", "愧疚", "克制", "动容", "释然", "期待", "体谅", "失落", "安心", "在意"] as const;

export function clarityStateOf(m: Pick<Memory, "pinned" | "activation" | "clarity_state">): "pinned" | "vivid" | "fading" | "dormant" {
  if (m.clarity_state) return m.clarity_state;
  if (m.pinned) return "pinned";
  const a = m.activation ?? 1;
  if (a >= 0.65) return "vivid";
  if (a >= 0.25) return "fading";
  return "dormant";
}

const INK: Record<string, string> = {
  "#88ddd1": "#1d6f72", "#e2b2c8": "#9d466d", "#9ebeff": "#2f5db3", "#a9d6b2": "#2a7550", "#ffffff": "#191b22",
  "#d8a4b8": "#a1496e", "#8fc7b2": "#257862", "#e2b47c": "#9c621b", "#aaa4ea": "#5249b8", "#7fc2d9": "#1c7591", "#e39b8f": "#aa4739",
  "#7fd6ca": "#1b6e6d", "#9dbbff": "#2a5ab3", "#b8d6a8": "#337544", "#c5b3f2": "#5948b5", "#e6c286": "#9c681c",
};
export const tone = (hex: string, dark: boolean) => (dark ? hex : INK[hex.toLowerCase()] ?? hex);
