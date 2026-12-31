import "./app-tile.css";

/* The only colour in a list of apps. A letter stands for the app; nobody's logo is copied. */
const FACES: [RegExp, string, string][] = [
  [/^(qq)$/i, "Q", "#1a7fd1"], [/wechat|微信/i, "微", "#26824f"], [/codex/i, "Co", "#2b2d33"], [/claude/i, "Cl", "#b85a38"],
  [/deepseek/i, "D", "#4458d6"], [/cursor/i, "Cu", "#4b4f57"], [/antigravity/i, "A", "#6a55b8"], [/cherry/i, "Ch", "#c2404f"],
  [/tavern/i, "S", "#8a5b1c"], [/astrbot/i, "As", "#2b7f8a"],
];
export function AppTile({ id, name, off }: { id: string; name: string; off?: boolean }) {
  const face = FACES.find(([like]) => like.test(id)) ?? FACES.find(([like]) => like.test(name));
  return <i className="app-tile" aria-hidden="true" data-off={off || undefined} style={{ background: face?.[2] ?? "#5f636a" }}>{face?.[1] ?? Array.from(name.trim())[0]}</i>;
}
