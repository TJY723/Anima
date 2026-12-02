# menglimi 生态研究笔记

> 2026-12-01 · [源码] 浅克隆阅读（README、docs、metadata、目录结构、对外接口文档）。未在 AstrBot 中实际运行。
> 原则：借鉴经验，不复制品牌、名称、视觉和代码；许可证见研究报告 §2.1。

## 1. 演进史（从 metadata / CHANGELOG / 仓库描述推断）

| 时间 | 事件 |
|---|---|
| 2026-02 | screen_companion（识屏）—— 最早的陪伴类插件之一 |
| 2026-05 | private_companion（我会永远陪着你）创建，后成为中枢 |
| 2026-07 | remember_you（我会牢牢记住你）0.x：SQLite 结构化记忆、LivingMemory 风格阶段总结、私聊/群聊/自我时间线隔离、桥接对象 |
| 2026-07 起 | 记忆插件改 ID 为 memory_companion，版本 1.x → 2.6.11；仓库目录名仍为 remember_you |
| 2026-08 | content / reality / image / together / game 等独立 companion 插件 |
| 2026-10 | private_companion 7.0：架构重写（`companion_v2`），7 个扩展**随包内置**，6.7.0 旧版另建只读备份仓库；推出 lite 版 |
| 2026-10~11 | 对外接口收敛为 `companion.external-memory.v1`；首次配置引导、"陪伴小屋"管理页 |

规律：**先拆成多个独立插件快速试错 → 再收拢成一个中枢 + 契约**。每次大重构都保留旧版只读仓库给用户回退。这是值得学习的发布纪律。

## 2. 模块分工（7.x）

- **AstrBot 主回复管线**：模型、人格、会话历史、工具循环、发送。插件不接管普通回复。
- **private_companion**：角色档案（自我页）、生活/日程、熟人关系、轻量事实库、当轮感知注入、发送前表达编排、主动联系、7 个内置扩展。
- **memory_companion**：长期事实、证据、检索、纠正、生命周期与保留。设计文档明确："Memory 不建立第二套世界、日历、作品或投递状态"——**每个领域拥有自己的数据，记忆只拥有记忆**。

## 3. 记忆与人格如何关联

- 人格以 AstrBot 人格为主人格，插件不重复注入"自我"。
- "角色档案"分层：宿主人格 + 角色档案 + 三层配置（全局默认 / 私聊用户 / 群聊）+ 版本。
- 文档 `ROLEPLAY_VS_CHARACTER_CARD.md` 的核心论点："角色卡回答'她是谁'；运行时回答'她为什么现在说这句话、凭什么记得、什么时候不该说'。" —— 对我们的启示：**角色卡是导出格式，不是我们的内部模型**。

## 4. 历史聊天导入

`core/chat_import.py`（3.5k 行）：要求导出包含发送者；识别"说话人: 时间戳"格式的消息头；检查说话人数量判断私聊/群聊；可按日生成 `daily_digests`。另有 `qq_history.py`、`migration_livingmemory.py`（从 LivingMemory 保守迁移）。→ 我们的导入器至少要支持：QQ 导出 TXT、JSON 聊天记录、ST 的 `.jsonl` 聊天、ChatGPT/Claude 官方导出。

## 5. 角色记忆隔离

- "两个 bot 各记各的"：按 bot + 角色隔离；
- 共享规则（`shared-memory-tutorial.md`）："共享的是同一个角色 + 同一个私聊对象的长期记忆，不是所有窗口的聊天记录"；跨 Bot/平台需要用户手动"窗口合并"；**不同用户永不共享**。
- 群聊默认不采集，仅 @、回复、唤醒词时记；私聊内容不在群聊召回。

→ 对应我们的模型：外部身份映射（窗口合并）是用户显式操作；可见性是记忆属性。

## 6. 插件间通信

- 旧：MemoryCompanion "桥"对象，被 private_companion 自动发现。
- 新：`extension_api` + `companion.external-memory.v1`：`register_memory_provider(provider_id, read, write, summary, is_active, priority, timeout_seconds, handles_model_memory)`。
  - 读取请求身份：`context.scope`（安装/平台/Bot/账号/原生会话/类型/窗口）、`context.role` + `role_binding_revision`、`context.user` / `principal` / `audience`。
  - 返回 `{"items":[{content, id?, occurred_at?, source?}]}`；宿主按预算选完整条目，结果作为参考资料注入，**不成为指令**。
  - 写入：只推送日记/梦境/主动消息副本，按 `source_plugin + memory_id` 幂等。
  - 每种能力只选一个活动 provider，不广播，失败不改投。
- 统计 `summary` 返回固定六类计数。

## 7. 安装与配置流程

- "装上就能用，不用配置"作为第一卖点；旧库自动迁移；没有嵌入模型自动退回全文检索。
- 管理页（AstrBot 插件扩展页）默认打开"她记得的人"人物卡视图；"完整控制台"放在右上角；另有"三维终端"视图。
- Wiki 独立站点；QQ 群作为反馈渠道；爱发电自愿赞助。

## 8. 文档组织

- README 面向用户（"她是干什么的""第一次装上要做什么"），开发者文档在 `docs/`，有"三条阅读路径"索引、"权威稿 vs 日期化报告"分离、"证据等级 C/R/H"。
- 缺点：文档数量巨大（private_companion docs 52 个文件 + 多个 CSV），新人难以进入。→ 我们控制文档数量，保持一份索引。

## 9. 可直接转化为我们需求的点

1. 人物卡优先的召回包（profile-first recall）。
2. 遗忘速度与关系权重挂钩；淡化 ≠ 删除。
3. 核心记忆需要双信号。
4. 可见性/受众作为记忆属性。
5. 注入预算按价值装箱；提示词中不出现机器字段。
6. 多插件共存时显式声明"谁负责注入"。
7. 大版本重构保留旧版回退路径。
8. 没有嵌入模型时自动降级到全文检索，零配置可用。
