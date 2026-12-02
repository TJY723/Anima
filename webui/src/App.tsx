import { useEffect, useState } from "react";
import Overview from "./pages/Overview";
import Characters from "./pages/Characters";
import Memories from "./pages/Memories";
import Timeline from "./pages/Timeline";
import Migrate from "./pages/Migrate";

/** Hash routes keep the server dumb: it only ever serves index.html. */
export function useRoute(): [string[], URLSearchParams] {
  const read = () => {
    const raw = window.location.hash.replace(/^#\/?/, "");
    const [path, query = ""] = raw.split("?");
    return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), query };
  };
  const [route, setRoute] = useState(read);
  useEffect(() => {
    const on = () => setRoute(read());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return [route.parts, new URLSearchParams(route.query)];
}

export const go = (path: string) => {
  window.location.hash = path.startsWith("#") ? path : "#/" + path.replace(/^\//, "");
};

type NavItem = { key: string; label: string; hint: string; ready: boolean };

const NAV: NavItem[] = [
  { key: "", label: "记忆中心", hint: "总览", ready: true },
  { key: "characters", label: "角色档案", hint: "人格与权限", ready: true },
  { key: "memories", label: "记忆库", hint: "浏览 · 编辑 · 召回测试", ready: true },
  { key: "timeline", label: "时间线", hint: "导入的对话记录", ready: true },
  { key: "migrate", label: "迁移中心", hint: "导入聊天记录", ready: true },
  { key: "dreaming", label: "梦境", hint: "后台整理 · 规划中", ready: false },
  { key: "knowledge", label: "知识库", hint: "规划中", ready: false },
  { key: "connections", label: "连接中心", hint: "AstrBot / MCP · 规划中", ready: false },
  { key: "ecosystem", label: "生态中心", hint: "规划中", ready: false },
  { key: "settings", label: "设置", hint: "模型 · 备份 · 规划中", ready: false },
];

export default function App() {
  const [parts, query] = useRoute();
  const page = parts[0] ?? "";
  let body;
  switch (page) {
    case "":
      body = <Overview />;
      break;
    case "characters":
      body = <Characters id={parts[1]} />;
      break;
    case "memories":
      body = <Memories query={query} />;
      break;
    case "timeline":
      body = <Timeline sessionId={parts[1]} query={query} />;
      break;
    case "migrate":
      body = <Migrate />;
      break;
    default: {
      const item = NAV.find((n) => n.key === page);
      body = (
        <div className="page">
          <h1>{item?.label ?? "未找到页面"}</h1>
          <div className="note">{item ? "这个模块还没有实现，计划见项目的 ROADMAP.md。" : "地址不存在。"}</div>
        </div>
      );
    }
  }
  return (
    <div className="shell">
      <aside className="sidebar">
        <a className="brand" href="#/">
          <span className="brand-mark" aria-hidden />
          <span>
            <span className="brand-name">久忆</span>
            <span className="brand-sub">JiuRecall</span>
          </span>
        </a>
        <nav>
          {NAV.map((n) =>
            n.ready ? (
              <a key={n.key} href={`#/${n.key}`} className={`nav-item ${page === n.key ? "active" : ""}`}>
                <span className="nav-label">{n.label}</span>
                <span className="nav-hint">{n.hint}</span>
              </a>
            ) : (
              <span key={n.key} className="nav-item disabled" title="尚未实现">
                <span className="nav-label">{n.label}</span>
                <span className="nav-hint">{n.hint}</span>
              </span>
            ),
          )}
        </nav>
        <div className="sidebar-foot">Different models, same memories.</div>
      </aside>
      <main className="main">{body}</main>
    </div>
  );
}
