# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## 未发布

### 界面

- 全部页面共用一个常驻左栏，手机改为底部导航。伙伴的首页、工作台和设定合并为此刻、回忆、试聊、性格、设置五页。只用记忆的助手不显示心情和性格。
- 导入、聊天记录、自动整理和查找测试归入「记忆库」。「系统设置」分为常规与外观、AI 模型、整理规则、备份与用量。旧地址仍可打开。
- 每个伙伴有自己的强调色。浅色和深色主题重新统一，常用说明改为日常用语。
- 页面按需加载，首次打开需要下载的脚本减少约三分之一。

## 1.1.0 · 本地候选版

### 记忆与相处

- 每个角色按交谈对象分别保留相处记录。从新私聊中识别挂念、分歧、和解和约定。短期感受随时间变化，长期判断需要更多依据。
- 首页可回看原话、修正误读、忽略某次感受或恢复原解读。可以分别试读五种表达风格。对方此刻提出的要求优先于惯用语气。
- 修复短问句因「我的」等共同用词而混入无关记忆的问题。明确问到某个物品时会优先检查主体和词边界。本地检索仍可能漏掉完全换词的提问。

### 接入和日常使用

- [DeepSeek Harness 插件](docs/adapters/dsh.md)支持工作区短笔记，也能连接 Anima。默认只读，可选择只补记忆或使用角色与记忆。Windows 常用版与服务器提供同一份插件。
- [AstrBot 私聊](docs/adapters/astrbot.md)、MCP 和授权应用按身份与场合接收相处提示。友人的私聊不继承本人的个人记忆。
- 新增[通用设置](docs/product/quick-start.md#startup)。Windows 常用版可自选登录启动与静默运行，默认不自启。托盘可以打开设置并查看服务状态和授权数。修复快速切换页面时内容与地址不同步的问题。

从旧版升级前请下载整库备份。本版包含数据库变更 0016 至 0020。请勿用旧程序直接打开升级后的库。详见[验收记录与限制](docs/development/verification/1.1.0.md)。

## [1.0.0-rc.2](https://github.com/TJY723/Anima/releases/tag/v1.0.0-rc.2) · 预发布

### 1.0.0-rc.2 候选版

- 新增[单人自托管](docs/product/server.md)，提供 Linux x86-64 离线包、源码包和浏览器一次性配对。默认回环端口，数据使用独立卷。恢复只写入新项目。
- 新增 [AstrBot 私聊记忆插件](docs/adapters/astrbot.md) v0.1.0，支持已核对的 QQ 和微信私聊。连接分别限制角色、机器人、账号与读写模式。可在界面绑定本人、查看读取及记录时间和撤销。
- 本地试用保持独立。新安装及从 0.1.1、RC1 升级均已在临时资料目录验证。迁移 0015 保存插件授权范围，不会自动连接机器人。
- 本版为预发布，AstrBot 插件可从文件安装，未上架插件市场。[测试记录与限制](docs/development/verification/1.0-rc2.md)。

### 1.0.0-rc.1 候选版

- 默认需要本机管理会话。旧的无令牌连接需在「连接应用」中重新授权。每个应用可独立撤销和停用。
- 新手引导区分仅连接和共享偏好，并分别展示配置、连通和召回结果。网页复制前逐条勾选和复核内容。
- 按人物及灵魂单独记录相处依据、可修正的印象与说话方式。支持本地预览、忽略误判及暂停学习。
- 支持连续编号的 ChatGPT 对话分卷，损坏时可重选文件。新手引导会从本次新导入的各段对话中提议本人偏好，供核对和编辑。
- 项目路线标明起点、当前和终点。任务包含下一步、交接版本和倒计时。授权助手更新时拒绝旧版本。
- 加入可撤销合并、批量标记、回收站、增量刷新以及跨重启的召回与对话验证脚本。
- 更严格地核对自动提取出处，失败段落保留进度。模型用途需要单独选择。Windows 凭据写入失败时停止保存新密钥。
- Windows 安装包检查文件完整性、支持旧版升级和同版修复。整库恢复前核对内容并保留本机恢复点。恢复会撤销旧令牌、清除模型用途并暂停整理。
- 时间线可分页搜索原话。记忆和印象依据可跳转到对应消息，身份未确认时会单独标注。
- 迁移 0010 至 0014。请先[备份和核对升级说明](docs/product/quick-start.md#upgrade)。[验证范围及限制](docs/development/verification/1.0-rc1.md)。

## 早期开发记录

### M0 数据安全基线 & M1 模块化灵魂底座（2026-12-10）
- **数据安全、全量热备与 `.anima` 开放灵魂归档（`anima.core.services.archive` + `anima backup` / `anima restore`）**：
  - 实现 SQLite 在线一致性热备份与 SHA-256 + `PRAGMA integrity_check` 校验恢复，接通 WebUI「模型与设置」一键导出下载。
  - 实现单灵魂 `.anima` ZIP 归档导入导出：支持 `private_full`（完整个人迁移包，含记忆/渠道/情感/意志目标）与 `share_sanitized`（公开发布脱敏包，自动剥离 `visibility=private` 私密记忆与隐私记录，内置人类可读 `readable/SOUL.md` 与 `readable/MEMORIES.md`）。
- **模块化灵魂架构、预设体系与意志模块（`core/modules.py` + 迁移 0007）**：
  - 将权限隔离、隐私边界、数据主权与审计（`egress_log` / `access_log` / 备份恢复）确立为**不可关闭的基础设施**；其余 8 项灵魂能力拆分为声明依赖闭环的可独立启停模块，并提供 `memory_only`、`pro_assistant`、`creative_lore`、`full_soul`、`app_backend` 5 套预设。
  - 新增独立可选**意志模块（`will`）**：支持 `goal` / `proactive_intent` / `preference` 长期条目与 `passive` / `suggest` / `proactive` 三档自主度配置，并与价值观/自我叙事（`values_self`）共同参与上下文编译。
- **四层记忆作用域与 SQL 场景门控（Audience Gate）**：
  - 区分公共用户记忆（`global`）、项目共享记忆（`project`）、灵魂专属记忆（`character` / `agent`）与情境私密记忆（`visibility=private`）。
  - `MemoryService.search` 与 `RecallService` 在 SQL 查询层强制过滤 `visibility`，在 `group` / `public` 场景物理阻断私密记忆并记录 `blocked_private_count`；`mode=auto` 支持遇到追问线索或沉睡记忆时自动从节能升级至深度模式。
- **内置轻量灵魂交互体验台与渐进披露 WebUI**：
  - 新增 `POST /api/souls/{sid}/simulate`，无需外部宿主即可在 WebUI「交互体验台」切换场景（私聊/群聊/公开）与模式（自动/节能/深度），实时预览编排上下文与决策证据（阻断私密条数、自动升级、唤醒条数、意志自主度）。
  - 主界面重构为「记忆与状态 / 交互体验台 / 模块与迁移」渐进披露架构：纯记忆助手（`memory_only`）保持极简界面，完整灵魂才展开人格、情感与意志能力；支持 4 层作用域徽标与共享项目记忆呈现。
- **国内模型生态与检索热路径 4 倍性能优化**：
  - 新增阿里云百炼 DashScope、智谱 BigModel、火山方舟 Doubao、Moonshot Kimi、MiniMax、Cherry Studio 探测预设，加入 30 天 RMB 费用监控、夜间错峰与超预算自动降级节能模式；保留 `benchmarks/bench_core.py` 永久基准脚本。
  - 引入摘要 O(1) 内存缓存、向量分桶缓存与 FTS5 命中跳过 `LIKE` 兜底，将 5k 规模节能模式检索从 `52.12 ms` 优化至 **`13.06 ms`**（1k 规模 `5.06 ms`）。

### 重大变更与重塑（早期 Anima 重构）
- **多灵魂独立架构、跨群渠道延续、真实遗忘唤醒、情感演化与双模上下文编译（迁移 0006 + `SoulService`）**：
  - 确立「每个角色/助手都是独立隔离的灵魂，同一灵魂跨群/跨平台延续记忆，不同灵魂彼此不互通」核心模型；新增 `soul_profiles`、`soul_affect_history`、`soul_channels` 及 `memories` 遗忘/情感/渠道字段。
  - 实现 Ebbinghaus 记忆自然衰减与唤醒强化引擎（铭刻常驻 / 鲜活清晰 / 正在淡化 / 已沉睡），支持手动唤醒与深度检索自动唤醒。
  - 实现可追溯、可校准、可锁定、可一键回退的灵魂情感状态与独立「TA 眼中的你」印象演化，接入后台梦境静默更新。
  - 将检索升级为「节能模式（Eco · ≤750 tokens 短上下文、纯本地毫秒、跳过沉睡记忆）」与「深度思考模式（Deep · ≤3200 tokens 长上下文、向量+重排+沉睡唤醒+跨群历史原文）」一体化上下文编译器，贯通 WebUI、REST 与 MCP。
  - 重构主界面为「独立灵魂工作台」，移除所有无意义装饰性星图/浮动光球画布，确保每个图标和界面元素 1:1 对应真实功能。
- **项目正式重命名为 Anima**（*Different vessels, one soul. / 容器会换，灵魂不散*）：全量迁移 Python 包（`src/anima`）、CLI（`anima serve` / `anima mcp`）、数据目录（`%LOCALAPPDATA%\Anima` / `anima.db`）、HTTP 头（`X-Anima-Client` / `X-Anima-Owner-Token`）与令牌前缀（`anm_`）。
- **容器感应、一键安全注入与灵魂胶囊（`anima.core.services.vessels` + WebUI「容器」页）**：自动探测本机 Claude Code、Antigravity、Cursor、AstrBot、SillyTavern 配置；点击「一键注入灵息」前自动创建 `.anima.bak` 备份，仅增删 `mcpServers.anima`（为 AstrBot 自动补充 `"active": true`）并自动登记对应容器；为 ChatGPT / Claude / Gemini 网页端提供按范围筛选的一键复制「灵魂胶囊」；手动 MCP / Stdio / 服务器模式配置默认折叠。

### 新增
- 统一知识库（`jiurecall.core.services.knowledge`，迁移 0005）与本地 `float32` 向量索引（`jiurecall.core.services.vectors`）：内容寻址 SHA-256 文件去重、Markdown 标题感知分块、文集按角色/工具授权；支持 OpenAI 兼容 `/embeddings` 与 Ollama `/api/embed` 向量化、标准 `/rerank` 重排序 API（SiliconFlow / Jina / Cohere / vLLM），全部记入 `egress_log`。
- 全局摘要（`snapshot`）与快/深双模联合检索引擎（`jiurecall.core.services.recall`）：新增 `raw_events_fts` 原始对话全文索引与权限隔离的跨对话历史片段召回；`fast` 模式纯本地毫秒级零外发，`deep` 模式叠加语义向量与 Rerank 精排，同时贯通 REST `/api/recall`、MCP `recall_memory(mode="fast"|"deep")` 与观测台「知识库」「召回测试」「中枢」界面。
- 一等主体「工具与 Agent / 插件」（`jiurecall.core.services.agents`，迁移 0004）：区分「关于我（公用）」「角色对我的记忆」「角色自己的设定」「工具/插件对我的记忆」四层归属，新增 `memories.source_platform` 来源平台溯源与可吊销 `app_tokens`（`Bearer jrk_...`）。
- 自动摘要服务 `DigestService` 与免打扰自动整理（`quiet_mode=True` 默认开启）：普通记忆与合理推断静默入库并滚动刷新各主体摘要，仅在真正冲突或触及锁定记忆时提示用户。
- 双模实时 MCP 服务端（`jiurecall.mcp_server`）：基于标准 JSON-RPC 2.0，零 SDK 版本冲突；同时支持 HTTP `/mcp`（AstrBot / Cursor / Antigravity 直连）与 `jiurecall mcp --url ... --token ...` Stdio 桥接（本机与远程服务器共用），并提供 `/api/v1/remember`、`/api/v1/recall`、`/api/v1/events` 实时同步接口及 `--allow-remote --owner-token` 服务器鉴权模式。
- 观测台 WebUI 重构：主导航精简为 6 项，记忆页默认「按归属」极简阅读视图 + 顶部自动摘要卡片 + 来源平台轻标；星图用圆角方形区分工具/Agent 与圆形角色；新增「连接中心」管理已接入工具、权限开关、令牌签发与本机/服务器一键接入配置。
- 模型网关 `jiurecall.core.services.gateway` 与凭据存储 `jiurecall.core.secrets`：支持 OpenAI 兼容接口（DeepSeek / OpenRouter / SiliconFlow / LM Studio 等，自动兼容不支持 `response_format` 的本地服务端）与 Ollama 原生接口；Windows 下经 `advapi32` 写入系统凭据管理器，API Key 不落入 SQLite；每日外部模型 Token 预算守卫与完整 `egress_log` 出站透明记录。
- 自动提取与基础做梦 `jiurecall.core.services.dreaming` + 后台工作器 `DreamWorker`：按会话 `rowid` 增量水位分段提取、对话边界转义抗提示注入、三轴状态与发言人校验（禁止模型越权标记“你确认过”或“常驻”，无用户发言支撑自动降级为“AI 推断”）、已锁定记忆保护、高置信直接入库与低置信/冲突进入“醒来后需要你决定”队列、整批变更集退回（保留退回前用户手动编辑过的记忆）。
- 迁移 0003：`model_providers`、`settings`、`change_set_items`、`memory_candidates` 表，以及 `egress_log`、`watermarks`、`change_sets` 扩展字段。
- WebUI 新增「梦境」工作台（夜间月弧进度轨迹、待决定候选记忆确认/冲突替代/忽略、历次梦境明细与整批退回）与「模型与整理设置」（预设快捷配置、连通性与模型列表探测、用途分配、预算与定时规则、出站日志表）；记忆详情抽屉新增原始对话片段与外部模型出站溯源。
- 聊天记录导入器 `jiurecall.importers`：ChatGPT 官方导出（conversations.json / zip，沿当前分支、跳过工具与隐藏内容）、SillyTavern `.jsonl`、通用 JSON、纯文本"说话人：内容"；稳定会话键与消息 ID，重复或追加后的文件不产生重复。
- `ImportService`：预览 → 说话人映射（我 / 角色 / 旁白 / 跳过 / 并入上一条）→ 一次导入一个批次；批次撤销。
- REST API（`jiurecall.server`）：角色与人格版本、授权、记忆增删改查与版本、召回测试、上传与导入、会话与原始消息。本机访问保护：Host 校验、拒绝跨站、写请求需 `X-JiuRecall-Client` 头、CSP。
- WebUI（`webui/`，React + Vite）：记忆中心、角色档案（人格编辑、字段锁定、版本回滚、记忆权限）、记忆库（浏览、搜索、添加、编辑、锁定、删除、版本历史、召回测试）、时间线、迁移中心。未实现的模块标为"规划中"。
- `jiurecall serve` 命令与 Windows `start.bat`。
- 迁移 0002：`raw_events.time_estimated / seq`，`sessions.title`。
- 项目正式命名为 **JiuRecall（久忆）**；合并总纲与补充需求为 `docs/product/requirements.md`。
- 记忆核心 `jiurecall.core`：SQLite（WAL、FTS5 trigram）存储与迁移；角色与人格版本（锁定字段、回滚）；命名空间与授权；记忆三轴标签、版本历史、纠正链、软删除；原始事件幂等导入；数据目录单实例锁；访问日志。
- `jiurecall.formats.sillytavern`：角色卡 V1/V2/V3 解析，V2+V3 导出（JSON / PNG 双块），未知字段无损保留；世界书内嵌与独立两种格式的生成与解析。
- `scripts/make_st_demo.py`：生成虚构演示卡与世界书。
- 文档：架构 v0.2、ADR-0007、AstrBot 接入研究、SillyTavern 实机验证记录。

### 修复
- 人格回滚曾把旧版本合并进当前版本而不是替换（测试发现）。
- 同一会话中时间相同的两条相同短消息（如两条"嗯"）曾被内容去重吞掉。
- 中文查询与记忆用词不连续时（"初雪散步" / "初雪那天去散步"）检索不到。
- 升级后浏览器继续使用缓存的旧 WebUI。
- 导入完成后点击“在时间线中查看”可自动定位并展开刚导入的对话。

## 2026-12-01 研究
- Phase 0 第一轮研究报告、SillyTavern 格式核实、menglimi 生态笔记、MVP 范围、ADR-0001～0006。
