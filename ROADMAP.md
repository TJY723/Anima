# 路线图

优先级以 [统一需求 §13](docs/product/requirements.md#13-优先级) 为准。✅ 有真实运行证据 · 🔄 进行中 · ⏳ 未开始。

## Phase 0：研究与设计 🔄
- ✅ 需求合并（总纲 + 补充文档 → `docs/product/requirements.md`）
- ✅ menglimi 生态、SillyTavern 格式、记忆竞品、B 站初步调研
- ✅ AstrBot 4.29.4 插件机制源码研究；依赖白名单对照本机 venv
- ✅ 架构 v0.2（核心库 + 宿主）、ADR-0001～0007
- ✅ SillyTavern 1.19.0 实机导入与触发验证
- ⏳ 开发者决定：许可证（ADR-0004）
- ⏳ AstrBot 实机加载 JiuRecall 插件；EverOS / LongMemory 召回对照
- ✅ 灵魂视觉语言（`docs/design/soul-visual-language.md`：「幽夜灵息 / 素瓷微光」双主题与有机灵息场）

## P0 核心产品 🔄
- ✅ 存储层、角色与人格版本、命名空间与授权、记忆三轴标签、版本/纠正/锁定、原始事件幂等导入、单实例锁
- ✅ 聊天记录导入器（通用 JSON、TXT、ST jsonl、ChatGPT 导出）、说话人映射、批次撤销（ChatGPT 未用真实导出验证）
- ✅ 统一知识库（SHA-256 去重文件仓、Markdown 智能分块、FTS5 + Embedding 向量检索、文集与角色/工具授权）
- ✅ ModelGateway（OpenAI 兼容 / Ollama 对话与嵌入、标准 `/rerank` 重排序、Windows 凭据库密钥存储、每日 Token 预算）+ 出站日志
- ✅ 自动提取与基础做梦（持久化任务队列、增量 rowid 水位、默认免打扰静默整理、全局与主体自动摘要、可退回变更集；待补真实大模型长语料评测）
- ✅ 召回上下文构建（L1 全局/主体摘要 + L2 长期记忆 + L3 知识库 + L4 跨对话历史原文片段；快速/深度双模 + Rerank 解释）
- 🔄 REST API + 灵魂风格 WebUI：✅ 灵枢、灵境、按归属记忆、知识库、角色、容器中心（本机自动感应 + 一键安全注入 + 灵魂胶囊 + MCP/服务器令牌）、快/深召回测试、梦境、时间线、导入、模型与设置；⏳ 备份恢复
- ✅ Windows 一键启动（`start.bat`）
- ⏳ 完整档案备份与恢复
- 验收：场景 C、D、G、H

## P1 跨平台闭环 ⏳
AstrBot 外部连接插件 · MCP Server · 角色卡/世界书导入导出（格式层已完成）与记忆→世界书编译 · 身份映射 · API 权限 · Docker。验收：场景 A、B、E、F。

## P2 智能与深度集成 ⏳
高级做梦 · 自适应权重 · 多级召回 · 冲突修正 · 历史状态检索 · AstrBot 内嵌模式 · ST 实时扩展 · 外部知识连接器。

## P3 产品化与生态 ⏳
更多平台 · 移动端 · 插件机制 · 角色主题 · 社区生态 · 其他 JIU 应用。
