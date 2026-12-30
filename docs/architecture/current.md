# Anima 1.1.0 架构

Anima 把记忆、账号归属、人物关系、资料库和项目保存在一个自主管理的实例中。桌面和服务器各有独立的库，整库迁移通过备份完成。外部应用通过令牌访问授权范围，浏览器负责管理。旧版设计背景见[早期架构](overview.md)和[决策记录](../decisions/README.md)。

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
- [Compose](../../compose.yaml) 用独立命名卷保存 `/data`，进程以非 root 用户运行，应用层只读。[容器入口](../../deploy/container.py)每次启动在内存文件系统准备管理凭据。单个库只允许一个写入进程。[部署手册](../product/server.md)包含首次登录和恢复流程。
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
| 0015 | `astrbot_links` 按应用令牌记录机器人实例、平台、已确认的账号引用、读写模式与两种回执时间 |
| 0016 | `soul_affect_seen` 按角色和事件去重，兼容旧客户端直接提交的批次 |
| 0017 | `relationship_moments` 关联原话与感受，`relationship_settings.disposition` 记录表达方式，`soul_profiles.affect_from_seq` 区分启用前后的事件 |
| 0018 | `dsh_links` 保存工作区配对和读写范围，`dsh_receipts` 防止重复写入 |
| 0019 | `relationship_sources.interpretation_ms` 保留解读时间，`relationship_moments.change_set_id` 关联整理变更 |
| 0020 | `dsh_links.last_recall_count` 区分无回执、没有匹配和实际返回的 1 至 4 条记忆 |
| 0030 | `soul_manner` 保存每个伙伴的说话设定，`model_notes` 保存对每个模型的叮嘱，并为统计近期用语建索引 |
| 0031 | `person_ties` 保存每个伙伴与朋友的亲近程度和介绍，`person_notes` 与 `person_note_sources` 保存单独的笔记和原话依据，`care_deliveries` 记录主动关心送到 QQ 的结果。`astrbot_links` 增加送达开关 |
| 0032 | `soul_speech` 保存每个伙伴的声音、语速和同意使用的声音服务。声音和录音不入库，发送记录只写用途、服务和关联的消息 ID |
| 0033 | `pictures` 保存对话里的图片、所属的话和一句描述，原图在文件库中按内容摘要存放，随备份走。`soul_drawing` 保存每个伙伴是否画图、样子、画风、每日张数和同意使用的服务。没有归属的图片一天后清除 |
| 0034 | `tables_together`、`table_seats` 保存一起聊的桌子和座位，`table_lines` 保存桌上的话，`table_heard` 记下每句话谁在场听到。这些话不进入 `raw_events` 和 `memories`，删除一句或散桌时一并清除 |

## 管理入口与应用接口

[中间件](../../src/anima/server/security.py)在业务处理前校验主机、来源和访问身份。下表区分本机和远程入口。不要把凭据放在查询串、调试日志或提交记录中。

| 调用方 | 入口与要求 |
| --- | --- |
| 运行检测 | `GET /api/health` 返回版本、模式和运行状态，不返回目录或用户数据 |
| 桌面管理页 | 片段中的一次性凭据由 `POST /api/access/exchange` 换取短期会话。随后用 `X-Anima-Owner-Token`，修改请求同时带 `X-Anima-Client`。锁定使用 `POST /api/access/lock` |
| 独立管理程序 | 管理令牌由运行环境的 `ANIMA_OWNER_TOKEN` 提供。避免将管理令牌发给一般应用 |
| 已授权应用 | `Authorization: Bearer <应用令牌>` 可访问 `POST /mcp` 和限定的 `/api/v1/*`。每次调用都检查令牌。`agent`、`platform` 和 MCP 会话 ID 不能替代身份 |
| 服务器管理页 | `docker compose exec anima pair` 在容器内用管理凭据调用 `POST /api/access/pair`。浏览器用 5 分钟有效的一次性码调用 `POST /api/access/login` 获取短期会话。外部访问使用 SSH 隧道或受信任的 HTTPS 反向代理。独立运行 `anima serve --allow-remote` 时自行管理 `ANIMA_OWNER_TOKEN` |
| DeepSeek Harness | 工作区用一次性凭据配对。专用应用令牌仅可请求 `/api/v1/dsh/` 下的状态、回忆、写入与断开接口 |
| AstrBot | 仅可兑换专属配对串、请求 `/api/v1/astrbot/` 下的状态、读取和记录接口。不能访问 MCP、整库或管理接口 |

[HTTP 路由](../../src/anima/server/app.py)和 [MCP 工具定义](../../src/anima/mcp_server.py)给出请求字段。HTTP MCP 使用 JSON-RPC POST。需要标准输入输出时，由宿主为子进程提供 `ANIMA_TOKEN`，启动 `anima mcp --url http://127.0.0.1:8730`。

- 记忆接入使用 `/api/v1/remember`、`/api/v1/recall`、`/api/v1/events`。有外部账号时要提供可信的平台、稳定 ID 与受众，具体见[适配器示例](../product/people-and-projects.md)。
- 导入期间，`GET /api/imports/progress/{upload_id}` 只返回当次处理计数，包含重复消息。导入请求返回成功才代表提交完成。取消预览用 `DELETE /api/uploads/{upload_id}` 清理临时副本，写入期间拒绝重复提交和移除。
- 管理页用 `POST /api/timeline` 按字面搜索对话标题和原文，查询词留在请求体内。用 `GET /api/sessions/{sid}/window` 的 `anchor` 定位原句，或传入 `offset` 翻页。两个接口只供库主人使用，不调用外部模型，应用不能借它们浏览私聊。
- MCP 的 `recall_memory`、`get_profile_summary`、`remember`、`log_conversation` 等工具按调用方权限处理。项目交接依次调用 `list_projects`、`get_project` 和 `update_project_task`。更新携带最新的 `revision`，冲突时重新读取、合并后再提交。
- 自动连接通过 `/api/vessels/detect` 和 `/api/vessels/{id}/infuse`、`uninfuse` 管理。仅对可识别的托管条目操作。原文件先备份，再检查并发变化。写入失败时回滚本次授权。停用的应用由 `GET /api/agents?archived=true` 查询，`POST /api/agents/{id}/reactivate` 仅恢复原身份和专属空间。

### 桌面通用设置

管理页通过 `GET /api/general` 读取宿主类型、版本、登录启动方式和三类有效授权数量。数量不代表客户端在线。只有 Windows 常用版的管理者能用 `PATCH /api/general/startup` 提交预期状态 `expected` 与新状态 `mode`，可选关闭、静默或打开网页。并发修改时需先刷新。

[托盘进程](../../scripts/windows/LoginShortcut.cs)只管理当前用户启动文件夹内属于本安装的快捷方式。请求不接受文件路径、脚本或额外启动参数。试用、服务器和源码服务均没有这项控制权。

## 私聊接入

### DeepSeek Harness

1. [插件](../../adapters/dsh)可以独立使用，仅在 DSH 保存工作区笔记。配对模式下，管理页用 `GET /api/dsh/package` 获取包信息，`GET /api/dsh/package/download` 下载。Windows 和服务器打包使用同一份白名单。
2. `POST /api/dsh/links` 选择角色、模式、写入和全局记忆范围。`POST /api/access/dsh` 在五分钟内一次性兑换。工作区标识与令牌绑定，每次请求重新核对角色、权限和工作区。`GET /api/dsh/links` 显示回执，`DELETE /api/tokens/{token_id}` 撤销。
3. [连接服务](../../src/anima/core/services/dsh.py)提供 `POST /api/v1/dsh/{status,recall,capture,disconnect}`。读取仅返回符合权限、隐私过滤和长度预算的提示。仅已交付的个人记忆进入条数和访问记录。`NULL` 表示尚无计数，可能是旧版回执。角色和语气提示不占条数。
4. 默认只读。开启写入后，「只补记忆」仅接受明确记忆请求。「角色与记忆」还会将正常完成的工作区用户发言归入本人的私聊。单次输入至多 2,000 字符，重复事件不再写入。记录按 `separate_senders=1` 隔离，跳过普通整理队列。详情见[接入指南](../adapters/dsh.md)。

### AstrBot

1. 管理页用 `POST /api/astrbot/links?pair=true` 提交角色、机器人配置 ID、已核对的账号引用和读写模式。每条连接限定同一平台。插件用 `POST /api/access/astrbot` 兑换一次性串，持久凭据留在 AstrBot 的插件存储。列表 `GET /api/astrbot/links` 不返回明文密钥。撤销沿用 `DELETE /api/tokens/{token_id}`。
2. [插件](../../adapters/astrbot/astrbot_plugin_anima/main.py)按宿主事件判断私聊、平台、机器人和稳定发送者 ID。先在客户端匹配，再核实 `status` 的账号范围。每次读取或记录由[服务端](../../src/anima/core/services/astrbot.py)重新校验令牌、角色、授权账号和操作。账号解除后重新绑定会产生新引用。
3. 模型请求前通过 `recall` 加入相处提示。本人还可使用角色的专属记忆和有权访问的「关于我」。发送后通过 `capture` 提交有消息 ID 的成对纯文本。按身份分开，重复事件只写一次。插件不替宿主管理平台会话，也无法证明投递成功。
4. 每条连接独立记录读取和写入时间。已连接的机器人不等待其他失联服务重连。拒绝或超时后暂时跳过该连接，下一次符合条件的请求再检查。离线消息不做补传。详情见[私聊接入](../adapters/astrbot.md)。

## 从原话到下一次回应

1. 导入或接收事件时按外部标识去重。已归属的私聊用户消息可成为[相处依据](../../src/anima/core/services/relationships.py)。按角色和人物分别计算，说话习惯对最近 60 条内的有效表达去重。已忽略的消息、停用的结论和手动修正分别保留。
2. 当前对话请求优先于历史习惯。[语气引导](../../src/anima/core/services/voice.py)按当前用语和最近回应生成简短提示。`POST /api/people/{pid}/relationships/{sid}/preview` 提供本地试写，保存使用相应关系的 `PATCH` 和版本号。
3. [自动整理](../../src/anima/core/services/dreaming.py)按会话分段。候选记忆需要可验证的出处，冲突或缺少用户依据的内容需要复核。每段处理和进度一起提交，失败的段落保留待处理状态。
4. [召回](../../src/anima/core/services/recall.py)先检查权限和场合，再构建允许使用的记忆、知识和历史片段。节能模式使用本地检索。深度模式能使用已配置的向量模型和重排接口。返回给应用的上下文不会自动变成最终回答。
5. [问起往事](../../src/anima/core/services/remembering.py)时，召回结果的 `asked` 写明记得多少：`none`、`vague`、`faint` 或 `clear`，问「你还记得我吗」时是 `known`，其他消息为 `null`。对应的固定提醒放在上下文最后，不复述问题或记忆。没有字面匹配时再按主题词找一遍，只有本人在内置对话里才会附上可能沾边的其他记忆。内置对话还会核对回答，发现没有依据的往事就重问一次模型。MCP 的 `recall_memory` 另外返回 `found` 和 `advice`。
6. [模型网关](../../src/anima/core/services/gateway.py)统一选择接口、模型用途和预算，记录外发元数据。密钥与数据库分开保存。更换目标地址或协议需要重新指定密钥或显式清空。

### 感受、修正与表达

[相处记录](../../src/anima/core/services/feelings.py)只处理启用后符合条件的新私聊。它按角色、人物和来源关联事件，按发言时间推算短期感受、未完成的约定与关系变化。群聊、助手发言和旧记录导入不会追溯改变心境。[可选模型解读](../../src/anima/core/services/interpretations.py)复用已获准的整理过程，低置信度或没有有效来源的候选不会采用。

管理页先读 `GET /api/people/{pid}/relationships/{sid}`，再用相对路径 `/moments?before=…` 翻阅更早的记录。向原关系地址提交 `PATCH` 时附带 `revision`。`reading` 内的 `id` 指向依据，`kind` 可指定允许的感受类别、`ignore` 或 `auto`。修正会重新计算后续影响，保留原话。`disposition` 只改变这段关系的表达选择。

[回应提示](../../src/anima/core/services/response.py)结合当前意愿、已知习惯与尚未解决的经历。自动引导不要求复述对方口头禅。明确追问短主题时，[本地检索](../../src/anima/core/textsearch.py)对主题检查词边界，沿用原有权限与可见性过滤。它无法保证识别同义改写。

管理接口 `POST /api/souls/{sid}/simulate` 默认使用 `use_llm=false` 和 `commit_turn=false`。本地预演允许在本机查找沉睡记忆，跳过对话、向量、重排调用和会话写入。显式要求保存时，原始发言仍按自动整理设置处理。只有 `generated_by=llm` 表示模型生成了回复，`dry_run` 提供本地检查结果。

对话页使用 `POST /api/souls/{sid}/simulate/stream`，请求内容和处理过程与 `/simulate` 相同，回答逐行送出 JSON：`{"say": …}` 是新写出的一段，`{"done": …}` 是与 `/simulate` 相同的完整结果，出错时为 `{"error", "message"}`，被停下时为 `{"stopped": true}`。开始送出后状态码固定为 200，错误写在行里；空行只用来保持连接。[边写边显示](../../src/anima/core/services/live.py)只提前送出整理后不会再变的文字，`mend=model` 时等改写结束再送。断开连接不会中断回答，`POST /api/souls/{sid}/conversation/stop` 才会：它按编号停下回答，并收回这一轮已经保存的原话；`again=true` 用于换个说法，不收回。

对话页另外传入 `history`（最近的对话）、`turn`（这一轮的编号）和 `tz`。同一编号重发时，用户的话只保存一次；已有保存的回复时直接返回，不再调用模型。编号写入外发日志的 `item_refs`，回执由日志推导，只列出真正放进上下文的记忆。`GET /api/souls/{sid}/conversation` 按场合返回已保存的对话和每轮回执，`POST /api/souls/{sid}/conversation/withdraw` 收回本页保存的原话。

[一起聊](../../src/anima/core/services/together.py)由 `/api/together` 管理。`POST /api/together/{tid}/talk` 逐行送出 JSON：`{"who"}` 表示轮到谁，`{"say"}` 是新写出的一段，`{"line"}` 是已保存的一句，`{"quiet"}` 表示这位没有要补充的，`{"missed", "message"}` 表示没能取得回答。每位伙伴单独调用一次模型，只收到自己的设定、可以分享的回忆、在场的人都知道的往事和自己听到过的话。请求必须带上页面显示的模型标识，模型换过就拒绝发送。同一编号重发时，用户的话只存一次，只补上还没开口的伙伴。伙伴与用户私聊时，可以想起自己在场时桌上说过的相关内容。

## 编辑、刷新与恢复

- 所有者通过 `POST /api/memories/batch` 提交操作及一组 `{id, revision}`，单批上限 200。冲突会中止整批。合并记录保留撤销所需的版本引用。清除一条记忆不会自动抹去原始对话。
- 前端先取 `GET /api/memories/state`，变化时分页读取 `GET /api/memories/feed`。读取端在同一上界内翻页，发现代次变化时重载。列表按需增加渲染行，数据刷新不会强制把全库重新加入页面。
- [整库备份](../../src/anima/core/services/backup_io.py)从 SQLite 在线快照取得附件清单、数据与数量。`GET /api/archive/backup` 下载 ZIP。`POST /api/archive/restore/preview` 检查清单、结构、内容摘要及 SQLite 完整性。`confirm` 或 `cancel` 使用预览标识。
- [自动备份](../../src/anima/core/services/backups.py)由后台线程每天调用一次整库备份，写完重读校验，再按天和周清理。开关、位置和已存文件的摘要记在数据目录的 `backups/auto.json`，不进数据库，所以数据库坏了也能找回。`GET`、`PUT`、`POST /api/archive/auto` 查看、设置和立即备份，恢复沿用 `restore/preview`，用 `auto_name` 指定。桌面服务打开数据库前先检查文件，读不出来时向托盘发 `ANIMA_RESCUE`，得到用户同意才切换。
- [切换数据](../../src/anima/core/services/recovery.py)前保存恢复点。替换中断时根据本地阶段记录继续或恢复原库。恢复后的数据库更换实例和接口标识，吊销应用令牌、清除模型用途并暂停整理。恢复点与备份内含私人数据。
- 单灵魂 `.anima` 和网页文本胶囊各自独立。公开模板导出会重新核对预览摘要。网页复制会重新核对勾选内容。手工导入的正文仍需由使用者判断。

[隐私边界](../security/principles.md) · [构建和验证](../../scripts/windows/README.md) · [当前验证记录](../development/verification/1.1.0.md)
