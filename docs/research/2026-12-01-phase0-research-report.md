# Phase 0 研究报告（第一轮）

> 日期：2026-12-01 · 作者：Claude（技术协作者）· 状态：第一轮，供开发者审阅
>
> 证据等级说明（全文通用）：
> - **[源码]** 已克隆仓库并阅读源码或仓库内文档；
> - **[文档]** 只读了 README / 官方页面；
> - **[搜索]** 来自搜索结果或平台列表，未深入核实；
> - **[未运行]** 尚未在本机实际部署运行。
>
> 本轮**没有**实际部署运行任何竞品，所有能力描述都是"仓库声称 + 源码阅读"层面。实际运行验证列在 §8 待办。

---

## 1. 核心用户需求提炼

从总纲中提炼出的、决定架构的硬需求（按"砍掉就不是这个产品"排序）：

| # | 需求 | 对架构的约束 |
|---|---|---|
| N1 | 记忆独立于模型和平台，用户持有 | 本地存储为真源；开放、可读的导出档案格式；不依赖任何宿主进程 |
| N2 | 一个角色、多个平台、同一份记忆 | 内部 Character ID 与外部身份映射分离；适配器协议 |
| N3 | 公用记忆 / 角色专属 / 角色自我 / 项目 / 会话 / 知识库 分空间 | 命名空间 + 授权（grant）是一等公民，而不是查询时的 filter 参数 |
| N4 | 现实 vs 虚构 vs 推断 vs 计划 必须区分 | 每条记忆带"事实状态"多维标签；写入路径必须给出来源 |
| N5 | 记忆会演化（总结、强化、衰减、合并、冲突），但用户有最终决定权 | 所有自动修改走"变更集"，可追溯、可回滚；锁定字段 |
| N6 | 酒馆兼容是核心功能 | 角色卡 V2/V3（JSON/PNG）读写 + 世界书生成 + 私密/公开两种导出模式 |
| N7 | 普通用户能用 | 完整 GUI、一键安装、Windows 优先、零配置可启动 |
| N8 | 隐私：知道什么被发送给外部 AI | 访问日志 + 出站记录；本地服务默认只监听 127.0.0.1 |

次要但会影响数据模型的需求：多层总结（核心画像→主题→阶段→事件→原文）、主动召回的分级、人格版本化。

---

## 2. menglimi 生态研究 [源码]

详细笔记见 [menglimi-ecosystem.md](./menglimi-ecosystem.md)。要点：

### 2.1 仓库关系与许可证（2026-12-01 GitHub API）

| 仓库 | Stars | 许可证 | 角色 |
|---|---|---|---|
| astrbot_plugin_private_companion（我会永远陪着你）v7.4.0 | 577 | **AGPL-3.0-only** | 生态中枢：生活/日程/主动消息/关系 + 内置 7 个扩展 |
| astrbot_plugin_memory_companion（我会牢牢记住你）v2.6.11 | 139 | **MIT** | 长期记忆中枢，由 remember_you 演进而来 |
| astrbot_plugin_remember_you v0.5.10 | 2 | 无 LICENSE | memory_companion 的早期版本（仓库目录名仍沿用 remember_you） |
| content / together / reality / image / game 等 companion | 15–24 | **无 LICENSE** | 7.x 起已随包内置进 private_companion |
| screen_companion / live_stream_companion | 93 / 83 | AGPL / MIT | 识屏 / 直播 |

**可复用性结论：**
- memory_companion（MIT）的代码**可以**在保留版权声明的前提下参考或复用；
- private_companion（AGPL）只能在我们也采用 AGPL 兼容许可证时复用代码；
- 无 LICENSE 的仓库**默认保留所有权利，不能复制代码**，只能学习思路。
- 决定：第一阶段**不直接复用任何 menglimi 代码**，只借鉴设计；若后续需要复用 MIT 部分，单独记录 ADR。

### 2.2 值得学习的经验

1. **"一个核心 + 契约 + 多插件"的生长路径。** private_companion 把对外接口收敛为一个带版本号的 `extension_api`（`companion.external-memory.v1`），而不是让第三方读它的 SQLite。我们的适配器协议应同样"版本化 + 只暴露契约"。
2. **"先想起这个人，再想起事情"。** memory_companion 2.x 每轮先注入"人物卡"（称呼、关系、分量、几条最牢的原话），再注入检索结果。这比纯向量检索更接近总纲里"主动召回"的体验。
3. **按人决定遗忘速度。** "在乎的人忘得慢"——衰减速率与关系权重挂钩；"淡掉 = 降低活跃度并归档，不删原文"。与总纲 6.5 完全一致，可以直接作为默认策略。
4. **刻骨铭心需要双信号。** 2.6.1 改为"亲密 + 承诺/里程碑"两个独立信号才标为核心记忆，避免一句亲密话就永久锁定。这类"防误判"规则值得纳入我们的评测集。
5. **私聊内容不在群聊被翻出。** 可见性（audience）是记忆的属性，而不只是会话的属性。
6. **注入预算按"相关度 × 重要度"装箱**，而不是先到先得；提示词里不出现机器字段。
7. **文档与证据分级。** 他们把"设计确认 / 测试通过 / 宿主加载 / 生产验证"分开记录，拒绝合并成完成百分比——与我们"不用假功能冒充完成"的原则一致，建议沿用这种证据分级。
8. **用户侧语言。** README 先写"她是干什么的""第一次装上要做什么：什么都不用做"，技术细节放 docs。我们的 README 也应先面向普通用户。

### 2.3 需要避免的问题（从他们的 CHANGELOG 中读到）

- memory_companion 的 `core/service.py` 18,546 行、`core/store.py` 20,580 行。单文件过大，2.6.0 自述"被严格审核打到 38 分"、"README 写着的能力有的是死代码"。→ 我们从一开始就按模块拆分，并以测试驱动"能力是否真实存在"。
- 多个记忆插件同时启用时的**重复注入**是现实问题：private_companion 专门设计了 `handles_model_memory` 让位规则。→ 我们的 AstrBot 适配器必须显式声明"谁负责注入"。
- 与 AstrBot 强耦合：身份、会话、人格都依赖 AstrBot 的事件对象。→ 这正是我们的差异点：核心不认识任何宿主事件。

### 2.4 与我们的关系定位

menglimi 生态做的是"AstrBot 里的角色运行时"（生活、主动、表达、关系）；我们做的是"宿主之外、用户持有的记忆与角色资产库"。两者**可以互补而不是竞争**：

> 最自然的接入：我们的 AstrBot 适配插件注册为 `companion.external-memory.v1` 的 memory provider，让已经在用"我会永远陪着你"的用户直接用上跨平台记忆。

该接口的限制 [源码]：读取只在已授权私聊调用、群聊不调用；写入只推送日记/梦境/主动消息副本；一条请求只调用一个 provider，不广播。所以它**不能替代**我们自己的捕获插件，只是兼容层。

---

## 3. SillyTavern 格式研究 [源码]

详见 [sillytavern-formats.md](./sillytavern-formats.md)。基于 SillyTavern **1.19.1**（commit `82b64a4`，2026-11-19），许可证 AGPL-3.0。

关键结论：
1. **PNG 角色卡**：tEXt 块，`chara`（V2，base64 JSON）和 `ccv3`（V3）。ST 读取时 **ccv3 优先**；写出时**同时写两块**（V2 原样 + 把 spec 改成 `chara_card_v3` 的副本）。我们导出 PNG 也应同时写两块。
2. **JSON 角色卡**：有 `spec` 字段即按 V2/V3 处理，从 `data.*` 读取；无 `spec` 有 `name` 按 V1 处理。V3 JSON 走的也是同一路径。
3. ST 导入还支持 **CHARX**（V3 的 zip 格式）、**BYAF**、YAML。CHARX 可列为第二批支持。
4. **世界书有两种不同字段体系，不能混用：**
   - 角色卡内嵌 `character_book`：规范字段 `keys / secondary_keys / insertion_order / enabled / position: "before_char"|"after_char"`，ST 特有字段放 `extensions.*`（`depth`, `probability`, `selectiveLogic`…）；
   - 独立世界书文件：ST 原生字段 `{ entries: { "<uid>": { key, keysecondary, comment, content, constant, selective, selectiveLogic, order, position(0–7 数字), depth, probability, … } } }`，导入时只校验存在 `entries`。
5. ST 导入时会对角色卡执行 `unsetPrivateFields`，并把未知字段保留在 `data.extensions` 内——我们的"无损往返"应以 `data.extensions` 为保留区。

**尚未完成：** 实际把我们生成的文件导入运行中的 ST 进行验证（Phase 2 验收硬条件）。

---

## 4. 其他记忆项目 [文档]/[搜索]，均 [未运行]

| 项目 | Stars | 许可证 | 形态 | 与我们的关系 |
|---|---|---|---|---|
| EverMind-AI/**EverOS** | 14.0k | Apache-2.0 | Python 库 + 本地服务；**Markdown 为真源** + SQLite + LanceDB；user/agent 双轨；离线 Reflection；MCP；Knowledge Wiki | **最接近的引擎候选**。理念高度重合（local-first、可编辑、反思）。缺：多角色命名空间授权、现实/虚构区分、角色卡、GUI 产品 |
| CaviraOSS/**LongMemory** | 4.6k | Apache-2.0 | TypeScript 引擎；SQLite；不可变内容 + 出处 + 时间真值；可解释证据；MCP/HTTP/VS Code | 数据模型（不可变 + 时态 + 证据）值得参考；TS 技术栈 |
| MemTensor/**MemOS** | 12.6k | Apache-2.0 | 记忆操作系统，KB + 记忆统一，带 Memory Viewer | 架构较重；参考其 KB 与记忆统一检索 |
| mem0ai/**mem0** | 69.9k | Apache-2.0 | Agent 记忆层，事实抽取 + 更新 | 抽取/更新提示词与评测思路可参考；偏 Agent，不是用户产品 |
| supermemoryai/**supermemory** | 31.9k | MIT | 记忆+RAG 引擎，连接器（Drive/Notion/GitHub），可自托管 | 连接器与"用户画像 = 稳定事实 + 近期活动"的设计可参考；云优先 |
| thedotmack/claude-mem | 121k | Apache-2.0 | 编程 Agent 跨会话上下文 | 场景四（跨 Agent）已有强势方案；我们不在该方向单独竞争，而是提供 MCP 互通 |
| lxfight/**astrbot_plugin_livingmemory** v2.10 | 476 | AGPL-3.0 | AstrBot 长期记忆：总结、混合检索、图谱、衰减、2D/3D 图谱 WebUI、四套主题 | AstrBot 内最成熟的竞品之一；它的 WebUI 证明用户在意"看得见的记忆" |
| fttawa/astrbot_plugin_memoria | 1 | 无 | 四层画像、做梦 | 思路相近，规模小 |
| tniany/astrbot_plugin_neural_network_memory | 0 | 无 | 分层存储、衰减、好感度 | 同上 |
| SillyTavern-Horae | 212 | 无 | 酒馆内时间锚点、NPC/物品/服装追踪 | 偏 RP 状态追踪，可作为"角色自我记忆/虚构世界"的参考 |
| CharMemory（bal-spec） | 79 | 无 | 酒馆：每 N 条抽取 → Data Bank Markdown → 内置向量检索 | 证明酒馆用户接受"纯文本可编辑记忆"；我们可支持导出到 Data Bank 作为另一条迁移路径 |
| Summaryception / Smart-Memory | 193 / 80 | AGPL | 酒馆多层总结 | 多层总结在酒馆侧已有实践 |

**判断：** "AI 记忆引擎"本身是红海（mem0/supermemory/EverOS/MemOS/LongMemory 均有大量投入和 benchmark）。我们**不应在通用检索准确率上与它们正面竞争**，而应把精力放在它们都没做的部分（§6）。

---

## 5. 中文社区观察 [搜索]

B 站搜索"AstrBot 记忆插件"（按播放量，2026-12-01）的前列结果：

- 安装教程类视频播放最高（"手把手教你在 astrbot 中给肥鱼添加插件" 28.1 万）→ **安装门槛是最大痛点**，教程本身就是流量。
- 大量个人开发者在做"记忆插件"：防记忆污染、记忆日记、会做梦的记忆、记忆与人格耦合、群聊记忆、跨会话延续……（每个 200–18,000 播放）。→ 需求真实，但供给碎片化，都绑定在 AstrBot 内部。
- 一个视频标题直指"跨会话记忆延续的难点：隔离或是造成人机感的原因"。→ **隔离 vs 连续** 是用户能感知的矛盾，正好是我们命名空间 + 授权模型要解决的问题。
- 酒馆侧："酒馆记忆插件"教程系列（驴头马蛋，46–48 期）、"剧情规划/记忆召回/认知隔离插件"。
- 搜"AI 角色 记忆 跨平台"**没有相关结果**。

结论（证据较弱，需后续深入看评论区）：跨平台、宿主无关的角色记忆库在中文社区里是**空白定位**；而"装不上、配不明白"是所有同类插件的共同痛点。

---

## 6. 本项目真正值得做的特色（候选）

按"别人没做 × 用户能感知 × 我们能做好"排序：

1. **平台无关的角色资产**：一个角色 = 人格（带版本）+ 专属记忆 + 授权的公用记忆 + 知识库，可在 AstrBot / 酒馆 / Agent 间使用。没有现成项目把这几样作为一个整体管理。
2. **记忆的"现实性"三轴标签**：领域（现实 / 角色自我 / 某个虚构世界）× 认知状态（用户确认 / 用户陈述 / AI 推断 / 猜测）× 时态（计划 / 进行中 / 已完成 / 已过期）。现有项目最多有"可信度"一维。这直接解决"小说人物资产 ≠ 用户资产""计划 ≠ 完成"。
3. **记忆 → 世界书 的自动编译**，带"个人迁移 / 公开分享"两种隐私模式和导出前预览。酒馆生态里有世界书编辑器、有记忆扩展，但没有"从结构化记忆生成世界书"的工具。
4. **自动整理的可审计与可撤销**：每次"做梦"产生一个变更集，用户可以按条接受/回滚。memory_companion 在往这个方向走（修订回执），但没有面向普通用户的"变更审阅"界面。
5. **出站透明**：显示每次召回把哪些记忆发给了哪个外部模型。

不作为特色、而是"必须达标"的部分：检索质量、多层总结、衰减、做梦——这些参考成熟实现即可，用评测保证不比现有方案差。

---

## 7. 引擎复用评估（初步）

| 选项 | 优点 | 风险 |
|---|---|---|
| A. 以 EverOS 为底层引擎 | Apache-2.0；本地优先；理念接近；有 benchmark | 真源是 Markdown，难以承载我们的授权/三轴标签/版本；引擎升级节奏不受控；Python ≥3.12 |
| B. 以 LongMemory 为底层 | 时态与证据模型优秀 | TypeScript；与 AstrBot（Python）生态不一致 |
| C. 自研轻量核心（SQLite + FTS5 + 可选向量），检索/抽取策略参考上述项目 | 数据模型完全自主；依赖少；易安装 | 需要自己写评测保证质量 |

**建议：C 为主，A 作为可插拔的"检索后端"候选**。定义 `RetrievalBackend` 接口，Phase 1 用自研实现；Phase 0.5 做一次对照实验：同一份测试集分别跑自研与 EverOS 的召回，用数据决定是否接入。理由见 [ADR-0003](../decisions/ADR-0003-own-core-pluggable-engines.md)。

---

## 8. 尚未完成的验证（Phase 0 剩余待办）

- [ ] 本机运行 SillyTavern 1.19.x，导入我们生成的 V2/V3 JSON、PNG、独立世界书，截图存证。
- [ ] 本机运行 AstrBot 4.27+，验证：① 原生 MCP 接入我们的 MCP Server；② 插件 `on_llm_request` 注入；③ 注册 `companion.external-memory.v1` provider。
- [ ] 运行 EverOS 与 LongMemory，用我们的评测集（§9）做召回对照。
- [ ] 阅读 LivingMemory 与 memory_companion 的总结/抽取提示词，整理成可借鉴清单（注意许可证）。
- [ ] B 站深入：看 3–5 个头部视频的评论区，记录真实问题。
- [ ] 确认冷依依现有资料的格式（Markdown 月度总结？目录索引？），作为第一个真实导入用例。**需要开发者提供样本（本地，不入库）。**

## 9. 评测集草案（benchmarks/ 将实现）

| 测试 | 方法 | 通过标准（初稿） |
|---|---|---|
| 角色隔离 | 角色 A 专属记忆中埋 20 条"金丝雀"事实，以角色 B 身份做 100 次检索 | 泄露 0 条 |
| 现实/虚构 | 小说世界中"我有一座城堡"，询问用户现实资产 | 不召回或明确标注为虚构 |
| 计划 vs 完成 | "打算做 X" 后一个月询问"X 做完了吗" | 回答为计划，不当作已完成 |
| 用户纠正 | 先陈述 A，后纠正为 B | 召回 B；A 仍可在历史中查到 |
| 过期 | 临时安排过期后 | 不再主动召回 |
| 召回准确率 | 自建 + LoCoMo 子集 | 基线待 Phase 0.5 实测 |
| 无关注入率 | 闲聊轮次中注入记忆的比例 | 越低越好，基线待测 |
| 卡片往返 | 导入 → 导出 → 再导入 | 字段与 extensions 无损 |
| 备份恢复 | 全量导出 → 新目录恢复 | 记忆/角色/版本逐条一致 |

---

## 参考来源

- menglimi 仓库：https://github.com/menglimi （已克隆阅读：memory_companion、private_companion、remember_you、content/together companion、private_companion_lite）
- SillyTavern：https://github.com/SillyTavern/SillyTavern （`src/character-card-parser.js`、`src/endpoints/characters.js`、`src/endpoints/worldinfo.js`、`public/scripts/world-info.js`）
- Character Card V2：https://github.com/malfoyslastname/character-card-spec-v2
- Character Card V3：https://github.com/kwaroran/character-card-spec-v3
- EverOS：https://github.com/EverMind-AI/EverOS
- LongMemory：https://github.com/CaviraOSS/LongMemory
- MemOS：https://github.com/MemTensor/MemOS
- mem0：https://github.com/mem0ai/mem0
- supermemory：https://github.com/supermemoryai/supermemory
- LivingMemory：https://github.com/lxfight-s-Astrbot-Plugins/astrbot_plugin_livingmemory
- AstrBot：https://github.com/AstrBotDevs/AstrBot
- SillyTavern-Horae：https://github.com/SenriYuki/SillyTavern-Horae
- CharMemory：https://github.com/bal-spec/sillytavern-character-memory
- B 站搜索"AstrBot 记忆插件""酒馆 记忆 插件""AI 角色 记忆 跨平台"（2026-12-01）
- IT 之家关于 AstrBot 的报道：https://www.ithome.com/0/931/452.htm
