import { useEffect, useState } from "react";
import { api } from "../api";

// Pictures are private, so they are fetched with the owner's key and kept only while the window is unlocked.
const kept = new Map<string, string>();
addEventListener("anima-lock", () => { kept.forEach(url => URL.revokeObjectURL(url)); kept.clear(); });

/* A companion's tall picture. `version` changes whenever another one is hung. */
export function Portrait({ id, version, name }: { id: string; version: string; name: string }) {
  const [url, show] = useState(() => kept.get(version));
  useEffect(() => {
    let active = true;
    const known = kept.get(version);
    show(known);
    if (known) return;
    const lock = () => { active = false; show(undefined); };
    addEventListener("anima-lock", lock);
    api.picture("/souls/" + id + "/portrait").then(blob => {
      if (!active) return;
      const made = URL.createObjectURL(blob);
      kept.set(version, made);
      show(made);
    }).catch(() => {});
    return () => { active = false; removeEventListener("anima-lock", lock); };
  }, [id, version]);
  return <figure className="portrait">{url && <img src={url} alt={name + "的肖像"} draggable={false}/>}</figure>;
}
