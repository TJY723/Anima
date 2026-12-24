import type { CompiledContextSection, ModelsConfig, RoleBinding } from "../api";

export function adviceForTurn(sections: Pick<CompiledContextSection, "id" | "text">[]) {
  const lines = sections.find(s => s.id === "relationship")?.text.split("\n") ?? [];
  const field = (label: string) => lines.find(s => s.startsWith(label + "："))?.slice(label.length + 1);
  return [field("这一次优先") || field("回应倾向"), field("说话方式")].filter((s): s is string => !!s);
}

export type RecallMode = "auto" | "eco" | "deep";

export function modelDestinations(roles: Partial<ModelsConfig["roles"]>, mode: RecallMode) {
  const active = roles.chat || roles.extraction;
  if (!active) return [];
  const destination = (role: string, model: RoleBinding) => ({
    role, id: model.provider_id, name: model.provider_name, url: model.base_url, model: model.model,
  });
  const result = [destination(roles.chat ? "对话" : "整理", active)];
  if (mode !== "eco") {
    if (roles.embedding) result.push(destination("向量", roles.embedding));
    if (roles.rerank) result.push(destination("重排", roles.rerank));
  }
  return result;
}
