# JiuRecall 架构总览 v0.2

> 这是早期设计记录。当前实现、授权和恢复流程见 [Anima 1.0 候选版架构](current.md)。

> 2026-12-01 · 依据 [统一需求文档](../product/requirements.md)。v0.1 → v0.2 的主要变化：核心改为**与运行环境解耦的库**，三种部署形态是三个"宿主"；依赖约束对齐 AstrBot；知识库提升为一等服务。

## 1. 一个核心，多种部署，无数入口

```text
                    ┌──────────────── 入口（适配器 / 客户端）────────────────┐
                    │ WebUI · AstrBot 插件 · ST 扩展 · MCP Agent · SDK · CLI │
                    └───────────────┬───────────────────────┬───────────────┘
                         HTTP(S) /api/v1 · /mcp           进程内调用（仅嵌入模式）
┌──────────────────────────────────┴──────────┐            │
│ jiurecall.server  （FastAPI 应用工厂）       │            │
│  REST · MCP · 静态 WebUI · 认证 · 访问日志    │            │
└──────────────────────────────────┬──────────┘            │
                                   ▼                       ▼
┌─────────────────────────────────────────────────────────────────────────┐
│ jiurecall.core   —— JiuRecall 实例（唯一入口对象，无 Web 框架依赖）       │
│  Services: Memory · Knowledge · Character · Context · Identity ·        │
│            Dreaming · Permission · Migration · Adapter(registry)        │
│  Engine:   Capture → Extract → Consolidate → Index → Recall             │
│  Worker:   持久化任务队列（SQLite）· 租约 · 预算 · 暂停/恢复             │
│  Storage:  SQLite(WAL) 真源 · FTS5(trigram) · 向量(可选) · 文件仓库      │
└─────────────────────────────────────────────────────────────────────────┘

宿主（Host）           = 谁创建并运行 JiuRecall 实例
  Standalone  : `jiurecall serve` → core + server + worker，同一进程
  Server      : Docker 镜像，同上 + 认证/HTTPS(反向代理) + 远程访问
  Embedded    : AstrBot 插件在宿主事件循环内创建 core + server + worker
  Client 模式 : AstrBot 插件不创建 core，只用 jiurecall.client 连接远端实例
```

**关键约束：**
1. `jiurecall.core` 不导入 FastAPI/uvicorn/MCP；可以在任何 asyncio 环境中 `await JiuRecall.open(data_dir)` / `await jr.close()`。无模块级单例，支持 AstrBot 插件热重载。
2. 一个数据目录同一时刻只能被一个实例打开（`data_dir/.lock` 进程锁）。这保证 SSOT：嵌入实例与独立实例不会各自写一份"权威库"。
3. `jiurecall.client`（HTTP SDK）与进程内 core 实现**同一组接口协议**（`MemoryAPI` 等 Protocol），所以 AstrBot 插件的嵌入/外部连接两种模式共用一份插件代码。
4. 依赖白名单（对齐 AstrBot 4.29 venv，见 [astrbot.md](../adapters/astrbot.md)）：core 只依赖 `pydantic`、`httpx`、标准库 `sqlite3`；server 另加 `fastapi`、`uvicorn`、`mcp`。可选加速（向量索引、PDF 解析）作为 extras，缺失时降级。
5. 所有写入经 Permission 检查；适配器只能经公开接口访问；没有"内部免检"的读取路径。

## 2. 模块边界

| 模块 | 职责 | 不负责 |
|---|---|---|
| Identity | Principal（user / character / app / agent）；外部身份 (platform, external_id) → 内部 ID 映射；应用令牌 | 认证协议细节（server 层） |
| Permission | Grant：principal × namespace/集合 × {read, propose, write}；撤销即时生效；访问日志 | |
| Character | 角色档案、人格版本（原始/生效/历史）、锁定字段、平台绑定 | 角色卡文件格式（Migration） |
| Memory | 原始事件（不可变、去重）、记忆条目（三轴标签）、版本、纠正链、可见性 | 检索排序（Context/Engine） |
| Knowledge | 文件仓库（按内容哈希去重存储）、文档版本、集合（多对多引用）、分块、索引状态、外部源 | 经历记忆 |
| Context | 给定 (principal, character, 消息, 预算) → 组装人格 + 记忆 + 知识的上下文，附解释 | |
| Dreaming | 任务定义与调度；增量水位；变更集；预算；统一调度防重复 | 模型调用细节（ModelGateway） |
| Migration | 完整档案导出/恢复；聊天记录导入；角色卡/世界书导入导出 | |
| Adapter | 已连接应用登记、连接状态、兼容等级、心跳 | 平台代码本身（在 adapters/ 目录） |
| ModelGateway | OpenAI 兼容 / Ollama / 宿主模型（嵌入模式下借用 AstrBot provider）；出站日志；预算计量 | |

## 3. 数据模型（v0.2，Phase 1 实现）

所有 ID 为带前缀的 ULID 字符串（`chr_…`、`mem_…`、`evt_…`），跨实例迁移不冲突。

```text
principals(id, kind[user|character|app|agent], display_name, created_at, archived_at)
external_identities(id, platform, external_id, principal_id, confirmed, created_at)   UNIQUE(platform, external_id)
app_tokens(id, principal_id, token_hash, label, created_at, revoked_at)

namespaces(id, kind[global|character|character_self|project|session], owner_principal_id, title, created_at)
grants(id, principal_id, target_kind[namespace|collection], target_id, can_read, can_propose, can_write, created_at, revoked_at)

characters(id→principals.id, current_persona_version, avatar_file_id, settings_json, card_extensions_json)
persona_versions(id, character_id, version, fields_json, locked_fields_json, reason, author[user|dreaming|import], created_at)

sessions(id, namespace_id, platform, external_session_id, character_id, started_at)
raw_events(id, session_id, platform, external_event_id, sender_principal_id, role[user|assistant|system|tool],
           content, occurred_at, ingested_at, content_hash, import_batch_id)
           UNIQUE(platform, external_event_id) ; UNIQUE(session_id, content_hash, occurred_at)
import_batches(id, kind, source_name, stats_json, created_at, reverted_at)

memories(id, namespace_id, kind, content, realm, epistemic, temporal, valid_from, valid_to, occurred_at,
         importance, stability, activation, pinned, locked, visibility, supersedes_id,
         current_version, created_at, updated_at, deleted_at)
memory_versions(id, memory_id, version, snapshot_json, author_kind, author_id, change_set_id, reason, created_at)
memory_sources(memory_id, source_kind[event|document_chunk|memory], source_id)
memories_fts  (FTS5 trigram: content)

files(id, sha256, size, mime, stored_path, created_at)                         -- 内容寻址，去重存储
documents(id, title, source_kind[upload|folder|external], source_uri, current_version, created_at)
document_versions(id, document_id, version, file_id, parsed_at, index_state)
collections(id, kind, title, owner_principal_id)
collection_documents(collection_id, document_id)                               -- 同一文档可属于多个集合
chunks(id, document_version_id, ordinal, content, token_count)  + chunks_fts

jobs(id, kind, payload_json, dedupe_key UNIQUE, state, attempts, lease_owner, lease_until, run_after, created_at, finished_at, error)
watermarks(job_kind, scope_id, last_event_id)
change_sets(id, job_id, summary, created_at, reverted_at)

access_log(id, principal_id, action, target_kind, target_id, at)
egress_log(id, provider, model, purpose, item_refs_json, tokens_in, tokens_out, at)
schema_migrations(version, applied_at)
```

## 4. 关键流程

**写入（任意平台）**：适配器 → `POST /api/v1/events`（批量，带 external_event_id）→ Identity 解析 → Permission 检查 → raw_events 插入（唯一约束保证幂等）→ 入队 `extract` 任务（dedupe_key = session + 水位）→ 返回。

**召回**：`POST /api/v1/context` → L0 门控 → 计算可读空间与集合 → L1 画像/常驻 → L2 FTS + 向量 → 融合 → 时效/可见性/realm 过滤 → 预算装箱 → 返回上下文块 + 解释 → 写 access_log。

**做梦**：worker 循环领取任务（租约）→ 读取水位后的新事件 → 调 ModelGateway → 生成变更集 → 写 memories/versions → 更新水位。同一 dedupe_key 只会有一个任务，所以多个平台同时写入不会触发重复整理。

**知识导入**：上传 → files（sha256 去重）→ document_versions → 解析分块 → FTS/向量索引 → 集合引用。更新文档 = 新版本 + 增量重建，旧版本保留可追溯。

**迁移**：`export_archive()` → zip：`manifest.json`（schema 版本、实例 ID、校验和）+ `jiurecall.db`（在线备份 API 快照）+ `files/` + `jsonl/<table>.jsonl` + `readable/<角色>.md`。`restore_archive()` 到空数据目录。

## 5. 十二个审查问题

| # | 问题 | v0.2 的回答 | 状态 |
|---|---|---|---|
| 1 | 是否以统一记忆和知识中心为核心？ | 一个 core 实例拥有全部数据；适配器无存储；知识库是 core 服务 | 设计✅ 实现⏳ |
| 2 | 支持独立、AstrBot、云端？ | 三个宿主共用 core；Docker 与 AstrBot 插件为 P1/P2 | 设计✅ |
| 3 | 核心能否跨形态复用？ | core 无 Web 依赖、无单例、依赖⊆AstrBot venv；client 与 core 同接口 | 设计✅，依赖已对照本机 AstrBot 核实 |
| 4 | WebUI 是产品主体？ | 独立 React 应用，所有核心功能可配置；嵌入模式复用同一 WebUI | 设计✅ 实现⏳ |
| 5 | 共享同一知识中心？ | 内容寻址文件 + 集合多对多 + 授权 | 设计✅ |
| 6 | 避免数据孤岛？ | 适配器不存储；数据目录锁防止双权威；做梦统一调度 | 设计✅ |
| 7 | 角色隔离与统一身份？ | namespaces + grants + external_identities；隔离测试列入 CI | 设计✅ 测试⏳ |
| 8 | 酒馆卡与世界书？ | Migration 模块；格式已按 ST 1.19 源码核实；真实 ST 导入验证 | 进行中 |
| 9 | 关闭 WebUI 后继续整理？ | worker 在服务进程内，与浏览器无关 | 设计✅ |
| 10 | 为生态模块预留接口？ | REST/MCP/SDK + 适配器协议版本化；生态应用是另一种 principal(app) | 设计✅ |
| 11 | 普通用户易安装？ | Windows：`start.bat` 用 uv 自动建环境；AstrBot：插件市场；服务器：Docker | 设计✅ 实现⏳ |
| 12 | 可维护的开源结构？ | 模块化单体；单文件限制；测试优先；ADR；证据分级日志 | 进行中 |

## 6. 目录结构

```text
src/jiurecall/
  core/          instance.py(JiuRecall) · ids.py · errors.py · policy.py
    storage/     db.py · migrations/ · repositories
    services/    identity · permission · character · memory · knowledge · context · dreaming · migration
    engine/      extract · recall · consolidate
  formats/       sillytavern/ (card_v2v3, png_chunks, worldbook) · chats/
  models/        gateway.py（OpenAI 兼容、Ollama）
  server/        app.py（工厂）· routes/ · mcp.py · auth.py
  client/        http.py（SDK）
  cli.py         jiurecall serve / export / restore
web/             React + TS + Vite
adapters/astrbot/  插件（薄）
tests/  benchmarks/  docs/
```

## 7. 无法在第一版实现或尚未验证的项（如实列出）

- 多主实时同步：不做；默认单一权威实例。
- 商业网页 AI 的无感实时注入：没有合规通道时只提供 L0/L1。
- AstrBot 内嵌模式：设计可行，未实测（P2）。
- SillyTavern 实时扩展：未研究扩展 API 细节（P2）。
- 检索质量：尚无基线，需要评测集实测。
