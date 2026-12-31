import type { ReactNode } from "react";
import {
  Activity, AudioLines, BookHeart, BookOpenText, Compass, ContactRound, Cpu, DatabaseBackup, Feather, FileUp, FolderOpen, History, IdCard, LifeBuoy, Library, ListChecks, MessageCircle, MessagesSquare,
  MoonStar, Orbit, ScanSearch, Settings2, SlidersHorizontal, Sparkles, Waypoints,
} from "lucide-react";
import type { FrameTab } from "../bits";
import type { SoulProfile } from "../api";
import type { Space } from "../lib/prefs";
import { profileParts } from "../lib/soulHome";
import type { Route } from "../store";

export type Place = { key: string; label: string; icon: ReactNode; pages: Route["page"][]; words?: string[] };

/* Everything outside a companion's own pages. The sidebar, the phone menu and Ctrl K all read this list. */
const place = {
  together: { key: "together", label: "一起聊", icon: <MessagesSquare />, pages: ["together"], words: ["群聊", "几个伙伴", "同桌"] },
  world: { key: "world", label: "小世界", icon: <Orbit />, pages: ["world"], words: ["伙伴互动", "聊天", "讨论", "后台"] },
  shared: { key: "shared", label: "共同回忆", icon: <BookHeart />, pages: ["shared"], words: ["回忆", "手记"] },
  about: { key: "about", label: "关于我", icon: <IdCard />, pages: ["about"], words: ["名片", "偏好", "称呼"] },
  memories: { key: "memories", label: "记忆库", icon: <Library />, pages: ["memories", "timeline", "dream", "import", "recall"], words: ["全部记忆", "回收站"] },
  projects: { key: "projects", label: "项目", icon: <FolderOpen />, pages: ["projects"], words: ["我的项目", "任务", "进度", "交接", "接着做"] },
  knowledge: { key: "knowledge", label: "资料库", icon: <BookOpenText />, pages: ["knowledge"], words: ["知识库", "文档"] },
  people: { key: "people", label: "认识的人", icon: <ContactRound />, pages: ["people"], words: ["人物", "友人", "朋友", "称呼", "账号", "分量"] },
  vessels: { key: "vessels", label: "连接应用", icon: <Waypoints />, pages: ["vessels"], words: ["令牌", "MCP", "胶囊", "连接 QQ", "QQ", "微信", "续聊"] },
} satisfies Record<string, Place>;
type PlaceKey = keyof typeof place;

/* The same places in every space. Only what sits in front changes, and nothing is ever hidden for good. */
type Side = { lead: "souls" | "places"; main: Place[]; more: Place[]; phone: Place[] };
const side = (lead: Side["lead"], main: PlaceKey[], more: PlaceKey[], phone: PlaceKey[]): Side =>
  ({ lead, main: main.map(k => place[k]), more: more.map(k => place[k]), phone: phone.map(k => place[k]) });
export const SIDES: Record<Space, Side> = {
  companion: side("souls", ["projects", "together", "world", "shared", "about", "memories", "vessels"], ["people", "knowledge"], ["shared"]),
  work: side("places", ["projects", "knowledge", "memories", "vessels"], ["about", "together", "world", "people"], ["projects", "knowledge", "vessels"]),
};

/* Reading and browsing come first. The tools that work on memories stand apart from them. */
export const LIBRARY: FrameTab[] = [
  { key: "memories", label: "全部记忆", icon: <Library />, to: "memories" },
  { key: "recall", label: "会想起什么", icon: <ScanSearch />, to: "recall" },
  { key: "timeline", label: "聊天记录", icon: <History />, to: "timeline" },
];
export const LIBRARY_TOOLS: FrameTab[] = [
  { key: "dream", label: "自动整理", icon: <MoonStar />, to: "dream" },
  { key: "import", label: "导入", icon: <FileUp />, to: "import" },
];

/* A companion's own pages, under the names people look for. */
export const own = (soul: SoulProfile): Place[] => {
  const { simple } = profileParts(soul.modules);
  return [
    { key: "workbench/" + soul.id + "/playground", label: "和" + soul.name + "聊天", icon: <MessageCircle />, pages: [], words: ["聊天", "在这里聊", "继续聊", "不想记", "不保存"] },
    ...(simple ? [] : [{ key: "workbench/" + soul.id + "/voice", label: soul.name + "怎么说话", icon: <AudioLines />, pages: [], words: ["暗号", "口头禅", "说话", "语气", "声音", "表情包"] },
      { key: "workbench/" + soul.id + "/personality", label: soul.name + "的性格", icon: <Compass />, pages: [], words: ["性格", "个性", "原则", "目标"] }]),
  ];
};

/* Everything that can be reached by name from Ctrl K. */
export const EVERYWHERE: Place[] = [
  ...[place.about, place.memories, place.projects, place.knowledge, place.people, place.vessels, place.together, place.world],
  { key: "timeline", label: "聊天记录", icon: <History />, pages: [], words: ["时间线", "对话"] },
  { key: "dream", label: "自动整理", icon: <MoonStar />, pages: [], words: ["梦境", "冲突"] },
  { key: "import", label: "导入聊天记录", icon: <FileUp />, pages: [], words: ["酒馆", "角色卡", "SillyTavern"] },
  { key: "recall", label: "会想起什么", icon: <ScanSearch />, pages: [], words: ["查找测试", "召回效果对比", "检索"] },
  { key: "general", label: "系统设置", icon: <Settings2 />, pages: [],
    words: ["通用设置", "常规与外观", "开机自启动", "登录自启", "静默启动", "托盘", "外观", "深色模式", "服务状态"] },
  { key: "settings", label: "AI 模型", icon: <Cpu />, pages: [], words: ["接口", "密钥", "DeepSeek", "Ollama"] },
  { key: "settings/plain", label: "去 AI 腔", icon: <Feather />, pages: [], words: ["模型腔", "口癖", "AI 味", "说话"] },
  { key: "settings/rules", label: "整理规则", icon: <ListChecks />, pages: [], words: ["预算", "定时", "暂停"] },
  { key: "settings/data", label: "备份与用量", icon: <DatabaseBackup />, pages: [], words: ["恢复", "自动备份", "换电脑", "找回", "费用", "模型与备份", "出站日志"] },
  { key: "settings/help", label: "帮助", icon: <LifeBuoy />, pages: [], words: ["反馈", "问题", "更新", "新版本", "求助"] },
  { key: "setup", label: "新手引导", icon: <Sparkles />, pages: [] },
];

/* What a companion is like: who TA is, and how TA talks. Both keep the addresses they always had. */
export const natureTabs = (id: string) => [
  { key: "personality", label: "性格", to: "workbench/" + id + "/personality" },
  { key: "voice", label: "说话", to: "workbench/" + id + "/voice" },
] as const;

/* One companion, five pages. A memory-only assistant has no mood or personality to show. */
export function companionTabs(soul: SoulProfile): FrameTab[] {
  const { simple } = profileParts(soul.modules);
  return [
    { key: "now", label: simple ? "概览" : "此刻", icon: <Activity />, to: "me/" + soul.id },
    { key: "chat", label: "聊天", icon: <MessageCircle />, to: "workbench/" + soul.id + "/playground" },
    { key: "archive", label: "回忆", icon: <BookHeart />, to: "shared/" + soul.id },
    ...(simple ? [] : [{ key: "personality", label: "个性", icon: <Compass />, to: "workbench/" + soul.id + "/personality" }]),
    { key: "settings", label: "设置", icon: <SlidersHorizontal />, to: "workbench/" + soul.id + "/settings" },
  ];
}

export function companionTab(route: Route) {
  if (route.page === "overview") return "now";
  if (route.page === "shared") return "archive";
  if (route.page === "companion") return route.tab === "card" || route.tab === "voice" ? "personality" : route.tab;
}
