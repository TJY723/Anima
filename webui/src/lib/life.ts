/* A companion's own time: an imagined day, a diary of real conversations, and a first word now and then. */
export type Hour = { at: string; doing: string; energy: string; when: "past" | "now" | "next" };
export type Today = { day: string; hours: Hour[]; now: Hour | null; topic: string; model: string; written_at: string };
export type Note = { id: string; topic: Topic | "asks" | "interest"; visible_seconds?: number; reason: string; text: string; written_at: string;
  origin: { session_id: string; event_id: string } | null };
export type Switches = { day: boolean; journal: boolean; care: boolean; share?: boolean; care_paused?: boolean };
export type Topic = "dates" | "plans" | "worries" | "silence" | "weather";
export type Rules = Switches & { revision?: number; weekly: number; quiet_from: number; quiet_to: number; topics: Topic[]; asks: Ask[] };
/* Something you want to be asked about. No day chosen means every day. */
export type Ask = { id: string; text: string; days: number[]; hour: number };
export type Life = Rules & { model: { key: string; provider_name: string; model: string } | null; stale: boolean; notice: string; tries: number };
export type Ground = { id: string; text: string; day?: string; session_id?: string; at?: string; mine?: boolean };
export type Entry = { id: string; kind: "day" | "review"; first_day: string; last_day: string; title: string; body: string;
  mood: string; grounds: Ground[] };
type Choice = { day: string; said: number; written: boolean };
export type Shelf = { days: Choice[]; months: Choice[] };

export const TOPICS: Record<Topic, [string, string]> = {
  dates: ["记下的日子", "生日、纪念日快到时，还有春节、中秋这样的节日"], plans: ["说好的事", "你提过的计划到了那天"],
  worries: ["你的心事", "你说过难受或紧张，隔一阵问候一句"], silence: ["很久没聊", "四天以上没说话时，只提一次"],
  weather: ["变天的时候", "你的城市要下雨、下雪或突然降温时。先选好城市"],
};

export const rulesOf = ({ day, journal, care, weekly, quiet_from, quiet_to, topics, asks, share, care_paused, revision }: Rules): Rules =>
  ({ day, journal, care, weekly, quiet_from, quiet_to, topics, ...(asks && { asks }),
    ...(share !== undefined && { share }), ...(care_paused !== undefined && { care_paused }), ...(revision !== undefined && { revision }) });

export const sharing = (s: Switches) => Boolean(s.day && s.care && s.share && !s.care_paused);

export function lifeWrite(before: Life, change: Partial<Rules>, approve = false) {
  const rules = { ...rulesOf(before), ...change };
  const allowed = (rules.day || rules.journal || rules.care) && (approve || !before.stale);
  return { ...rules, model: allowed ? before.model?.key ?? "" : "" };
}

/* Subtract the entire round trip. A delayed status cannot carry an expired message back to the screen. */
export function noteTime(note: Pick<Note, "visible_seconds">, start: number, now: number) {
  const seconds = note.visible_seconds ?? 60;
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000 - Math.max(0, now - start)) : 0;
}

export const DAYS = ["一", "二", "三", "四", "五", "六", "日"];
export function askWhen(a: Pick<Ask, "days" | "hour">) {
  const which = a.days.length === 0 || a.days.length === 7 ? "每天" : a.days.join() === "0,1,2,3,4" ? "工作日" : a.days.join() === "5,6" ? "周末"
    : "每周" + a.days.map(d => DAYS[d]).join("、");
  return which + " " + a.hour + " 点后";
}

/* How often the model is asked, in the words of someone who pays for it. */
export function costWords(s: Rules) {
  const parts = [s.day && "作息每天 1 次", s.journal && "日记每天最多 1 次，月初多 1 次回顾", s.care && !s.care_paused && "主动关心每周最多 " + s.weekly + " 次" + (s.asks?.length ? "，你自己定的另算" : "")];
  return parts.filter(Boolean).join("，");
}
/* What leaves this computer, for exactly the parts that are on. */
export function sentWords(s: Switches) {
  const parts = [s.day && "作息会用到设定、心情、昨天的安排和当天的日期天气", s.journal && "日记会用到当天你们的私聊",
    s.care && !s.care_paused && "主动关心只用起因那一句", sharing(s) && "分享兴趣取自想象日常"];
  return parts.filter(Boolean).join("，");
}

const two = (n: number) => String(n).padStart(2, "0") + ":00";
export const quietWords = (from: number, to: number) => from === to ? "全天都可以" : two(from) + " 到" + (from > to ? "第二天 " : " ") + two(to);

/* The light outside at an hour of the day. */
export function hourLight(at: string) {
  const h = Number(at.slice(0, 2)) + Number(at.slice(3)) / 60;
  return h < 5 ? "#7a78d8" : h < 9 ? "#f0a04e" : h < 16 ? "#4aa8dc" : h < 19.5 ? "#e8745c" : "#7a78d8";
}

/* On a phone only the hours around the present are open. */
export function nearHours(hours: Hour[]) {
  const now = hours.findIndex(h => h.when === "now");
  const from = Math.max(0, Math.min(now < 0 ? 0 : now, hours.length - 3));
  return new Set(hours.slice(from, from + 3).map(h => h.at));
}

/* Something for the owner to open with. It never pretends that they already asked. */
export const askAbout = (topic: string) => "你今天惦记的「" + topic + "」，跟我说说？";
export const askNow = (doing: string) => "你现在在忙「" + doing + "」吗？想听听看。";
export const offerPrompt = (draft: string, question: string) => draft.trim() ? draft : question;
export const monthName = (day: string) => Number(day.slice(5, 7)) + " 月";
