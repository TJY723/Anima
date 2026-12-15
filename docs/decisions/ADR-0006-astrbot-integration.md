# ADR-0006：AstrBot 三层接入策略

- 状态：提议 · 日期：2026-12-01 · 依据：AstrBot README（原生支持 MCP）；private_companion `docs/external-memory-provider.md`（`companion.external-memory.v1`）

> **候选版进展**　1.0.0-rc.2 已实现第二层的独立私聊插件，接口限定在 `/api/v1/astrbot/`。通用 MCP 仅适用于可信个人应用。第三层、插件自动探测和协同策略仍是提议。下文保留原设计，当前支持范围见[接入手册](../adapters/astrbot.md)。

## 三层
1. **MCP（零插件）**：AstrBot 原生支持 MCP。用户在 AstrBot 中添加我们的 MCP Server，即可让模型主动调用 search/read/propose。缺点：只有模型主动调用时才生效，没有自动捕获与自动注入。
2. **独立 AstrBot 适配插件（主力）**：监听消息 → 写原始事件；在 LLM 请求前调用 `/recall` 注入；平台身份映射；连接状态与权限配置。插件本身是薄客户端，不持有记忆数据。
3. **陪伴生态兼容层**：检测到 `astrbot_plugin_private_companion` 时，可选注册为 `companion.external-memory.v1` memory provider（read / write / summary），让"我会永远陪着你"用户直接使用我们的记忆。

## 冲突处理
- 同时启用 memory_companion / LivingMemory 等记忆插件时，插件设置页显示检测结果，并提供三种模式：`由久忆负责注入`（推荐，其他插件仅保留各自功能）、`仅捕获不注入`、`仅 MCP 工具`。
- 注册陪伴 provider 时默认 `handles_model_memory=False`；只有用户选择"由久忆负责注入"且第 2 层插件已启用注入时才设为 True，避免双重注入。

## 待验证（Phase 0 剩余）
- 在本机 AstrBot 4.27+ 实测三层是否都能工作，记录到 `docs/adapters/astrbot.md`。
