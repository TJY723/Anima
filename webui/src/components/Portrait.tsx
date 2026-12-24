import { useEffect, useState } from "react";
import { api } from "../api";

// Pictures are private, so they are fetched with the owner's key and kept only while the window is unlocked.
const kept = new Map<string, string>();
addEventListener("anima-lock", () => { kept.forEach(url => URL.revokeObjectURL(url)); kept.clear(); });

/* A companion's tall picture. `version` changes whenever another one is hung. */
export function Portrait({ id, version, name }: { id: string; version: string; name: string }) {
  const [url, show] = useState(() => kept.get(version));
  useEffect(() => {
    const known = kept.get(version);
    show(known);
    if (known) return;
    let active = true;
    api.picture("/souls/" + id + "/portrait").then(blob => {
      const made = URL.createObjectURL(blob);
      kept.set(version, made);
      if (active) show(made);
    }).catch(() => {});
    return () => { active = false; };
  }, [id, version]);
  return <figure className="portrait">{url && <img src={url} alt={name + "的肖像"} draggable={false}/>}</figure>;
}
