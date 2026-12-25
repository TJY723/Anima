import type { ModelPreset, ProviderKind } from "../api";

export type ModelDraft = { preset: string; name: string; kind: ProviderKind; base_url: string; api_key: string; model: string };
export const NO_MODEL: ModelDraft = { preset: "", name: "", kind: "openai_compatible", base_url: "", api_key: "", model: "" };

/* The common four come first, the rest wait behind one button. */
export const SHOWN_FIRST = 4;

/* Choosing another service always starts with an empty key, so one never reaches the wrong address. */
export const ofPreset = (p: ModelPreset): ModelDraft =>
  ({ preset: p.id, name: p.name, kind: p.kind, base_url: p.base_url, api_key: "", model: p.id === "lmstudio" ? "" : p.suggested_model });

const onThisComputer = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])([:/]|$)/i.test(url);
export const needsKey = (d: ModelDraft) => !!d.preset && d.preset !== "custom" && d.kind !== "ollama" && !onThisComputer(d.base_url);

export function readyToTry(d: ModelDraft) {
  if (!d.preset || !d.name.trim() || !d.base_url.trim()) return false;
  return !needsKey(d) || !!d.api_key.trim();
}

export const connectBody = ({ preset: _, ...d }: ModelDraft, use: boolean) =>
  ({ ...d, name: d.name.trim(), base_url: d.base_url.trim(), api_key: d.api_key.trim(), model: d.model.trim(), use });
export type Connected = { provider: { id: string; name: string }; model: string; models: string[]; latency_ms: number; search?: boolean };
