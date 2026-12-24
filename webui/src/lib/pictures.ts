/* Pictures in the chat. What a picture shows stands in words behind the owner's line, so that the
   companion remembers it. On the page the picture itself takes the place of those words. */
export type Shot = { id: string; alt: string };
export type Service = { name: string; model: string; url: string; key: string };
export type DrawingPage = { enabled: boolean; looks: string; style: string; daily: number; left: number; revision: number;
  hand: Service | null; ready: boolean; eyes: Service | null };
export type Drawn = { id: string | null; alt: string; data: string | null };

export const MOST = 3;
export const STYLES: [string, string][] = [["", "随画面"], ["film", "胶片"], ["watercolor", "水彩"], ["ink", "水墨"], ["anime", "动画"], ["sketch", "铅笔"], ["clay", "黏土"]];
export const DAILY = [3, 5, 10, 20];

/* The owner's own words, without what was written behind them about the pictures. */
export const ownWords = (said: string | undefined, shots: Shot[] | undefined) =>
  !said ? "" : shots?.length ? said.replace(/(?:\s*［图片(?:：[^］]*)?］)+\s*$/, "") : said;

export function fitInside(width: number, height: number, longest: number) {
  const scale = Math.min(1, longest / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/* A picture pasted or dropped comes with other things around it. */
export const imagesIn = (files: Iterable<File> | null | undefined) => [...files ?? []].filter(f => f.type.startsWith("image/"));
