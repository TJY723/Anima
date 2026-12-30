# 路线图

## 1.4.0 · 公开测试版

已检查（2026-12-30，Windows 11）：

- 安装包：全新安装、从 1.3.0 升级、同版本修复都正常，升级后记忆和应用连接还在。
- 问起没发生过的事：用本机小模型问 10 句，10 句都承认不记得，其中 1 句又添了编出来的细节。
- 手机连 DeepSeek Harness：用插件的真实代码核对过配对和证书，还没用真手机试过。

还要在真实环境里试：QQ 和微信里的提醒、语音、表情包和天气，云端模型和声音，没装过 Anima 的 Windows，连续多天运行。

## 1.3.0 · 公开测试版

已实测（2026-12-24，Windows 11，真实应用与真实模型）：

- Codex CLI：能读到公用记忆，也能存入自己的记忆。直接提问时需要勾选「让它主动使用记忆」，否则可能只查自带的记忆。
- Antigravity：直接提问就能查到，并注明来源。
- Claude Code：连接正常，真实问答待测。
- QQ 私聊：经 AstrBot 收发和读取记忆正常。群聊和主动消息待测。

接下来按这个顺序做：

1. 用真实模型检查自动整理、对话、一起聊、看图和云端声音。在干净的 Windows 上核对安装过程。
2. 群聊长期记忆：分清谁说的，私聊内容不带进群。
3. 浏览器插件：在 ChatGPT 网页里查找和保存记忆。
4. 酒馆实时插件：聊天时读取和保存，不再只靠导入导出。角色卡已经可以直接导入。
5. Mac 版。
6. 记忆关系图：先做成查看记忆的一种方式，不改变查找方法。

暂不做：识别屏幕、手机应用。

## 1.1.0 · 本地候选版

- 已实现[相处记录与纠正](docs/product/people-and-projects.md)、[DeepSeek Harness 接入](docs/adapters/dsh.md)和[桌面启动偏好](docs/product/quick-start.md#startup)。[验收记录](docs/development/verification/1.1.0.md)区分真实宿主、虚构消息和模型对照。
- 公开分发前仍需核对正式下载地址、插件来源和实际目录收录状态。当前本地包没有自动更新或 Windows 发布者签名。
- 后续重点是比较跨周对话中的分歧修复和约定延续，补充真实用户对误读、打扰频率和表达差异的反馈。未经同意不收集对话。

## 1.0.0-rc.2 · 预发布

- [单人服务器](docs/product/server.md)已能从离线包或源码包启动，浏览器单次配对，支持备份、独立卷恢复和 HTTPS 反向代理。
- [AstrBot 聊天记忆](docs/adapters/astrbot.md)提供独立插件包。已在真实插件管理器中用虚构平台事件测试，暂未提交插件市场。
- 正式版仍需验收。实际 QQ 与微信链路、独立服务器环境、外部模型的长期质量仍需验证。详见[本版记录](docs/development/verification/1.0-rc2.md)。

## 1.0.0-rc.1 · 桌面候选

- 已实现本机管理会话、独立应用令牌、旧连接重新授权、停用与撤销。
- 个人首页可以追溯和调整相处印象、态度、说话习惯。项目支持阶段线、版本化交接与按项目授权。
- 批量合并、过期、回收站、增量刷新、整库校验与恢复、安装修复已接入桌面版。
- [候选版验收记录](docs/development/verification/1.0-rc1.md)区分离线回放、应用实测、长时间运行与尚未覆盖的环境。
- 正式发布前需复核隐私、发行文件、兼容范围、已知问题与旧版升级指引。真实长对话质量仍需独立测试。

## 早期阶段与后续目标

优先级以 [统一需求 §13](docs/product/requirements.md#13-优先级) 为准。✅ 有真实运行证据 · 🔄 进行中 · ⏳ 未开始。

## Phase 0：研究与设计 🔄
- ✅ 需求合并（总纲 + 补充文档 → `docs/product/requirements.md`）
- ✅ menglimi 生态、SillyTavern 格式、记忆竞品、B 站初步调研
- ✅ AstrBot 4.29.4 插件机制源码研究；依赖白名单对照本机 venv
- ✅ 架构 v0.2（核心库 + 宿主）、ADR-0001～0007
- ✅ SillyTavern 1.19.0 实机导入与触发验证
- ✅ 原创代码、文档与图标采用 Apache-2.0（[ADR-0004](docs/decisions/ADR-0004-license.md)）
- ✅ 在隔离的 AstrBot 4.29.4 加载 ZIP，验证安装、热重载、权限与撤销
- ⏳ EverOS / LongMemory 召回对照
- ✅ 灵魂视觉语言（`docs/design/soul-visual-language.md`：「幽夜灵息 / 素瓷微光」双主题与有机灵息场）

## P0 核心产品 🔄
- ✅ 存储层、角色与人格版本、命名空间与授权、记忆三轴标签、版本/纠正/锁定、原始事件幂等导入、单实例锁
- ✅ 聊天记录导入器（通用 JSON、TXT、ST jsonl、ChatGPT 导出）、说话人映射、批次撤销（ChatGPT 未用真实导出验证）
- ✅ 统一知识库（SHA-256 去重文件仓、Markdown 智能分块、FTS5 + Embedding 向量检索、文集与角色/工具授权）
- ✅ ModelGateway（OpenAI 兼容 / Ollama 对话与嵌入、标准 `/rerank` 重排序、Windows 凭据库密钥存储、每日 Token 预算）+ 出站日志
- ✅ 自动提取与基础做梦（持久化任务队列、增量 rowid 水位、默认免打扰静默整理、全局与主体自动摘要、可退回变更集；待补真实大模型长语料评测）
- ✅ 召回上下文构建（L1 全局/主体摘要 + L2 长期记忆 + L3 知识库 + L4 跨对话历史原文片段；快速/深度双模 + Rerank 解释）
- ✅ REST 与 WebUI 已接入个人首页、资料库、连接应用、导入、模型与设置、整库下载及本机恢复。
- ✅ Windows 一键启动（`start.bat`）
- ✅ 完整档案备份与恢复（见 M0）
- 验收：场景 C、D、G、H

## M0：数据安全基线与可复现基准 ✅
- ✅ SQLite 在线一致性热备份、SHA-256 校验与 `PRAGMA integrity_check` 恢复（`anima backup` / `anima restore` + WebUI 下载）
- ✅ 核心库性能、关键词召回与标注对话回放脚本见 [benchmarks](benchmarks)。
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
- ✅ 已在隔离环境由 Codex 与 Claude Code 的实际客户端衔接 MCP 任务，工具调用由测试脚本与本机模拟模型驱动。
- ⏳ QQ / 微信真实接入端的账号归属和场合传递需要另行验证。详见[接入说明](docs/product/people-and-projects.md)。

## M2：跨平台实时插件与混合认知引擎 🔄
- ✅ AstrBot 私聊插件（预发布）
- ⏳ SillyTavern 实时扩展、角色卡/世界书可视化编排与记忆→世界书自动编译
- 混合认知记忆整理与跨群冲突消解（基于真实多月长对话评测准确率与召回率）
- ✅ Linux x86-64 离线镜像及 Docker Compose 源码部署包（预发布）

## M3：开放生态与 ASP 协议标准化 ⏳
- 标准化 ASP（Anima Soul Protocol）开放协议、第三方应用 SDK 接入、社区灵魂包分发与插件市场
- 移动端轻量观测与跨端同步
