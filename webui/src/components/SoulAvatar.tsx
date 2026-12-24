import type { CSSProperties } from "react";
import { lookOf, type Look } from "../lib/look";
import { useApp } from "../store";

/* What the owner chose for a companion, found by id or by name. Others keep the look of their name. */
export function useLook() {
  const { everyone } = useApp();
  return (name: string, id?: string): Look =>
    lookOf((id ? everyone.find(s => s.id === id) : everyone.find(s => s.name === name)) ?? { name });
}

/* The one mark of a companion or an app, the same on every page: their picture, or the first character of the name. */
export function SoulAvatar({ name, id, size = 30, look }: { name: string; id?: string; size?: number; look?: Look }) {
  const find = useLook();
  const { tone, avatar } = look ?? find(name, id);
  return <span className="soul-avatar" aria-hidden="true" data-tone={tone} style={{ "--size": size + "px" } as CSSProperties}>
    {avatar ? <img src={avatar} alt="" draggable={false}/> : <b>{Array.from(name.trim())[0]}</b>}
  </span>;
}
