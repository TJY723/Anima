import type { Feelings, Pending } from "./feelings";

// Keep the description tied to the current reading. A past event alone
// is neither an active feeling nor a reason to reopen a conversation.
const moods: Record<string, string> = {
  care: "有些牵挂你。想听听你过得怎么样，也尊重你想安静一会儿的心情。",
  loss: "心里有些沉重。想陪你待一会儿，不急着找能安慰你的话。",
  joy: "很想和你分享这份高兴，也好奇哪一刻最让你开心。",
  thanks: "心里暖暖的，愿意接着听你说。",
  warm: "有种被理解的踏实感，也更愿意把自己的想法说给你听。",
  mixed: "既替你开心，也有点放心不下。两种感受都在。",
  friction: "心里有些不好受。想先听明白，你最介意的究竟是哪一点。",
  miss: "在意让你落空的那份期待，想弄清楚现在能补上什么。",
  distance: "愿意给你留出安静的空间，等你想说的时候再听。",
  apology: "愿意继续聊，心里还有一点犹豫。",
  tentative: "有靠近的意愿，也有些犹豫。想听听你怎么看这件事。",
  resume: "愿意陪你聊下去，从你想说的地方开始。",
  repair: "心里轻松，能坦然和你聊眼前的事。",
  relief: "放心了一些，想听听你现在的感受。",
  plan: "对一起要做的事有些期待，具体怎么安排愿意和你商量。",
  delay: "愿意给计划留出余地，不急着敲定时间。",
  kept: "对这份约定感到踏实，愿意继续一起做下去。",
  letdown: "心里有些失落，也愿意听你的难处。",
  boundary: "感到自己的界限被尊重，相处起来很安心。",
  focus: "注意力在手头的问题上，想和你一起把关键的地方想清楚。",
  return: "很高兴见到你，正想听听你有什么想聊的。",
  uncertain: "有句话还拿不准是什么意思，想先听听你的解释。",
};

function concern(t: Pending) {
  const topic = t.topic_label;
  if (t.kind === "space") return "你想安静一会儿，先不追问。";
  if (t.kind === "repair") {
    if (t.cause === "apology") return "听到了道歉，分歧还没说开。";
    if (t.cause === "tentative") return "有和好的意愿，还有些话需要说清楚。";
    return t.cause === "miss" ? "让你失望的事还有待回应。" : "你们之间还有没说开的分歧。";
  }
  if (t.kind === "plan") {
    const label = topic ? "关于" + topic + "的约定" : "你们的约定";
    return label + (t.status === "overdue" ? "，结果待确认。" : "，还在计划中。");
  }
  if (t.cause === "loss") return "还惦记着你正面对的那份失落。";
  if (t.topic === "sleep") return "最挂心的是你现在睡得好不好。";
  return topic ? "还惦记着你在" + topic + "方面的近况。" : "还惦记着你现在过得怎么样。";
}

function presentAttitude(f: Feelings) {
  if (!f.enabled || f.locked) return "";
  const pending = f.threads.find(t => !t.inferred);
  if (pending?.kind === "space") return "给你留出空间，由你决定聊什么、聊多久。";
  if (pending?.kind === "repair") {
    if (pending.cause === "apology" || pending.cause === "tentative")
      return "愿意听你解释，先确认彼此的意思。";
    return "在意你的感受，想先弄清哪里没听懂，不抢着辩解。";
  }
  if (pending?.kind === "care") return pending.cause === "loss"
    ? "愿意安静地陪你，不催你振作。" : "想关心你，又怕问得太多。";
  if (pending?.kind === "plan") return "把约定放在心上，同时尊重你自己的进度。";
  if (f.inferred) return "";
  switch (f.current) {
    case "joy": case "warm": case "kept": return "愿意主动分享想法，也想听听你最看重的部分。";
    case "focus": return "愿意和你一起推敲，意见不同时也会直说。";
    case "mixed": case "uncertain": return "先听你的解释，没把握的地方不替你下结论。";
    case "repair": case "relief": return "能放松地和你聊眼前的事，不反复追问。";
    default: return "";
  }
}

export function homeAttitude(f: Feelings, initiative: "auto" | "listen" | "idea" | "opinion") {
  return presentAttitude(f) || {
    listen: "先听你说完，等你想讨论时再提建议。",
    idea: "有合适的机会，会主动给你一个新思路。",
    opinion: "有不同意见时，会说出自己的理由。",
    auto: "愿意听听你的意思，再决定要不要提建议。"
  }[initiative];
}

function currentThought(f: Feelings) {
  if (f.felt?.why) return f.felt.why;
  if (f.inferred) return "这只是对语气的一种推测，真实含义还需要确认。";
  if (f.current === "joy" && f.topic) {
    const topics: Record<string, string> = { study: "学业", project: "项目", creative: "创作", work: "工作" };
    if (topics[f.topic]) return "为你在" + topics[f.topic] + "上的好消息开心。";
  }
  if (f.current === "care" && f.topic && f.threads.some(t => t.kind === "care" && t.topic === f.topic && !t.inferred)) {
    if (f.topic === "sleep") return "惦记着你有没有睡好。想问一声，又怕打扰你休息。";
    if (f.topic === "health") return "有些放心不下你的身体。想听听你现在感觉怎么样。";
    if (f.topic === "study") return "有点担心你在学习上的压力，想听听哪里最让你费心。";
    if (f.topic === "project") return "在意你做这个项目时的感受，想听你说说最费劲的部分。";
  }
  return moods[f.current] || (!f.last_at && f.reason) || "此刻心绪平稳，可以专心听你说。";
}

export function presentState(f: Feelings) {
  if (!f.enabled) return { lead: "", others: [], summary: "未启用心境。可以在伙伴设置里开启。", intensity: "", stance: "", concerns: [] };
  if (f.locked) return { lead: f.reason, others: [], summary: f.reason || "当前使用固定心境。", intensity: "", stance: "", concerns: [] };
  const concerns = [...new Set(f.threads.map(t => (t.inferred ? "待确认 · " : "") + concern(t)))];
  const intensity = !f.current && !f.felt || f.inferred ? "" :
    f.strength >= .7 ? "感受强烈" : f.strength >= .35 ? "感受清晰" : "感受轻微";
  const summary = currentThought(f);
  const match = !f.inferred && f.threads.find(t =>
    !t.inferred && (!f.current || (t.cause === f.current && (!f.topic || t.topic === f.topic))));
  // The reason TA gave says more than a line written in advance.
  const lead = f.felt?.why ? f.felt.why : match ? concern(match) : f.current ? summary : "";
  return { lead, others: concerns.filter(line => line !== lead), summary, concerns, intensity, stance: presentAttitude(f) };
}

type Insight = { active: boolean; excluded: boolean; retention: string; category: string };

export function visibleInsights<T extends Insight>(items: T[], firstCategory?: string) {
  const selected: T[] = [];
  for (const item of items) {
    if (!item.active || item.excluded || item.retention === "past") continue;
    if (selected.some(i => i.category === item.category)) continue;
    if (item.category === firstCategory) selected.unshift(item);
    else if (selected.length < 3) selected.push(item);
    if (selected.length >= 3 && (!firstCategory || selected[0].category === firstCategory)) break;
  }
  return selected.slice(0, 3);
}
