# Anima 1.0 候选版架构

Anima 把记忆、账号归属、人物关系、资料库和项目保存在一个本地实例中。外部应用通过令牌访问授权范围，浏览器负责管理。旧版设计背景见[早期架构](overview.md)和[决策记录](../decisions/README.md)。

```text
Windows 托盘 ── 一次性打开凭据 ──→ WebUI
                                     │ 管理会话 /api/*
Codex、Claude Code ── 应用令牌 ──→ FastAPI ──→ Anima 核心库 ──→ SQLite + files/
其他接入端 ── /api/v1 或 /mcp ────┘                 │
                                                   └─ 按配置调用模型服务
```

## 启动与状态

- [`Anima.open`](../../src/anima/core/instance.py) 取得目录锁，处理待恢复的数据，打开 SQLite，按顺序迁移，再装配服务。核心库仅需 `pydantic` 与 `httpx`，服务器依赖通过 `server` extra 安装。
- [`Database`](../../src/anima/core/db.py) 使用 WAL、外键和可重入锁，嵌套事务复用外层事务。[结构变更](../../src/anima/core/schema)按编号应用。已初始化的旧库会先创建经过校验的本机恢复点。待应用的结构变更一起提交。迁移历史不连续或高于本版时拒绝继续。
- [桌面宿主](../../scripts/windows/Anima.cs)通过子进程管道向[本地服务](../../src/anima/server/desktop.py)请求一次性打开凭据。恢复切换时保留监听端口，旧服务停止工作后再由新实例接管。命令行由 [`anima serve`](../../src/anima/cli.py) 启动。
- [WebUI](../../webui/src/App.tsx) 的主导航以本人和当前灵魂为中心，按需加载工具页面。本机字体和静态文件随安装包分发。角色与人物切换不改变项目权限。

| 迁移 | 作用 |
| --- | --- |
| 0001–0007 | 事件、角色、记忆版本、权限、模型、知识库与灵魂模块 |
| 0008–0009 | 人物及账号、称呼、任务、相处依据与阶段路线 |
| 0010 | `managed_connections` 保存自动连接的配置摘要和令牌引用 |
| 0011 | 每对人物和角色的语气、主动程度、口头禅、停用线索和依据时间 |
| 0012 | 编辑版本、合并撤销记录、过期与回收站、摘要和向量失效 |
| 0013 | `memory_feed` 记录每条记忆的最近变更位置。彻底清除或标签变化时重置读取端缓存 |
| 0014 | 原始消息按导入批次及发言时间建部分索引，避免按批次重复扫描整个聊天库 |

## 管理入口与应用接口

[中间件](../../src/anima/server/security.py)在业务处理前校验主机、来源和访问身份。下表描述默认本机设置。不要把凭据放在查询串、调试日志或提交记录中。

| 调用方 | 入口与要求 |
| --- | --- |
| 运行检测 | `GET /api/health` 返回版本、模式和运行状态，不返回目录或用户数据 |
| 桌面管理页 | 片段中的一次性凭据由 `POST /api/access/exchange` 换取短期会话。随后用 `X-Anima-Owner-Token`，修改请求同时带 `X-Anima-Client`。锁定使用 `POST /api/access/lock` |
| 独立管理程序 | 管理令牌由运行环境的 `ANIMA_OWNER_TOKEN` 提供。避免将管理令牌发给一般应用 |
| 已授权应用 | `Authorization: Bearer <应用令牌>` 可访问 `POST /mcp` 和限定的 `/api/v1/*`。每次调用都检查令牌。`agent`、`platform` 和 MCP 会话 ID 不能替代身份 |
| 远程服务器 | 在受信任的 HTTPS 反向代理后启动 `anima serve --allow-remote`，预先设置高强度的 `ANIMA_OWNER_TOKEN`，默认回环监听。由代理限制来源、请求大小和外部访问。恢复操作在运行实例的电脑上完成 |

[HTTP 路由](../../src/anima/server/app.py)和 [MCP 工具定义](../../src/anima/mcp_server.py)给出请求字段。HTTP MCP 使用 JSON-RPC POST。需要标准输入输出时，由宿主为子进程提供 `ANIMA_TOKEN`，启动 `anima mcp --url http://127.0.0.1:8730`。

- 记忆接入使用 `/api/v1/remember`、`/api/v1/recall`、`/api/v1/events`。有外部账号时要提供可信的平台、稳定 ID 与受众，具体见[适配器示例](../product/people-and-projects.md)。
- 导入期间，`GET /api/imports/progress/{upload_id}` 只返回当次处理计数，包含重复消息。导入请求返回成功才代表提交完成。取消预览用 `DELETE /api/uploads/{upload_id}` 清理临时副本，写入期间拒绝重复提交和移除。
- 管理页用 `POST /api/timeline` 按字面搜索对话标题和原文，查询词留在请求体内。用 `GET /api/sessions/{sid}/window` 的 `anchor` 定位原句，或传入 `offset` 翻页。两个接口只供库主人使用，不调用外部模型，应用不能借它们浏览私聊。
- MCP 的 `recall_memory`、`get_profile_summary`、`remember`、`log_conversation` 等工具按调用方权限处理。项目交接依次调用 `list_projects`、`get_project` 和 `update_project_task`。更新携带最新的 `revision`，冲突时重新读取、合并后再提交。
- 自动连接通过 `/api/vessels/detect` 和 `/api/vessels/{id}/infuse`、`uninfuse` 管理。仅对可识别的托管条目操作。原文件先备份，再检查并发变化。写入失败时回滚本次授权。停用的应用由 `GET /api/agents?archived=true` 查询，`POST /api/agents/{id}/reactivate` 仅恢复原身份和专属空间。

## 从原话到下一次回应

1. 导入或接收事件时按外部标识去重。已归属的私聊用户消息可成为[相处依据](../../src/anima/core/services/relationships.py)。按角色和人物分别计算，最近 60 条内的有效表达去重。已忽略的消息、停用的结论和手动修正分别保留。
2. 当前对话请求优先于历史习惯。[语气引导](../../src/anima/core/services/voice.py)按当前用语和最近回应生成简短提示。`POST /api/people/{pid}/relationships/{sid}/preview` 提供本地试写，保存使用相应关系的 `PATCH` 和版本号。
3. [自动整理](../../src/anima/core/services/dreaming.py)按会话分段。候选记忆需要可验证的出处，冲突或缺少用户依据的内容需要复核。每段处理和进度一起提交，失败的段落保留待处理状态。
4. [召回](../../src/anima/core/services/recall.py)先检查权限和场合，再构建允许使用的记忆、知识和历史片段。节能模式使用本地检索。深度模式能使用已配置的向量模型和重排接口。返回给应用的上下文不会自动变成最终回答。
5. [模型网关](../../src/anima/core/services/gateway.py)统一选择接口、模型用途和预算，记录外发元数据。密钥与数据库分开保存。更换目标地址或协议需要重新指定密钥或显式清空。

管理接口 `POST /api/souls/{sid}/simulate` 默认使用 `use_llm=false` 和 `commit_turn=false`。本地预演允许在本机查找沉睡记忆，跳过对话、向量、重排调用和会话写入。显式要求保存时，原始发言仍按自动整理设置处理。只有 `generated_by=llm` 表示模型生成了回复，`dry_run` 提供本地检查结果。

## 编辑、刷新与恢复

- 所有者通过 `POST /api/memories/batch` 提交操作及一组 `{id, revision}`，单批上限 200。冲突会中止整批。合并记录保留撤销所需的版本引用。清除一条记忆不会自动抹去原始对话。
- 前端先取 `GET /api/memories/state`，变化时分页读取 `GET /api/memories/feed`。读取端在同一上界内翻页，发现代次变化时重载。列表按需增加渲染行，数据刷新不会强制把全库重新加入页面。
- [整库备份](../../src/anima/core/services/backup_io.py)从 SQLite 在线快照取得附件清单、数据与数量。`GET /api/archive/backup` 下载 ZIP。`POST /api/archive/restore/preview` 检查清单、结构、内容摘要及 SQLite 完整性。`confirm` 或 `cancel` 使用预览标识。
- [切换数据](../../src/anima/core/services/recovery.py)前保存恢复点。替换中断时根据本地阶段记录继续或恢复原库。恢复后的数据库更换实例和接口标识，吊销应用令牌、清除模型用途并暂停整理。恢复点与备份内含私人数据。
- 单灵魂 `.anima` 和网页文本胶囊各自独立。公开模板导出会重新核对预览摘要。网页复制会重新核对勾选内容。手工导入的正文仍需由使用者判断。

[隐私边界](../security/principles.md) · [构建和验证](../../scripts/windows/README.md) · [当前验证记录](../development/verification/1.0-rc1.md)
