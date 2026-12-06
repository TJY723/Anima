// Thin client for the JiuRecall REST API. Every write carries X-JiuRecall-Client (see server/security.py).

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, raw?: Blob): Promise<T> {
  const headers: Record<string, string> = {};
  if (method !== "GET") headers["X-JiuRecall-Client"] = "webui";
  let payload: BodyInit | undefined;
  if (raw) {
    payload = raw;
    headers["Content-Type"] = "application/octet-stream";
  } else if (body !== undefined) {
    payload = JSON.stringify(body);
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch("/api" + path, { method, headers, body: payload });
  } catch {
    throw new ApiError(0, "无法连接到 JiuRecall 服务，请确认它仍在运行");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `请求失败（${res.status}）`);
  return data as T;
}

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? "?" + str : "";
};

export const api = {
  get: <T>(path: string, params: Record<string, string | number | undefined | null> = {}) =>
    request<T>("GET", path + q(params)),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body ?? {}),
  put: <T>(path: string, body: unknown) => request<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, body),
  del: <T>(path: string) => request<T>("DELETE", path),
  upload: (file: File) =>
    request<{ upload_id: string; size: number; filename: string }>(
      "POST", "/uploads" + q({ filename: file.name }), undefined, file),
};

// ---------------------------------------------------------------- types (mirror server/app.py)

export interface Persona {
  name?: string;
  description?: string;
  personality?: string;
  scenario?: string;
  first_mes?: string;
  mes_example?: string;
  system_prompt?: string;
  post_history_instructions?: string;
  creator_notes?: string;
  speaking_style?: string;
  background?: string;
  tags?: string[];
  alternate_greetings?: string[];
  [k: string]: unknown;
}

export interface Grant {
  principal_id: string;
  principal_name: string;
  namespace_id: string;
  namespace_title: string;
  namespace_kind: string;
  can_read: number;
  can_propose: number;
  can_write: number;
}

export interface Character {
  id: string;
  name: string;
  archived: boolean;
  character_namespace_id: string;
  self_namespace_id: string;
  persona_version: number;
  persona: Persona;
  locked_fields: string[];
  grants?: Grant[];
  history?: { version: number; author: string; reason: string; created_at: string }[];
}

export interface Namespace {
  id: string;
  kind: string;
  title: string;
  owner_principal_id: string;
  owner_name: string;
  memory_count: number;
}

export interface Memory {
  id: string;
  namespace_id: string;
  namespace_title?: string;
  namespace_kind?: string;
  kind: string;
  content: string;
  realm: string;
  epistemic: string;
  temporal: string;
  importance: number;
  activation: number;
  pinned: number;
  locked: number;
  occurred_at: string | null;
  created_at: string;
  updated_at: string;
  current_version: number;
  supersedes_id?: string | null;
  score?: number;
  explanation?: Record<string, unknown>;
  sources?: { source_kind: string; source_id: string }[];
  history?: { version: number; author_kind: string; reason: string; created_at: string; snapshot: Memory }[];
  readers?: Grant[];
}

export interface Overview {
  stats: Record<string, number>;
  owner_id: string;
  global_namespace_id: string;
  data_dir: string;
  capabilities: Record<string, { available: boolean; reason?: string; formats?: string[] }>;
  recent_imports: Batch[];
}

export interface Batch {
  id: string;
  kind: string;
  source_name: string;
  created_at: string;
  reverted_at: string | null;
  live_events: number;
  stats: { inserted?: number; duplicates?: number; skipped?: number; conversations?: number; character_id?: string };
}

export interface Speaker {
  name: string;
  count: number;
  role_hint: string | null;
  sample: string;
  suggested: string;
}

export interface ImportPreview {
  format: string;
  filename: string;
  conversation_count: number;
  message_count: number;
  already_imported: number;
  conversations: { key: string; title: string; message_count: number; first_at: string | null; last_at: string | null }[];
  speakers: Speaker[];
  sample: { speaker: string; content: string; occurred_at: string | null }[];
  warnings: string[];
}

export interface ImportResult {
  import_batch_id: string;
  format: string;
  conversations: number;
  inserted: number;
  duplicates: number;
  skipped: number;
  warnings: string[];
}

export interface Session {
  id: string;
  platform: string;
  title: string;
  character_id: string | null;
  event_count: number;
  first_at: string | null;
  last_at: string | null;
}

export interface ChatEvent {
  id: string;
  role: string;
  content: string;
  occurred_at: string;
  time_estimated: number;
}
