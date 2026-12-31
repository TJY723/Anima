import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { api, type SoulProfile } from "../../api";
import { watchAlbum } from "../../lib/photoWall";
import type { DrawingPage } from "../../lib/pictures";

/* Only the active conversation owns cached server pictures. Unsent tray items live with their drafts. */
type Seen = { url: string; blob?: Blob };
const album = new Map<string, Seen>();
const pending = new Map<string, Promise<Seen>>();
const viewers = new Set<() => void>();
let version = 0, session = 0;
function forget(all = false) {
  ++version;
  if (all) ++session;
  pending.clear();
  for (const [key, seen] of album) {
    if (!all && !key.startsWith("pic_")) continue;
    album.delete(key);
    if (seen.blob) URL.revokeObjectURL(seen.url);
  }
}
addEventListener("anima-lock", () => forget(true));
watchAlbum(() => {
  forget();
  for (const refresh of viewers) refresh();
});

export function watchPicture(refresh: () => void) {
  viewers.add(refresh);
  return () => viewers.delete(refresh);
}

export const pasted = (key: string, blob: Blob) => { const seen = { url: URL.createObjectURL(blob), blob }; album.set(key, seen); return seen; };
export const pastedUrl = (key: string, url: string) => { album.set(key, { url }); };
export const inAlbum = (key: string) => album.get(key);
export const rename = (from: string, to: string) => {
  const seen = album.get(from);
  if (seen) { album.delete(from); album.set(to, seen); }
};

export async function fetchPicture(soul: string, id: string): Promise<Seen> {
  const known = album.get(id);
  if (known) return known;
  const key = soul + "/" + id;
  const waiting = pending.get(key);
  if (waiting) return waiting;
  const mine = version;
  const request = api.picture("/souls/" + soul + "/pictures/" + id).then(blob => {
    if (mine !== version) throw new DOMException("图片已失效", "AbortError");
    return pasted(id, blob);
  });
  pending.set(key, request);
  try { return await request; }
  finally { if (pending.get(key) === request) pending.delete(key); }
}
export async function fetchSticker(soul: string, id: string): Promise<Seen> {
  const known = album.get(id);
  if (known) return known;
  const mine = session;
  const blob = await api.picture("/souls/" + soul + "/stickers/" + id + "/picture");
  if (mine !== session) throw new DOMException("窗口已锁定", "AbortError");
  return album.get(id) ?? pasted(id, blob);
}

export function useDrawing(soul: SoulProfile) {
  useLayoutEffect(() => () => forget(), [soul.id]);
  const [page, keep] = useState<DrawingPage>();
  const path = "/souls/" + soul.id + "/drawing";
  const load = useCallback(() => api.get<DrawingPage>(path).then(p => { keep(p); return p; }), [path]);
  useEffect(() => {
    let active = true;
    keep(undefined);
    api.get<DrawingPage>(path).then(p => { if (active) keep(p); }).catch(() => undefined);
    return () => { active = false; };
  }, [path]);
  return { page, keep, load };
}
