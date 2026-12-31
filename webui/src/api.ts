// Thin client for the Anima REST API. Every write carries X-Anima-Client (see server/security.py).

import type { Reminder } from "./lib/reminders";
import { lineReader } from "./lib/live";
import type { Shot } from "./lib/pictures";
import { notifyAlbumChange } from "./lib/photoWall";
import { forgetSession, ownerHeaders } from "./access";
import type { Appearance } from "./lib/look";
import type { Receipt } from "./lib/talk";
import type { Level } from "./lib/time";
import type { Checked, Continued, Correction } from "./lib/handoff";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown, raw?: Blob, signal?: AbortSignal): Promise<T> {
  const headers = ownerHeaders();
  if (method !== "GET") headers["X-Anima-Client"] = "webui";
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
    res = await fetch("/api" + path, { method, headers, body: payload, redirect: "error", signal });
    if (res.status === 401) forgetSession();
  } catch {
    signal?.throwIfAborted();
    throw new ApiError(0, "无法连接到 Anima 服务，请确认它仍在运行");
  }
  const data = await res.json().catch(() => null);
  signal?.throwIfAborted();
  if (!res.ok) throw new ApiError(res.status, data?.message ?? `请求失败（${res.status}）`);
  if (method === "DELETE" && path.includes("/pictures/")
      || method === "POST" && /\/(?:conversation\/(?:stop|withdraw)|pictures\/draw)$/.test(path)) notifyAlbumChange();
  return data as T;
}

const q = (params: Record<string, string | number | undefined | null>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  const str = s.toString();
  return str ? "?" + str : "";
};

async function download(path: string, filename: string) {
  const res = await fetch("/api" + path, { headers: ownerHeaders(), redirect: "error" });
  if (res.status === 401) forgetSession();
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, data?.message ?? "无法下载文件，请检查服务和磁盘空间。");
  }
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.download = filename;
  link.href = url;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

async function picture(path: string): Promise<Blob> {
  const res = await fetch("/api" + path, { headers: ownerHeaders(), redirect: "error" });
  if (res.status === 401) forgetSession();
  if (!res.ok) throw new ApiError(res.status, "图片暂时打不开");
  return res.blob();
}

/* Sound comes back as it is. It is never kept anywhere but in this window. */
async function sound(path: string, body: unknown, signal?: AbortSignal): Promise<Blob> {
  let res: Response;
  try {
    res = await fetch("/api" + path, { method: "POST", signal, redirect: "error", body: JSON.stringify(body),
      headers: { ...ownerHeaders(), "X-Anima-Client": "webui", "Content-Type": "application/json" } });
  } catch { throw new ApiError(0, "无法连接到 Anima 服务，请确认它仍在运行"); }
  if (res.status === 401) forgetSession();
  if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => null))?.message ?? "声音暂时出不来，请稍后再试");
  return res.blob();
}

/* An answer that comes as lines of JSON. ``each`` gets them one by one, the last one is the whole result. */
async function lines<T>(path: string, body: unknown, each: (line: Record<string, unknown>) => void, signal: AbortSignal): Promise<T> {
  const lost = () => new ApiError(0, "和 Anima 的连接断开了，再试一次就能接上");
  let res: Response;
  try {
    res = await fetch("/api" + path, { method: "POST", signal, redirect: "error", body: JSON.stringify(body),
      headers: { ...ownerHeaders(), "X-Anima-Client": "webui", "Content-Type": "application/json" } });
  } catch { throw new ApiError(0, "无法连接到 Anima 服务，请确认它仍在运行"); }
  if (res.status === 401) forgetSession();
  if (!res.ok || !res.body) throw new ApiError(res.status, (await res.json().catch(() => null))?.message ?? `请求失败（${res.status}）`);
  let result: T | undefined, problem: string | undefined;
  const take = lineReader(line => {
    if (line.done) result = line.done as T;
    else if (!line.stopped && !line.error) each(line);
    else problem = line.stopped ? "已经停下" : String(line.message ?? "这句话没能处理完，请再试一次");
  });
  const reader = res.body.getReader(), decoder = new TextDecoder();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      take(decoder.decode(value, { stream: true }));
    }
  } catch { throw lost(); }
  if (problem) throw new ApiError(422, problem);
  if (!result) throw lost();
  return result;
}

/* A turn whose answer can be read while it is being written. ``say`` gets each new piece. */
const live = <T>(path: string, body: unknown, say: (piece: string) => void, signal: AbortSignal) =>
  lines<T>(path, body, line => { if (typeof line.say === "string") say(line.say); }, signal);

export const api = {
  download, picture, sound, live, lines,
  sendBytes: <T>(path: string, bytes: Blob, signal?: AbortSignal) => request<T>("POST", path, undefined, bytes, signal),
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
  owner_kind?: string;
  memory_count: number;
}

export interface Digest {
  scope_id: string;
  scope_kind: "global" | "character" | "agent";
  summary: string;
  highlights: string[];
  memory_count: number;
  generated_by: "local" | "llm";
  updated_at: string;
}

export interface AppToken {
  id: string;
  principal_id: string;
  principal_name?: string;
  principal_kind?: string;
  token?: string;
  token_prefix: string;
  label: string;
  created_at: string;
  last_used_at: string | null;
}

export interface Agent {
  id: string;
  name: string;
  principal_kind: string;
  slug: string;
  platform: string;
  category: "agent" | "plugin" | "app";
  description: string;
  namespace_id: string;
  auto_created: number;
  last_seen_at: string | null;
  memory_count: number;
  active_token_count?: number;
  share_global: boolean;
  can_write_global: boolean;
  archived: boolean;
  grants?: Grant[];
  tokens?: AppToken[];
  digest?: Digest;
}

export interface Memory {
  id: string;
  revision: number;
  can_unmerge?: boolean;
  deleted_at?: string | null;
  recent_access?: { name: string; at: string; action: string }[];
  namespace_id: string;
  namespace_title?: string;
  namespace_kind?: string;
  namespace_owner_id?: string;
  owner_kind?: string;
  owner_name?: string;
  source_platform?: string;
  source_agent_id?: string | null;
  kind: string;
  content: string;
  realm: string;
  epistemic: string;
  temporal: string;
  importance: number;
  stability?: number;
  activation: number;
  recall_count?: number;
  last_recalled_at?: string | null;
  emotion_tag?: string;
  emotion_intensity?: number;
  source_channel?: string;
  clarity_state?: "pinned" | "vivid" | "fading" | "dormant";
  woken_from_dormant?: boolean;
  visibility?: "private" | "shareable" | "public";
  pinned: number;
  /* What the owner chose, if anything, and the level that follows. */
  tier?: "milestone" | "habit" | "daily" | null;
  /* Words that bring it back, one per line. "*" means it always goes along. */
  cues?: string;
  level?: Level;
  locked: number;
  occurred_at: string | null;
  created_at: string;
  updated_at: string;
  current_version: number;
  supersedes_id?: string | null;
  score?: number;
  explanation?: Record<string, unknown>;
  sources?: { source_kind: string; source_id: string }[];
  source_events?: { id: string; session_id: string; role: string; content: string; occurred_at: string }[];
  egress?: EgressEntry[];
  history?: { version: number; author_kind: string; reason: string; created_at: string; snapshot: Memory }[];
  readers?: Grant[];
}

export interface VectorStats {
  configured: boolean;
  model_key: string | null;
  total_memories: number;
  embedded_memories: number;
  total_chunks: number;
  embedded_chunks: number;
}

export interface KnowledgeCollection {
  id: string;
  kind: string;
  title: string;
  description: string;
  created_at: string;
  document_count: number;
  grants: { principal_id: string; principal_name: string; principal_kind: string; can_read: number; can_write: number }[];
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  source_kind: string;
  current_version: number;
  index_state: string;
  size: number;
  sha256: string;
  mime: string;
  chunk_count: number;
  embedded_chunks?: number;
  collection_ids: string[];
  created_at: string;
  chunks?: { id: string; ordinal: number; content: string; token_count: number }[];
}

export interface KnowledgeHit {
  id: string;
  ordinal: number;
  content: string;
  document_id: string;
  document_title: string;
  collection_id: string;
  collection_title: string;
  score: number;
  lexical_score?: number;
  semantic_score?: number;
  rerank_score?: number;
}

export interface HistoryHit {
  event_id: string;
  session_id: string;
  session_title: string;
  source_platform: string;
  channel_label?: string;
  occurred_at: string;
  matched_content: string;
  snippet: string;
  score: number;
  rerank_score?: number;
}

export interface CompiledContextSection {
  id: string;
  label: string;
  count: number;
  tokens: number;
  text: string;
  /* What really stands in this part, by id. */
  refs?: string[];
}

export interface CompiledContext {
  mode: "eco" | "deep";
  audience?: "dm" | "group" | "public";
  budget_tokens: number;
  estimated_tokens: number;
  sections: CompiledContextSection[];
  text: string;
  woken_memory_ids: string[];
  dormant_skipped: number;
}

export type Audience = "dm" | "group" | "public";

export interface ModuleSpec {
  id: string;
  version: number;
  label: string;
  description: string;
  depends_on: string[];
  toggleable: boolean;
}

export interface SoulPreset {
  id: string;
  label: string;
  tagline: string;
  soul_type: "character" | "assistant";
  default_mode: "eco" | "deep";
  will_autonomy: "passive" | "suggest" | "proactive";
  modules: Record<string, boolean>;
}

export interface InfraGuarantee {
  id: string;
  label: string;
  description: string;
}

export interface ModuleSpecsResponse {
  infrastructure: InfraGuarantee[];
  modules: ModuleSpec[];
  presets: SoulPreset[];
}

export interface SoulGoal {
  id: string;
  principal_id: string;
  kind: "goal" | "intention" | "preference";
  title: string;
  detail: string;
  status: "active" | "paused" | "completed" | "dismissed";
  priority: number;
  autonomy_hint: "passive" | "suggest" | "proactive";
  locked: boolean;
  created_at: string;
  updated_at: string;
}

export interface WillState {
  enabled: boolean;
  autonomy: "passive" | "suggest" | "proactive";
  note?: string;
  goals: SoulGoal[];
}

export interface CoreValueItem {
  id: string;
  rule: string;
  priority: number;
  locked: boolean;
}

export interface SimulateResult {
  soul_id: string;
  soul_name: string;
  audience: Audience;
  mode_requested: "auto" | "eco" | "deep";
  runtime_mode: "eco" | "deep";
  generated_by: "llm" | "dry_run" | "local";
  reply: string;
  /* The words as they are kept, with what the pictures show. */
  said: string;
  /* The message asked about the past. How well is it remembered? */
  asked?: "none" | "vague" | "faint" | "clear" | "known" | null;
  pictures: Shot[];
  /* The owner asked to see something, and the companion may draw it. */
  draw: boolean;
  /* The companion may put a sticker behind these words. */
  sticker: boolean;
  /* What this message asked to be reminded of, as it was understood. */
  reminders?: Reminder[];
  turn: string;
  saved: { session_id: string | null; mine: string | null; answer: string | null } | null;
  receipt: Receipt | null;
  /* Newer servers only. */
  continuity?: Continued;
  evidence_check?: Checked;
  correction?: Correction;
  decision: {
    runtime_mode: "eco" | "deep";
    auto_escalated: boolean;
    escalation_reason: string;
    blocked_private_count: number;
    woken_count: number;
    active_modules: string[];
    will_autonomy?: "passive" | "suggest" | "proactive";
    will_note?: string;
    active_goals: SoulGoal[];
  };
  compiled_context: CompiledContext;
  memories: Memory[];
  knowledge: KnowledgeHit[];
  history: HistoryHit[];
  meta: RecallResponse["meta"];
}

export interface CostSummary {
  days: number;
  calls: number;
  tokens_in: number;
  tokens_out: number;
  total_tokens: number;
  estimated_rmb: number;
  zero_cost_local: boolean;
  note: string;
  breakdown: {
    provider: string;
    model: string;
    purpose: string;
    tokens_in: number;
    tokens_out: number;
    calls: number;
    estimated_rmb: number;
  }[];
}

export interface RecallResponse {
  mode: "auto" | "eco" | "fast" | "deep";
  runtime_mode?: "eco" | "deep";
  audience?: Audience;
  as_principal_id: string;
  query: string;
  readable_namespaces: string[];
  readable_collections: string[];
  soul?: SoulProfile | null;
  summaries: { global?: Digest; own?: Digest };
  memories: Memory[];
  knowledge: KnowledgeHit[];
  history: HistoryHit[];
  compiled_context?: CompiledContext;
  hits: Memory[];
  meta: {
    mode: "auto" | "eco" | "fast" | "deep";
    runtime_mode?: "eco" | "deep";
    audience?: Audience;
    auto_escalated?: boolean;
    escalation_reason?: string;
    blocked_private_count?: number;
    budget_tokens?: number;
    estimated_tokens?: number;
    latency_ms: number;
    embedding_used: boolean;
    embedding_model: string | null;
    rerank_used: boolean;
    rerank_model: string | null;
    dormant_skipped?: number;
    woken_count?: number;
    notes: string[];
  };
}

export interface SoulChannel {
  id: string;
  principal_id: string;
  platform: string;
  channel_key: string;
  label: string;
  audience: Audience;
  last_active_at: string | null;
  message_count: number;
  created_at: string;
}

export interface SoulAffect {
  mood: string;
  mood_note: string;
  warmth: number;
  trust: number;
  impression: string;
  locked: boolean;
  updated_at: string;
}

export interface SoulAffectHistory {
  id: string;
  principal_id: string;
  mood: string;
  mood_note: string;
  warmth: number;
  trust: number;
  impression: string;
  author: "user" | "dreaming" | "conversation" | "system";
  reason: string;
  source_event_ids: string[];
  created_at: string;
}

export interface SoulProfile {
  id: string;
  name: string;
  soul_type: "character" | "assistant";
  platform: string;
  category: string;
  description: string;
  /* There is something this companion would like to say first. */
  waiting?: boolean;
  appearance?: Appearance;
  preset: string;
  modules: Record<string, boolean>;
  default_mode: "eco" | "deep";
  affect_enabled: boolean;
  share_global: boolean;
  own_namespace_ids: string[];
  shared_project_namespace_ids?: string[];
  core_values: CoreValueItem[];
  self_narrative: string;
  will: WillState;
  affect: SoulAffect;
  affect_history?: SoulAffectHistory[];
  channels: SoulChannel[];
  memory_counts: {
    total: number;
    pinned: number;
    vivid: number;
    fading: number;
    dormant: number;
    own: number;
    self_lore: number;
  };
  digest?: Digest;
  persona?: Persona;
  persona_version?: number;
  character_namespace_id?: string;
  self_namespace_id?: string;
  slug?: string;
  namespace_id?: string;
  last_seen_at?: string | null;
}

export interface Overview {
  remote_mode: boolean;
  preview_mode: boolean;
  stats: Record<string, number>;
  owner_id: string;
  global_namespace_id: string;
  data_dir: string;
  capabilities: Record<string, { available: boolean; configured?: boolean; reason?: string; formats?: string[] }>;
  dreaming?: DreamStatus;
  vectors?: VectorStats;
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
  preference_suggestions?: string[];
  format: string;
  session_ids?: string[];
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

export type ProviderKind = "openai_compatible" | "ollama";

export interface ModelPreset {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  suggested_model: string;
  key_url: string;
  note: string;
}

export interface ModelProvider {
  id: string;
  name: string;
  kind: ProviderKind;
  base_url: string;
  key_hint: string;
  has_api_key: boolean;
  credential_error?: string;
  created_at: string;
  updated_at: string;
}

export interface RoleBinding {
  provider_id: string;
  provider_name: string;
  provider_kind: ProviderKind;
  base_url: string;
  model: string;
  temperature?: number;
}

export interface DreamPolicy {
  auto_extract: boolean;
  quiet_mode: boolean;
  paused: boolean;
  daily_token_budget: number;
  auto_admit_confidence: number;
  nightly_enabled: boolean;
  schedule_hour: number;
  read_moods?: boolean;
  off_peak_only?: boolean;
  fallback_to_eco_on_budget?: boolean;
  remember_own?: string;
  forget_own?: string;
  gather?: number;
  recall_count?: number;
}

export interface TodayUsage {
  tokens_in: number;
  tokens_out: number;
  total_tokens: number;
  calls: number;
}

export interface ModelsConfig {
  reply_target?: string | null;
  secret_backend: "windows" | "keyring" | "file" | "memory" | "custom";
  legacy_secret_file: boolean;
  presets: ModelPreset[];
  providers: ModelProvider[];
  roles: {
    extraction: RoleBinding | null;
    chat: RoleBinding | null;
    embedding: RoleBinding | null;
    rerank: RoleBinding | null;
    speech: RoleBinding | null;
    hearing: RoleBinding | null;
    vision: RoleBinding | null;
    drawing: RoleBinding | null;
  };
  policy: DreamPolicy;
  today_usage: TodayUsage;
  vectors?: VectorStats;
}

export interface EgressEntry {
  id: string;
  provider: string;
  model: string;
  purpose: string;
  item_refs?: string[];
  tokens_in: number | null;
  tokens_out: number | null;
  status: string;
  duration_ms?: number | null;
  error?: string | null;
  at: string;
}

export interface Candidate {
  id: string;
  change_set_id: string | null;
  namespace_id: string;
  namespace_title: string;
  namespace_kind: string;
  character_id: string | null;
  character_name: string | null;
  kind: string;
  content: string;
  realm: string;
  epistemic: string;
  temporal: string;
  importance: number;
  occurred_at: string | null;
  confidence: number;
  rationale: string;
  conflict_memory_id: string | null;
  conflict_memory: { id: string; content: string; temporal: string; epistemic: string; locked: number } | null;
  source_event_ids: string[];
  source_events: { id: string; role: string; content: string; occurred_at: string }[];
  status: string;
  created_at: string;
}

export interface ChangeSetItem {
  id: string;
  action: "create_memory" | "merge_memory" | "propose_candidate" | "expire_memory";
  target_id: string;
  before_version: number | null;
  after_version: number | null;
  added_sources: string[];
  detail: { content?: string; previous_content?: string; namespace_id?: string; kind?: string; rationale?: string; is_conflict?: boolean };
  created_at: string;
}

export interface ChangeSet {
  id: string;
  kind: string;
  character_id: string | null;
  summary: string;
  created_at: string;
  reverted_at: string | null;
  stats: {
    sessions_read?: number;
    events_read?: number;
    chunks_processed?: number;
    created?: number;
    merged?: number;
    candidates?: number;
    conflicts?: number;
    deduped?: number;
    tokens_in?: number;
    tokens_out?: number;
    stopped_reason?: string;
  };
  items?: ChangeSetItem[];
}

export interface DreamStatus {
  configured: boolean;
  extraction_model: RoleBinding | null;
  policy: DreamPolicy;
  today_usage: TodayUsage;
  unread_sessions: number;
  unread_events: number;
  pending_candidates: number;
  active_jobs: number;
  running: boolean;
  last_change_set: ChangeSet | null;
}

export interface DreamDashboard {
  status: DreamStatus;
  candidates: Candidate[];
  change_sets: ChangeSet[];
  jobs: { id: string; kind: string; state: string; attempts: number; created_at: string; finished_at: string | null; error: string | null }[];
}

export interface DreamRunResult {
  change_set_id: string | null;
  summary?: string;
  message?: string;
  stats: ChangeSet["stats"];
  change_set?: ChangeSet;
}

export interface DetectedVessel {
  id: string;
  name: string;
  platform: string;
  category: "agent" | "plugin" | "app";
  kind_label: string;
  description: string;
  detected: boolean;
  config_path: string;
  can_infuse: boolean;
  archived: boolean;
  connection: "missing" | "legacy" | "custom" | "ready" | "revoked";
  infused: boolean;
  transport: "http_mcp" | "import_export";
  guide_path: string;
  guided: boolean;
  guide_old?: boolean;
  soul: { id: string; name: string } | null;
  agent_id: string | null;
  memory_count: number;
}

export interface InfuseResult {
  vessel_id: string;
  name: string;
  infused: boolean;
  config_path: string;
  backup_path: string;
  guide_note: string;
  agent: Agent | null;
}

export interface CapsuleItem {
  id: string;
  revision: number;
  section: string;
  visibility: "private" | "shareable" | "public";
  line: string;
}

export interface SoulCapsule {
  items: CapsuleItem[];
  generated_at: string;
  memory_count: number;
  text: string;
}
