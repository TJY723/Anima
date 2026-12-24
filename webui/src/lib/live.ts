/* Words arrive from a model in lumps. On the page they come at an even pace, a little faster when many are waiting. */
export function pace(shown: number, total: number, seconds: number, done: boolean) {
  const waiting = total - shown;
  if (waiting <= 0) return total;
  const perSecond = Math.max(done ? 42 : 26, waiting / (done ? .4 : .9));
  return Math.min(total, shown + perSecond * Math.min(seconds, .1));
}

const cut = "Segmenter" in Intl ? new Intl.Segmenter("zh", { granularity: "grapheme" }) : undefined;
/* What a reader sees as one character stays one, also a flag or a family. */
export const letters = (text: string) => cut ? Array.from(cut.segment(text), s => s.segment) : Array.from(text);

/* How much of what is on the page still stands when the text turned out differently. */
export function common(a: string[], b: string[]) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/* Lines of JSON, however the network cut them up. */
export function lineReader(each: (line: Record<string, unknown>) => void) {
  let rest = "";
  return (chunk: string) => {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line.trim()) each(JSON.parse(line) as Record<string, unknown>);
  };
}
