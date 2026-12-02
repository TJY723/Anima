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
- ⏳ WebUI 线框与视觉方向

## P0 核心产品 🔄
- ✅ 存储层、角色与人格版本、命名空间与授权、记忆三轴标签、版本/纠正/锁定、原始事件幂等导入、单实例锁
- ✅ 聊天记录导入器（通用 JSON、TXT、ST jsonl、ChatGPT 导出）、说话人映射、批次撤销（ChatGPT 未用真实导出验证）
- ⏳ 统一知识库（文件去重存储、分块、FTS、集合与授权）
- ⏳ ModelGateway（OpenAI 兼容 / Ollama）+ 出站日志
- ⏳ 自动提取与基础做梦（任务队列、水位、变更集、预算）
- ⏳ 召回上下文构建（L0–L2 + 解释）
- 🔄 REST API + WebUI 基础版：✅ 记忆中心、角色、记忆库与召回测试、时间线、迁移中心；⏳ 知识库、梦境、设置
- ✅ Windows 一键启动（`start.bat`）
- ⏳ 完整档案备份与恢复
- 验收：场景 C、D、G、H

## P1 跨平台闭环 ⏳
AstrBot 外部连接插件 · MCP Server · 角色卡/世界书导入导出（格式层已完成）与记忆→世界书编译 · 身份映射 · API 权限 · Docker。验收：场景 A、B、E、F。

## P2 智能与深度集成 ⏳
高级做梦 · 自适应权重 · 多级召回 · 冲突修正 · 历史状态检索 · AstrBot 内嵌模式 · ST 实时扩展 · 外部知识连接器。

## P3 产品化与生态 ⏳
更多平台 · 移动端 · 插件机制 · 角色主题 · 社区生态 · 其他 JIU 应用。
