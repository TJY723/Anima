# ADR-0005：记忆三轴标签（领域 / 认知 / 时态）

- 状态：提议 · 日期：2026-12-01

## 背景
总纲 6.7 要求区分：现实事实、用户确认、AI 推断、未确认猜测、未实施计划、已完成事件、虚构世界设定、角色扮演内容、过期事实。现有项目通常只有一个"置信度"或"类型"字段，把这些混成一维，导致"小说里的城堡被当成用户资产""计划被当成完成"。

## 决定
每条记忆有三个正交字段：
- **realm 领域**：`reality` | `character_self` | `fiction:<world_id>`
- **epistemic 认知**：`user_confirmed` | `user_stated` | `ai_inferred` | `speculative`
- **temporal 时态**：`timeless` | `planned` | `ongoing` | `completed` | `expired`

另有 `supersedes` 链表达纠正关系，`valid_from/valid_to` 表达有效期，`confidence`（0..1）只作为提取器输出的数值参考。

## 约束
- global 空间只接受 `realm = reality`。
- 从 RP 会话提取的内容默认不是 reality，需要原文证据才能标为现实。
- 召回时根据当前场景选择允许的 realm（陪伴角色对话：reality + 本角色 self；小说创作：对应 fiction world）。
- `ai_inferred` / `speculative` 注入时附"可能"类措辞或不注入（可配置）。

## 后果
- 提取提示词与评测需要覆盖三轴；
- UI 需要以人能读懂的方式展示（例如"她的设定 / 你说过 / 我猜的 / 计划中"），不直接暴露枚举名。
