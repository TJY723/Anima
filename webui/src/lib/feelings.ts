export const dispositions = {
  auto: "跟随角色", balanced: "自然", gentle: "温柔", frank: "坦率", calm: "含蓄", playful: "活泼",
} as const;
export type Disposition = keyof typeof dispositions;
export type Pending = {
  kind: "care" | "space" | "repair" | "plan"; topic: string; topic_label: string;
  since: string; due: string | null; status: "overdue" | "open"; cause: string; inferred: boolean;
};
export type Moment = {
  id: string; at: string; session_id: string; kind: string; label: string; reason: string; mood: string;
  original: string; ignored: boolean; excluded: boolean; calibrated: boolean; excerpt: string;
  correction: string | null; origin: "local" | "model" | "manual"; topic_label: string; platform: string;
};
export type Tint = "warm" | "bright" | "soft" | "still" | "cool" | "low" | "fierce";
export type ArcPoint = { mood: string; at: string | null; why?: string; tint?: Tint };
export type FeelingPage = { timeline: Moment[]; more: boolean };
export type Feelings = FeelingPage & {
  enabled: boolean; locked: boolean; paused: boolean; setting: Disposition; disposition: Exclude<Disposition,"auto">;
  mood: string; reason: string; current: string; topic: string; pending: Pending | null; threads: Pending[];
  trajectory?: ArcPoint[];
  /* Read by the model from the whole exchange, in the companion's own words. Older readings only match phrases. */
  felt?: { id: string; mood: string; why: string; tint: Tint; at: string } | null;
  trust: number; warmth: number; strength: number;
  last_at: string | null; inferred: boolean; choices: Record<string, { label: string; mood: string }>;
};
export type ResponsePreview = {
  method: string; step: string; disposition: Disposition; intent: string; direction: string; why: string; example: string;
  impression: string; attitude: string; voice: string; current: string;
};

export function previewKey(path: string, data: { revision: number; messages: number; feelings: Feelings }) {
  const f = data.feelings;
  return JSON.stringify([path, data.revision, data.messages, f.current, f.last_at, f.mood, f.disposition, f.locked,
    f.enabled, f.pending?.kind, f.pending?.status, f.pending?.cause, f.timeline[0]?.id, f.threads, f.paused]);
}

export function displaySource(item: Moment) {
  if (item.ignored) return item.excluded ? "原话已忽略" : "已忽略";
  if (item.correction || item.origin === "manual") return "已修正";
  return item.origin === "model" ? "模型推测" : "自动识别";
}

export function pendingText(thread: Pending) {
  if (thread.kind === "space") return "留点空间，等对方先开口";
  if (thread.kind === "repair") {
    if (thread.cause === "apology") return "听到了道歉，还没确认和好";
    if (thread.cause === "tentative") return "有了和好的意愿，仍在磨合";
    return "有些话还没说开";
  }
  if (thread.kind === "care") return thread.inferred ? "也许需要一句问候" :
    thread.cause === "loss" ? "留意最近的失落" : "惦记着" + (thread.topic_label || "最近的情况");
  const subject = thread.topic_label ? "关于" + thread.topic_label + "的约定" : "之前的约定";
  return subject + (thread.status === "overdue" ? "，结果待确认" : "还在计划中");
}

// This copy is a private explanation of the state. It never enters a model prompt.
const feelingsCopy: Record<string, [string, string]> = {
  care: ["还惦记着上次说的事。", "再见面时可以轻声问候，想聊别的就换个话题。"],
  loss: ["那件事，还有些难过。", "先听你说，留点安静的时间。"],
  joy: ["上次的好消息，还让人高兴。", "先一起高兴一会儿，不急着安排下一步。"],
  thanks: ["收到了那声谢谢。", "自然接话，不凭一句客气话判断关系。"],
  warm: ["那份被理解的感觉还在。", "可以自然地接着聊，也愿意说说自己的感受。"],
  mixed: ["开心之外，也有点放不下。", "两种感受都值得听，不急着劝人往好处想。"],
  friction: ["有些话，还没说开。", "先弄清哪里没听懂，等双方都愿意再接着说。"],
  miss: ["上次没等到回应的事，还在心上。", "先承认让人等候的感受，再看能做些什么。"],
  distance: ["这会儿，先留点空间。", "等对方想开口，先不追问。"],
  apology: ["听到了道歉，还在慢慢消化。", "愿意继续聊，也给彼此一点时间。"],
  tentative: ["愿意靠近一点，分歧还在。", "慢慢说清楚，不急着替彼此下结论。"],
  resume: ["这段对话可以继续了。", "愿意接着聊，留给对方决定从哪儿开始。"],
  repair: ["误会解开，松了一口气。", "可以重新接话，不把旧分歧带到每次对话里。"],
  relief: ["听到近况好转，放心了些。", "上次的难处有了变化，接着聊眼前的事。"],
  plan: ["还记得一起说好的事。", "再聊到这件事时，确认彼此的安排。"],
  delay: ["原来的安排有了变化。", "给彼此留点余地，想继续时再约。"],
  kept: ["说好的事，有了着落。", "记得这次兑现，也珍惜下一次约定。"],
  letdown: ["上次的期待，有点落空。", "愿意先听原因，不凭沉默揣测动机。"],
  boundary: ["能被尊重，让人安心。", "相处时继续留意彼此的边界。"],
  focus: ["正专心琢磨手头的事。", "一起验证想法，也会提出不同意见。"],
  return: ["又见面了。", "从当下接着聊，不追问去向。"],
  uncertain: ["有句话，还拿不准。", "先听接下来怎么说，不急着下判断。"],
};

export function cardText(f: Feelings) {
  const status = f.paused ? "已暂停学习" : f.locked ? "已锁定" : f.inferred ? "模型推测" : "来自相处";
  if (!f.enabled) return { title: "心境已关闭", body: "可在伙伴设置的功能与模块中开启。", status: "已关闭" };
  if (f.locked) return { title: "心境已锁定", body: "可在伙伴设置中解除锁定。", status };
  if (f.felt) return { title: f.felt.why || "刚聊完，心里是这个感觉。", body: "从最近几句对话里来的，会随时间慢慢淡下去。", status };
  const next = f.pending;
  if (f.inferred) return { title: "上次的话，可能还有另一层意思。", body: "这只是一次推测，可以随时修改或忽略。", status };
  if (next?.kind === "care" && next.topic_label && !next.inferred && next.cause !== "loss" && ["care","","return"].includes(f.current)) {
    return { title: next.topic === "sleep" ? "后来，休息得好些了吗？" : "还有些挂念上次提到的" + next.topic_label + "。",
      body: next.topic === "sleep" ? "还惦记着上次没睡好的事。再见面时，会先听你想聊什么。" : feelingsCopy.care[1], status };
  }
  if (next && (!f.current || f.current === "return")) {
    return { title: pendingText(next) + "。", body: next.kind === "plan" ? "过了约定的日子，也会先确认发生了什么。" :
      "先看这次想聊什么，不强行提起旧事。", status };
  }
  if (f.current && feelingsCopy[f.current]) return { title: feelingsCopy[f.current][0], body: feelingsCopy[f.current][1], status };
  if (f.last_at) return { title: "先前的心情渐渐平静了。", body: "经历还在，情绪会随着时间缓和。", status: f.paused ? status : "已缓和" };
  return { title: "我们还在慢慢熟悉。", body: "保存私聊后，反复提到的偏好会逐渐形成印象。", status: f.paused ? status : "正在了解" };
}

export function arcPoints(f: Feelings) {
  const result: ArcPoint[] = [];
  if (!f.locked && f.enabled) {
    if (f.trajectory) result.push(...f.trajectory.slice().reverse());
    else for (const item of f.timeline) {
      if (!item.ignored && !item.excluded && !item.calibrated && result.at(-1)?.mood !== item.mood)
        result.push({ mood: item.mood, at: item.at });
      if (result.length >= 4) break;
    }
  }
  if (result[0]?.mood === f.mood) result.shift();
  return [...result.slice(0, 3).reverse(), { mood: f.mood, at: f.last_at, ...(f.felt && { why: f.felt.why, tint: f.felt.tint }) }];
}

// An arc can span more than the loaded page. Never open a neighbouring quote as its source.
export function arcSource(f: Feelings, point: { mood: string; at: string | null }) {
  if (!f.enabled || f.locked || !point.at) return;
  const matches = f.timeline.filter(item => !item.ignored && !item.excluded && !item.calibrated &&
    item.mood === point.mood && item.at === point.at);
  return matches.length === 1 ? matches[0] : undefined;
}
