/* The weather where a companion lives, in a city you chose. */
export type City = { name: string; region: string; lat: number; lon: number };
export type Look = { name: string; now: { word: string; look: SkyLook; temp: number }; text: string; min: number; max: number; wet: boolean;
  away: boolean; clock: string };
export type SkyLook = "clear" | "cloud" | "grey" | "fog" | "rain" | "snow" | "storm" | "";
export type Mode = "same" | "own" | "off";
export type Outside = { yours: City | null; mode: Mode; place: City | null; weather: Look[]; trouble: string };

export const MODES: Record<Mode, string> = { same: "和你在同一座城市", own: "住在别的城市", off: "不看天气" };
export const cityWords = (c: City) => [c.name, c.region].filter(Boolean).join("，");
export const degrees = (n: number) => n < 0 ? "零下 " + -n + " 度" : n + " 度";
/* Now: 晴，零下 4 度. The whole day: 今天晴，下午有小雨，3 到 9 度. */
export const nowWords = (l: Look) => [l.now.word, degrees(l.now.temp)].filter(Boolean).join("，");
export const dayWords = (l: Look) => l.away ? "那边 " + l.clock + "，全天" + l.text : "今天" + l.text;
