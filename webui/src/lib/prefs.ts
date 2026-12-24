/* How this browser shows Anima. None of it reaches the server. */

export type Theme = "light" | "dark";
export type Space = "companion" | "work";
export type TextSize = "standard" | "large";
export type Prefs = { theme: Theme; space: Space; text: TextSize };

const KEYS = { theme: "anima.theme", space: "anima.space", text: "anima.text" } as const;

export const SPACES: { key: Space; title: string; line: string }[] = [
  { key: "companion", title: "陪伴空间", line: "伙伴、小世界和回忆放在最前面，工具收在「更多」里" },
  { key: "work", title: "效率协作", line: "项目、资料库和连接应用放在最前面，伙伴往后站" },
];

// Reaching for localStorage can already fail when a browser blocks it, so it is asked for late.
type Box = () => Pick<Storage, "getItem" | "setItem">;
export const browserBox: Box = () => localStorage;

export function readPrefs(box: Box): Prefs {
  const get = (key: string) => { try { return box().getItem(key); } catch { return null; } };
  // There used to be a third one that listed everything. Its places are all still under 更多工具.
  const space = get(KEYS.space) as Space;
  return {
    // Earlier versions also had a cream paper. It opens as the light one.
    theme: get(KEYS.theme) === "dark" ? "dark" : "light",
    space: SPACES.some(s => s.key === space) ? space : "companion",
    text: get(KEYS.text) === "large" ? "large" : "standard",
  };
}

export function savePrefs(box: Box, change: Partial<Prefs>) {
  try {
    for (const key of Object.keys(change) as (keyof Prefs)[]) box().setItem(KEYS[key], change[key]!);
  } catch { /* The choice still holds for this window. */ }
}

export const otherTheme = (theme: Theme): Theme => theme === "dark" ? "light" : "dark";

export function applyPrefs({ theme, text }: Pick<Prefs, "theme" | "text">, html: HTMLElement) {
  html.classList.toggle("dark", theme === "dark");
  html.dataset.text = text;
}
