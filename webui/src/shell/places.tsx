import type { ReactNode } from "react";
import {
  Activity, BookHeart, Compass, ContactRound, Cpu, DatabaseBackup, FileUp, FolderOpen, History, Library, ListChecks, MessageCircle, MoonStar,
  ScanSearch, Settings2, SlidersHorizontal, Sparkles, Waypoints,
} from "lucide-react";
import type { FrameTab } from "../bits";
import type { SoulProfile } from "../api";
import { profileParts } from "../lib/soulHome";
import type { Route } from "../store";

export type Place = { key: string; label: string; icon: ReactNode; pages: Route["page"][]; words?: string[] };

/* Everything outside a companion. The sidebar, the phone menu and Ctrl K all read this list. */
export const PLACES: Place[] = [
  { key: "memories", label: "记忆库", icon: <Library />, pages: ["memories", "timeline", "dream", "import", "recall"], words: ["全部记忆", "关于我", "回收站"] },
  { key: "projects", label: "项目", icon: <FolderOpen />, pages: ["projects"], words: ["我的项目", "任务"] },
  { key: "people", label: "人物", icon: <ContactRound />, pages: ["people"], words: ["友人", "称呼", "账号"] },
  { key: "knowledge", label: "资料库", icon: <BookHeart />, pages: ["knowledge"], words: ["知识库", "文档"] },
  { key: "vessels", label: "连接应用", icon: <Waypoints />, pages: ["vessels"], words: ["令牌", "MCP", "胶囊"] },
];

export const LIBRARY: FrameTab[] = [
  { key: "memories", label: "全部记忆", icon: <Library />, to: "memories" },
  { key: "timeline", label: "聊天记录", icon: <History />, to: "timeline" },
  { key: "dream", label: "自动整理", icon: <MoonStar />, to: "dream" },
  { key: "import", label: "导入", icon: <FileUp />, to: "import" },
  { key: "recall", label: "查找测试", icon: <ScanSearch />, to: "recall" },
];

/* Pages reachable by name from Ctrl K in addition to the places above. */
export const EXTRAS: Place[] = [
  { key: "timeline", label: "聊天记录", icon: <History />, pages: [], words: ["时间线", "对话"] },
  { key: "dream", label: "自动整理", icon: <MoonStar />, pages: [], words: ["梦境", "冲突"] },
  { key: "import", label: "导入聊天记录", icon: <FileUp />, pages: [] },
  { key: "recall", label: "查找测试", icon: <ScanSearch />, pages: [], words: ["召回效果对比", "检索"] },
  { key: "general", label: "系统设置", icon: <Settings2 />, pages: [],
    words: ["通用设置", "常规与外观", "开机自启动", "登录自启", "静默启动", "托盘", "外观", "深色模式", "服务状态"] },
  { key: "settings", label: "AI 模型", icon: <Cpu />, pages: [], words: ["接口", "密钥", "DeepSeek", "Ollama"] },
  { key: "settings/rules", label: "整理规则", icon: <ListChecks />, pages: [], words: ["预算", "定时", "暂停"] },
  { key: "settings/data", label: "备份与用量", icon: <DatabaseBackup />, pages: [], words: ["恢复", "费用", "模型与备份", "出站日志"] },
  { key: "setup", label: "新手引导", icon: <Sparkles />, pages: [] },
];

/* One companion, five pages. A memory-only assistant has no mood or personality to show. */
export function companionTabs(soul: SoulProfile): FrameTab[] {
  const { simple } = profileParts(soul.modules);
  return [
    { key: "now", label: simple ? "概览" : "此刻", icon: <Activity />, to: "me/" + soul.id },
    { key: "archive", label: "回忆", icon: <BookHeart />, to: "shared/" + soul.id },
    { key: "chat", label: "试聊", icon: <MessageCircle />, to: "workbench/" + soul.id + "/playground" },
    ...(simple ? [] : [{ key: "personality", label: "性格", icon: <Compass />, to: "workbench/" + soul.id + "/personality" }]),
    { key: "settings", label: "设置", icon: <SlidersHorizontal />, to: "workbench/" + soul.id + "/settings" },
  ];
}

export function companionTab(route: Route) {
  if (route.page === "overview") return "now";
  if (route.page === "shared") return "archive";
  if (route.page === "companion") return route.tab === "card" ? "personality" : route.tab;
}
