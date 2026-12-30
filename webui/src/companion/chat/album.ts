import { useCallback, useEffect, useState } from "react";
import { api, type SoulProfile } from "../../api";
import type { DrawingPage } from "../../lib/pictures";

/* Pictures already seen in this window. They are private, so locking the window lets go of them. */
type Seen = { url: string; blob?: Blob };
const album = new Map<string, Seen>();
addEventListener("anima-lock", () => { album.forEach(p => { if (p.blob) URL.revokeObjectURL(p.url); }); album.clear(); });

export const pasted = (key: string, blob: Blob) => { const seen = { url: URL.createObjectURL(blob), blob }; album.set(key, seen); return seen; };
export const pastedUrl = (key: string, url: string) => { album.set(key, { url }); };
export const inAlbum = (key: string) => album.get(key);
/* The vault gives a picture its own name. What is on the screen stays the same. */
export const rename = (from: string, to: string) => { const seen = album.get(from); if (seen) album.set(to, seen); };

export async function fetchPicture(soul: string, id: string): Promise<Seen> {
  return album.get(id) ?? pasted(id, await api.picture("/souls/" + soul + "/pictures/" + id));
}
export async function fetchSticker(soul: string, id: string): Promise<Seen> {
  return album.get(id) ?? pasted(id, await api.picture("/souls/" + soul + "/stickers/" + id + "/picture"));
}

export function useDrawing(soul: SoulProfile) {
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
