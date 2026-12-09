# 开发日志

## 2026-12-01 · Phase 0 第一轮

做了什么：
- 浅克隆并阅读 menglimi 六个仓库（memory_companion、private_companion、remember_you、content/together companion、lite），确认许可证与演进关系；发现 `companion.external-memory.v1` 可作为 AstrBot 陪伴生态兼容层。
- 阅读 SillyTavern 1.19.1 源码中角色卡 PNG 读写、JSON 导入、世界书字段定义与 character_book 转换，整理为格式笔记。
- 通过 GitHub API 与 README 调研 EverOS、LongMemory、MemOS、mem0、supermemory、LivingMemory 等；B 站搜索三组关键词。
- 编写研究报告、MVP 范围、架构草案、6 份 ADR、README/ROADMAP/CHANGELOG/.gitignore。

没做（如实记录）：
- 没有实际运行任何竞品、SillyTavern 或 AstrBot。
- 没有写任何功能代码。

下一步：等待开发者确认项目名、许可证、技术栈与冷依依资料格式；随后做实机验证与 Phase 1 骨架。

## 2026-12-01 · 第二轮：补充需求、架构 v0.2、第一批代码

做了什么：
- 合并两份需求文档为 `docs/product/requirements.md`（唯一权威稿），统一名称 JiuRecall。
- 读本机 AstrBot 4.29.4 源码：插件钩子、`register_web_api`、插件页面 views、依赖安装方式；核对其 venv 已有 fastapi/uvicorn/pydantic/httpx/mcp，SQLite 3.50.4 支持 FTS5 trigram。→ 架构 v0.2：核心是与宿主解耦的库（ADR-0007）。
- 实现核心存储与服务、SillyTavern 格式层；14 个测试通过。
- 在隔离的 SillyTavern 1.19.0 实例中实测导入 PNG/V2/V3 卡与独立世界书，并验证关键词触发（见 verification/2026-12-01-sillytavern.md）。

发现的问题：
- 人格回滚是"合并"而不是"替换"——已修复并有测试。
- Windows 下 curl 上传中文文件名会乱码（ST 侧文件名，与我们格式无关）；适配器上传时文件名应使用 ASCII 或由 ST 侧命名。
- 本机 AstrBot 同时启用了 4 个记忆/陪伴插件，注入冲突是真实问题。

没做（如实记录）：
- AstrBot 尚未加载任何 JiuRecall 插件；没有 WebUI、REST、MCP。
- 记忆→世界书的关键词是手写的，自动编译未实现。
- 检索仍是词法基线，没有向量与评测数据。

## 2026-12-02 · P0 第一段：导入器、REST API、WebUI

做了什么：
- 四种聊天导入格式 + 说话人映射 + 批次撤销；REST API；React WebUI 五个页面；`jiurecall serve` 与 `start.bat`。
- 用隔离的 SillyTavern 1.19.0 通过它自己的命令生成真实聊天文件，经 WebUI 导入；在浏览器中走完创建角色 → 改人格 → 回滚 → 添加记忆 → 召回隔离 → 撤权 → 导入 → 时间线 → 撤销 → 重启的流程（见 verification/2026-12-02-p0-import-api-webui.md）。
- 测试 14 → 30 项。

发现的问题（均已修复并有测试）：相同短消息被内容去重吞掉；中文不连续用词检索不到；ST 新版聊天头部写 "unused"；升级后浏览器加载旧 WebUI；记忆详情显示空间 ID。

没做（如实记录）：
- ChatGPT 导出只用样例结构测试；没有真实导出文件。
- 自动提取 / 做梦 / 模型网关 / 知识库 / 备份恢复仍未实现；召回仍是词法基线。
- WebUI 只在约 1000px 宽的窗口中检查过。

## 2026-12-03 · WebUI 换成「观测台」设计

做了什么：
- 把已确认的样稿移植进 `webui/`：中枢（全屏星图 + 召回）、星图（筛选 / 详情）、记忆（时光 / 类别 / 全部）、角色（人格版本 / 回滚 / 锁定 / 权限）、召回测试（含“被挡在外面”）、时间线、导入三步。浅色默认，可切深色；手机宽度可用。
- 全部接真实 REST API，没有模拟数据；服务端报告为未完成的能力只在“工具”菜单中列出原因。
- 新增 `NOTICE.md`；`start.bat` 在 WebUI 源码比构建产物新时自动重新构建。
- 在临时数据目录上用虚构数据实际操作验证（见 verification/2026-12-03-webui-observatory.md）。

发现的问题（均已修复）：字体被 CSP 拦截；后台页加载后停在 Logo；纯日期差一天；计划中的记忆不能填将来日期；手机上角色名被裁；提示挡住确认按钮。

没做（如实记录）：
- 1280 宽和手机宽度只在内置浏览器中模拟检查过，没有用真机。
- 导入结果不返回会话 ID，“在时间线中查看”不能直接展开那段对话。
- 读取记录查看、回收站恢复、语义检索、记忆淡化、角色卡导入仍未实现。

## 2026-12-07 · P0 第二段：模型网关、出站日志、自动提取与梦境工作台

做了什么：
- 实现 `0003_gateway_and_dreaming.sql`、`jiurecall.core.secrets`（Windows 凭据管理器 `CredWriteW/CredReadW` + 隔离环境本地密钥库，SQLite 零明文密钥）与 `ModelGateway`（OpenAI 兼容接口 / Ollama、连通性与模型探测、每日 Token 预算、`egress_log` 出站审计）。
- 实现 `DreamingService` 与 `DreamWorker`：按会话 `rowid` 增量水位分段读取、对话标签转义防提示注入、发言人角色与三轴状态硬校验、已锁定记忆保护、低置信与冲突分流至 `memory_candidates`（“醒来后需要你决定”）、整批变更集退回（保留用户后来手动修改过的条目并回退水位）。
- 接入 REST API 与观测台 WebUI「梦境」页、「模型与整理设置」页；在记忆详情抽屉展示原始对话片段与该记忆是否曾发往外部模型；顺带接通导入完成后“在时间线中查看”直接展开对应会话。
- 自动化测试 30 → 35 项；另在隔离数据目录与本机模拟 OpenAI 服务端上，通过内置浏览器走完配置模型 → 测速发现模型 → 导入跳转时间线 → 梦境提取 → 确认候选记忆 → 查看出站记录 → 深浅色切换 → 整批退回全流程（见 verification/2026-12-07-gateway-and-dreaming.md）。

发现的问题（已修复并有测试）：
- 后台 `DreamWorker` 正在运行提取时，`change_sets` 因外键需要先建行，导致前端或轮询端可能读到尚未完成的半成品变更集——新增 `completed_at` 字段，仅在分段整理落盘完成后原子对外可见。

没做（如实记录）：
- 本轮验证使用的是本机模拟 OpenAI 兼容服务与 `httpx.MockTransport`，尚未用真实 DeepSeek / Ollama 大模型在多月长对话语料上评测提取提示词的召回率与误提率。
- 统一知识库、完整档案备份与恢复、L0–L2 上下文预算装箱、向量嵌入索引、记忆衰减淡化、读取记录查看与回收站恢复仍未实现。

## 2026-12-08 · 主体归属重构、免打扰自动总结、实时 MCP 与服务器令牌鉴权

做了什么：
- 迁移 `0004_agents_provenance_digests.sql` + `AgentService` + `DigestService`：将工具/插件/Agent 提升为一等主体（各自拥有独立的“它对我的记忆”空间，与角色彻底隔离），在 `memories` 记录真实 `source_platform` 来源，为「关于我」、每个角色、每个工具自动维护滚动摘要（`digests`）。
- 升级梦境默认策略为 `quiet_mode=True`（免打扰自动整理：合理记忆静默入库并更新摘要，仅真正冲突时才询问用户），减少人工逐条审批负担。
- 实现零依赖版本冲突的 JSON-RPC 2.0 MCP 服务端（`src/jiurecall/mcp_server.py`），支持 HTTP `/mcp` 与 `jiurecall mcp` 本地/远程 Stdio 桥接，并提供 `/api/v1/remember`、`/api/v1/recall`、`/api/v1/events` 实时读写接口及 `--allow-remote --owner-token` + 作用域 `app_tokens` 服务器鉴权模式。
- 重构观测台 WebUI：记忆页默认「按归属」极简阅读（自动摘要 + 明确区分“关于我 / TA 对我的记忆 / TA 自己的设定 / 工具对我的记忆” + 轻量来源平台），星图区分圆形角色与圆角方形工具，新增「连接中心」支持本机与服务器模式一键复制 MCP 配置与令牌签发；自动化测试 35 → 38 项全通过。

没做（如实记录）：
- 尚未将 MCP 接入真实 AstrBot 进程或远程公网 HTTPS 反代环境做长连接压测；本地目录监听同步（Watch Folder）与知识库、完整档案备份仍待下一阶段。

## 2026-12-08（续） · 全局摘要、统一知识库、Embedding / Rerank 与快深双模检索

做了什么：
- 调研本机 `D:\AstrBotLauncher-0.1.5.6\AstrBot` 源码与已安装记忆插件（`memory_companion`、`livingmemory`、`mnemosyne`），确认现代 AstrBot 插件统一复用 AstrBot 的 `ProviderManager`（LLM / Embedding / Rerank），而久忆独立与服务器模式需通过 `ModelGateway` 直连真实外部 API。
- 迁移 `0005_knowledge_vectors_history_fts.sql`：新增 `raw_events_fts`（含已有原始消息回填）、`embeddings` 向量表、`sessions.share_cross_chat` 与 `collections.description`。
- 扩展 `ModelGateway` 支持 OpenAI 兼容 `/embeddings`、Ollama `/api/embed` 与标准 `/rerank` 接口；实现零额外依赖的 `VectorService`（L2 归一化 `float32` + `math.sumprod`）与 `KnowledgeService`（SHA-256 文件去重、Markdown 分块、文集授权、混合检索）。
- 实现 `RecallService`：提供 `fast`（本地 FTS5 零外发）与 `deep`（语义向量 + Rerank API 精排）双模联合召回（L1 全局/主体摘要 + L2 长期记忆 + L3 知识库分块 + L4 跨对话历史原文前后语境），并同步升级观测台「知识库」页、「召回测试」页、「模型与设置」Embedding/Rerank 面板与中枢「全局摘要」；自动化测试增至 40 项全通过。

没做（如实记录）：
- Embedding 与 Rerank 目前通过 `httpx.MockTransport` 与本机模拟网关验证接口协议与排序链路，尚未接入用户自己的真实硅基流动 / DeepSeek Key 评测大规模真实文档召回质量。
- 完整档案备份与恢复（`.anima`）、AstrBot 原生插件与 Docker 镜像待下一阶段。

## 2026-12-09 · 正式更名 Anima、灵魂风格 UI 重塑与容器一键注入

做了什么：
- 全量重命名工程与代码为 **Anima**（`src/anima`、`anima` CLI、`%LOCALAPPDATA%\Anima`、`anm_` 令牌、`X-Anima-Client` / `X-Anima-Owner-Token`），更新 `uv.lock` 并重装 `.venv`。
- 新增 `VesselService`（`src/anima/core/services/vessels.py`）及 `/api/vessels/*` 接口：支持本机自动感应 Claude Code / Antigravity / Cursor / AstrBot / SillyTavern；写入 `mcpServers.anima` 前自动备份 `.anima.bak` 且保留其他 MCP 条目；支持生成面向网页端 AI 的「灵魂胶囊」。
- 彻底重构视觉体系为 **Anima 灵魂风格**（「幽夜灵息」深色默认 + 「素瓷微光」暖瓷浅色）：实现有机呼吸灵息场 `SoulCanvas`（灵魂光核、角色光茧、容器灵灯、记忆灵尘、灵息光丝），全新发光灵滴 Logo，重构「灵枢」「灵境」「容器」页面并删除旧星图代码。
- 自动化测试增至 42 项全通过（含 `tests/test_vessels.py`）；通过内置浏览器完成「灵枢 / 灵境 / 容器一键注入 / 灵魂胶囊 / 幽夜灵息与素瓷微光双主题 / 灵息唤起光波」实测，并微调了唤起输入框与灵魂胶囊下拉宽度。

没做（如实记录）：
- 本机没有安装 `gh` CLI，GitHub 仓库由私钥切换为 Public 及仓库名从 `JiuRecall` 改为 `Anima` 需在 GitHub Settings 页面手动点击确认。
- 完整档案备份与恢复、真实长对话提取评测与 Docker 镜像待下一阶段。

## 2026-12-09（续） · 概念对齐：独立多灵魂内核、跨群延续、遗忘/情感与语义化工作台

做了什么：
- 按用户核心纠偏重新对齐产品本体：每个角色与助手都是独立隔离的灵魂（不同灵魂互不互通），同一个灵魂跨群/跨平台通过 `soul_channels` 无缝延续记忆；个人基础名片仅按需显式递交。
- 迁移 `0006_souls_affect_decay_channels.sql` + `SoulService`（`src/anima/core/services/souls.py`）：实现跨群/跨平台渠道绑定与路由、Ebbinghaus 自然遗忘衰减（铭刻 / 鲜活 / 淡化中 / 已沉睡）与唤醒强化、可追溯/锁定/一键回退的灵魂情感与独立印象演化，并接入 `DreamingService` 静默运行。
- 升级 `RecallService` 与 `mcp_server.py`：落地「节能模式（Eco · ≤750 tokens 短上下文，跳过沉睡记忆）」与「深度思考模式（Deep · ≤3200 tokens 长上下文，向量+重排+沉睡唤醒+跨群历史原文）」上下文编译器，直接返回 `compiled_context`。
- 彻底移除装饰性星图与浮动光球 Canvas，重构主界面为「独立灵魂工作台」（`webui/src/pages/Home.tsx`），保证每一个图标与视觉组件 1:1 映射真实后端功能。
- 自动化测试增至 45 项全通过（含 `tests/test_souls_affect_decay_and_modes.py`），并在浏览器实测验证两灵魂彻底隔离、QQ 跨群渠道、情感演化回退、节能跳过沉睡 vs 深度唤醒沉睡记忆的上下文对比。

## 2026-12-10 · M0 数据安全基线 + M1 模块化灵魂底座、意志、四层作用域、体验台与 `.anima` 归档
- 完成 M0：`ArchiveService` 在线一致性备份与 SHA-256 校验恢复（CLI + WebUI）；新增永久基准测试 `benchmarks/bench_core.py`，并将 `DigestService` 内存缓存、`VectorService` 桶缓存与 FTS5 快路径引入核心，将 5k 记忆节能检索延迟由 `52.12 ms` 降至 `13.06 ms`（1k 为 `5.06 ms`），5k 备份 `188.1 ms` / 恢复 `115.3 ms`。
- 完成 M1 后端（迁移 `0007_modules_will_and_scopes.sql`、`core/modules.py`）：确立不可关闭的权限/隐私/审计基础设施；落地 5 套开箱预设与 8 模块独立启停；实现独立意志模块（`will`）长期目标与 3 档自主度；落地四层记忆作用域（公共/项目共享/灵魂专属/情境私密）与 SQL 物理级 Audience Gate；支持 `mode=auto` 自动模式升级、`.anima` 归档导出（含脱敏 `share_sanitized` 与可读 `SOUL.md`）、内置体验台 `/api/souls/{sid}/simulate` 与国内大模型预设 + 30 天 RMB 费用看板。
- 完成 M1 前端渐进披露重构：`Home.tsx` 划分为「记忆与状态 / 交互体验台 / 模块与迁移」三页签，保持 `memory_only` 界面极简清爽，支持项目共享记忆、4 层作用域徽标、意志目标卡、预设新建灵魂与 `.anima` 一键导出/导入。
- 新增 `tests/test_archive_and_bundles.py` 与 `tests/test_modules_will_scopes_playground.py`，全量自动化测试通过（50/50）并完成浏览器端视觉与交互验证。
