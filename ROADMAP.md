# 路线图

优先级以 [统一需求 §13](docs/product/requirements.md#13-优先级) 为准。✅ 有真实运行证据 · 🔄 进行中 · ⏳ 未开始。

## Phase 0：研究与设计 🔄
- ✅ 需求合并（总纲 + 补充文档 → `docs/product/requirements.md`）
- ✅ menglimi 生态、SillyTavern 格式、记忆竞品、B 站初步调研
- ✅ AstrBot 4.29.4 插件机制源码研究；依赖白名单对照本机 venv
- ✅ 架构 v0.2（核心库 + 宿主）、ADR-0001～0007
- ✅ SillyTavern 1.19.0 实机导入与触发验证
- ✅ 原创代码、文档与图标采用 Apache-2.0（[ADR-0004](docs/decisions/ADR-0004-license.md)）
- ⏳ AstrBot 实机加载 Anima 插件；EverOS / LongMemory 召回对照
- ✅ 灵魂视觉语言（`docs/design/soul-visual-language.md`：「幽夜灵息 / 素瓷微光」双主题与有机灵息场）

## P0 核心产品 🔄
- ✅ 存储层、角色与人格版本、命名空间与授权、记忆三轴标签、版本/纠正/锁定、原始事件幂等导入、单实例锁
- ✅ 聊天记录导入器（通用 JSON、TXT、ST jsonl、ChatGPT 导出）、说话人映射、批次撤销（ChatGPT 未用真实导出验证）
- ✅ 统一知识库（SHA-256 去重文件仓、Markdown 智能分块、FTS5 + Embedding 向量检索、文集与角色/工具授权）
- ✅ ModelGateway（OpenAI 兼容 / Ollama 对话与嵌入、标准 `/rerank` 重排序、Windows 凭据库密钥存储、每日 Token 预算）+ 出站日志
- ✅ 自动提取与基础做梦（持久化任务队列、增量 rowid 水位、默认免打扰静默整理、全局与主体自动摘要、可退回变更集；待补真实大模型长语料评测）
- ✅ 召回上下文构建（L1 全局/主体摘要 + L2 长期记忆 + L3 知识库 + L4 跨对话历史原文片段；快速/深度双模 + Rerank 解释）
- 🔄 REST API + 灵魂风格 WebUI：✅ 灵枢、灵境、按归属记忆、知识库、角色、容器中心（本机自动感应 + 一键安全注入 + 灵魂胶囊 + MCP/服务器令牌）、快/深召回测试、梦境、时间线、导入、模型与设置、全量备份下载；⏳ WebUI 内恢复（目前只能用 `anima restore`）
- ✅ Windows 一键启动（`start.bat`）
- ✅ 完整档案备份与恢复（见 M0）
- 验收：场景 C、D、G、H

## M0：数据安全基线与可复现基准 ✅
- ✅ SQLite 在线一致性热备份、SHA-256 校验与 `PRAGMA integrity_check` 恢复（`anima backup` / `anima restore` + WebUI 下载）
- ✅ 永久基准脚本 `benchmarks/bench_core.py`（实测 1k Eco `5.06 ms`、5k Eco `13.06 ms`、5k 备份 `188.1 ms` / 恢复 `115.3 ms`、2k 向量扫描 `41.95 ms`）
- ✅ 权限、隐私隔离（Audience Gate）、审计日志与数据主权确立为不可关闭基础设施

## M1：模块化灵魂底座、意志与 `.anima` 归档 ✅
- ✅ 模块注册表与 5 套预设（`memory_only` / `pro_assistant` / `creative_lore` / `full_soul` / `app_backend`）+ 8 模块依赖闭环
- ✅ 独立可选意志模块（`will`：长期目标/主动意图/偏好 + `passive`/`suggest`/`proactive` 自主度）与价值观/自我叙事（`values_self`）
- ✅ 四层作用域（`global` / `project` / `character` / `visibility=private`）+ SQL 物理级 Audience Gate + `mode=auto` 自动升级
- ✅ `.anima` 开放灵魂归档导入导出（`private_full` 与 `share_sanitized`，内置可读 `readable/SOUL.md`）
- ✅ 内置灵魂交互体验台（`POST /api/souls/{sid}/simulate`）+ 渐进披露 WebUI + 国内模型预设与 30 天 RMB 费用监控（50+ 项测试全通过）

## 人物与项目预览

- ✅ 本地人物档案、账号确认关联、角色与场合称呼、离线预览。非私聊场合不拼入私密摘要和原始对话。
- ✅ 本地任务与修改历史、倒计时、进度和归档。通过两个应用身份验证 MCP 按授权交接及版本冲突处理。
- ✅ 按角色和人物分开积累私聊观察，可查看依据、纠正和暂停。项目阶段支持定位、推进、查看历史和恢复。
- ⏳ 实际 QQ / 微信适配器传入发送者与受众、用真实 Codex 和 Claude 客户端验证接手流程。详见[接入说明](docs/product/people-and-projects.md)。

## M2：跨平台实时插件与混合认知引擎 ⏳
- AstrBot 原生插件、SillyTavern 实时扩展、角色卡/世界书可视化编排与记忆→世界书自动编译
- 混合认知记忆整理与跨群冲突消解（基于真实多月长对话评测准确率与召回率）
- Docker 一键部署镜像

## M3：开放生态与 ASP 协议标准化 ⏳
- 标准化 ASP（Anima Soul Protocol）开放协议、第三方应用 SDK 接入、社区灵魂包分发与插件市场
- 移动端轻量观测与跨端同步
