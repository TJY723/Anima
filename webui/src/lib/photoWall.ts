/* Only an invalidation signal crosses windows. Keep picture IDs, bytes and captions private. */
const changed = "anima-album-change";

export function notifyAlbumChange() {
  window.dispatchEvent(new Event(changed));
  try {
    const channel = new window.BroadcastChannel(changed);
    channel.postMessage(null);
    channel.close();
  } catch { /* A restricted window still refreshes on focus. */ }
}

export function watchAlbum(refresh: () => void) {
  const invalidate = () => refresh();
  window.addEventListener(changed, invalidate);
  let channel: BroadcastChannel | undefined;
  try {
    channel = new window.BroadcastChannel(changed);
    channel.onmessage = invalidate;
  } catch { /* The current window still receives the event. */ }
  return () => {
    window.removeEventListener(changed, invalidate);
    channel?.close();
  };
}

export type Photo = { id: string; event_id: string; made_by: "owner" | "soul"; alt: string; occurred_at: string };
export type Album = { month: string; months: string[]; items: Photo[]; more: boolean; next: number | null };

export const photoSource = (photo: Photo, name: string) => photo.made_by === "owner" ? "你的照片" : name + "的画作";

const isMonth = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
export function resolveAlbum(page: Album, month: string, before: number) {
  const next = page?.next;
  if (!page || month && page.month !== month || !Array.isArray(page.months) || !page.months.every(isMonth)
    || !Array.isArray(page.items) || (page.items.length && !isMonth(page.month))
    || page.more !== (next != null) || next != null && (!Number.isSafeInteger(next) || next <= 0 || before && next >= before)
    || page.items.some(photo => !/^pic_[a-zA-Z0-9_-]+$/.test(photo.id) || typeof photo.alt !== "string"
      || !["owner", "soul"].includes(photo.made_by) || !Number.isFinite(Date.parse(photo.occurred_at)))) {
    throw new Error("照片列表已变化，请重新读取。");
  }
  return page;
}

export type Point = { x: number; y: number };
export type PhotoView = Point & { scale: number };
type Box = { width: number; height: number; frameWidth?: number; frameHeight?: number };
export const original: PhotoView = { scale: 1, x: 0, y: 0 };

export function boundView(v: PhotoView, box: Box) {
  const scale = Math.max(1, Math.min(4, v.scale));
  if (scale === 1) return original;
  const limit = (n: number, size: number, frame = size) => {
    const max = (size * scale - frame) / 2;
    return max > 0 ? Math.max(-max, Math.min(max, n)) : 0;
  };
  return { scale, x: limit(v.x, box.width, box.frameWidth), y: limit(v.y, box.height, box.frameHeight) };
}

/* Hold the same point under the midpoint of two fingers while zooming. */
export function zoomView(v: PhotoView, target: number, box: Box, at: Point = { x: 0, y: 0 }) {
  const scale = Math.max(1, Math.min(4, target)), ratio = scale / v.scale;
  return boundView({ scale, x: at.x + (v.x - at.x) * ratio, y: at.y + (v.y - at.y) * ratio }, box);
}

export const swiped = (scale: number, dx: number, dy: number) =>
  scale === 1 && Math.abs(dx) >= 45 && Math.abs(dx) > Math.abs(dy) * 1.35 ? (dx < 0 ? 1 : -1) : 0;
