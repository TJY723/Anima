/* Speaking in QQ instead of typing there. The server decides about every answer, the page only shows and changes the rules. */
export type Often = "off" | "asked" | "some" | "always";
export type Source = "own" | "bot";
export type AloudPage = {
  often: Often; source: Source; revision: number; bot: boolean; trouble: string; said_at: string | null;
  own: { can: boolean; engine: "off" | "device" | "cloud"; name: string; note: string };
  where: "none" | "new" | "old" | "capture" | "host" | "ready";
};

export const OFTEN: [Often, string, string][] = [
  ["off", "只打字", "想听的时候也不发"], ["asked", "想听才发", "你说「发条语音」，或者你自己先发了语音"],
  ["some", "偶尔也发", "晚安、想你这样的时刻多一点"], ["always", "能说就说", "代码、链接和长的内容照样打字"]];

/* One sentence about what still stands in the way, the most basic thing first. */
export function hurdle(page: AloudPage): string {
  if (page.where === "none") return "TA 还没有连到 QQ。连上以后，这里的设置就生效。";
  if (page.where === "capture") return "这条 QQ 连接只记录，不让 TA 想起什么，所以也发不了语音。";
  if (page.where === "old") return "AstrBot 里的 Anima 插件还是旧的，更新以后才能发语音。";
  if (page.where === "host") return "AstrBot 自己的「文本转语音」开着，每句话都由它读，这里就不再管了。";
  if (page.often === "off") return "";
  if (page.source === "bot") return page.bot || page.where === "new" ? "" : "AstrBot 里没有找到能用的语音服务，请先到它的「服务提供商」里加一个「文本转语音」。";
  return page.own.can ? "" : page.own.note + "，现在发不了语音。";
}

/* Who gets to see the words. */
export const reader = (page: AloudPage) => page.source === "bot" ? "用 AstrBot 里配好的声音，要读的话由它处理，可能产生费用。"
  : !page.own.can ? "" : page.own.engine === "cloud" ? `用上面选的声音，要读的话会发给${page.own.name}，可能产生费用。`
    : `用这台电脑自带的「${page.own.name}」，不联网，不花钱。`;
