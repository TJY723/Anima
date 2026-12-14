// Count local calendar days, including across daylight saving changes.
export function localDate(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("-");
}

const day = (iso: string) => Date.parse(iso + "T00:00:00Z") / 86400000;

export function deadline(start: string | null, due: string, today: string) {
  const left = day(due) - day(today);
  const span = start ? day(due) - day(start) : 0;
  const elapsed = span > 0 ? Math.max(0, Math.min(100, Math.round((1 - left / span) * 100)))
    : start ? (left <= 0 ? 100 : 0) : null;
  const label = left === 0 ? "今天到期" : left < 0 ? "已逾期 " + (-left) + " 天" : "还剩 " + left + " 天";
  return { elapsed, label, left };
}
