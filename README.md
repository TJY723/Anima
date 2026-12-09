<div align="center">

# Anima

**Different vessels, one soul.**
容器会换，灵魂不散。

</div>

Anima 是一个属于你自己的跨容器 AI 记忆与灵魂载体。你的长期背景、偏好、共同经历、角色人格与知识库只保存一份——在你的电脑或你自己的服务器上——Claude Code、Antigravity、Cursor、AstrBot、SillyTavern（酒馆）乃至网页端 AI，都在你授权的边界内共享同一份静谧、可逆、随时可带走的记忆。

> 一个灵魂核心，无数 AI 容器，数据永远属于你。

## 现在能用什么（如实）

**活跃开发阶段（v0.x），核心、灵魂风格 WebUI、容器注入与 42 项自动化测试均已跑通。**

| 能力 | 状态 |
|---|---|
| 独立多灵魂工作台（无装饰星图，图标与功能 1:1 映射）：左侧物理隔离呈现「角色灵魂」与「助手灵魂」及独立「我的基础名片（仅按需递交）」；单灵魂工作台集成身份与运行模式开关、跨群/跨平台记忆通道、可追溯情感与「TA 眼中的你」卡、四档遗忘清晰度列表、节能/深度双模上下文透视台 | ✅ 已实现并通过 45 项测试与浏览器实测（[设计原则](docs/design/soul-visual-language.md)） |
| 跨群 / 跨平台连续记忆、真实遗忘唤醒与情感演化（`anima.core.services.souls`，迁移 0006）：同一灵魂绑定多个 QQ 群 / SillyTavern / MCP 渠道自动汇入不失忆，不同灵魂彻底隔离；Ebbinghaus 衰减曲线（铭刻 / 鲜活 / 淡化中 / 已沉睡）与唤醒强化；独立情感温度/信任度与「TA 眼中的你」静默演化、锁定与一键回退 | ✅ 已实现，有完整单元测试覆盖（`tests/test_souls_affect_decay_and_modes.py`） |
| 节能模式（Eco · 快速回答）vs 深度思考模式（Deep · 精准回答）上下文编译：节能模式 ≤750 tokens 短上下文、纯本地毫秒检索、跳过沉睡记忆；深度思考模式 ≤3200 tokens 长上下文、Embedding 语义向量 + `/rerank` 重排 + 沉睡记忆唤醒 + 授权知识库 + 跨群历史原文回溯，直接输出可注入的 `compiled_context` | ✅ 已实现，贯通 WebUI 透视台、REST `/api/recall` 与 MCP `recall_memory` |
| 容器感应、一键安全注入与灵魂胶囊：自动探测本机 Claude Code / Antigravity / Cursor / AstrBot / SillyTavern；写入 `mcpServers.anima` 前自动备份 `.anima.bak` 且不改动其他条目；为 ChatGPT / Claude / Gemini 网页端一键凝练可粘贴的「灵魂胶囊」 | ✅ 已实现，有单元测试与隔离沙盒实测（`tests/test_vessels.py`） |
| 记忆核心与四层归属：区分「关于我（公用）」「角色对我的记忆」「角色设定」「容器/插件对我的记忆」、来源平台溯源、三轴事实状态、版本/纠正/锁定、单实例锁 | ✅ 已实现，有自动化测试（`tests/`） |
| 模型网关与免打扰梦境整理：OpenAI 兼容（DeepSeek / SiliconFlow / OpenRouter / LM Studio）与 Ollama 原生接口、Windows 凭据管理器加密存 Key、每日 Token 预算、出站审计 `egress_log`、静默自动提取与全局/主体滚动摘要、可退回变更集 | ✅ 已实现，有自动化测试与模拟网关实测（待在真实多月长对话上评测提取质量） |
| 统一知识库 + 向量嵌入与重排序 + 快/深双模检索：SHA-256 文件去重仓、Markdown 分块、文集授权、OpenAI/Ollama Embedding API、标准 `/rerank` 重排序 API、快速（纯本地 FTS5）与深度（向量 + Rerank）联合检索（含权限隔离的跨对话历史原文片段） | ✅ 已实现，有自动化测试覆盖 |
| 实时接入与远程服务器模式：零依赖版本冲突的 JSON-RPC 2.0 Streamable HTTP MCP (`/mcp`)、Stdio 桥接 (`anima mcp`)、`/api/v1/*` 实时读写接口、`--allow-remote --owner-token` + 可吊销作用域令牌（`Bearer anm_...`） | ✅ 已实现，有自动化测试覆盖 |
| SillyTavern 角色卡（V1/V2/V3 JSON/PNG）与世界书、多平台聊天记录导入（ChatGPT json/zip、ST `.jsonl`、通用 JSON、纯文本、批次撤销） | ✅ 已实现；ST 卡与聊天已在真实 SillyTavern 1.19.0 验证 |
| 完整档案备份与恢复（`.anima` 打包）、记忆淡化、回收站恢复、角色卡导入 UI、记忆 → 世界书自动编译、AstrBot 原生插件、Docker 镜像 | ⏳ 未实现。WebUI 不放假按钮；备份在“工具”菜单中明确标为未完成 |

路线见 [ROADMAP.md](ROADMAP.md)。

## 核心理念

- **一个灵魂，任意容器**：所有对话、长期记忆、角色设定与知识文档只有一个权威实例，换工具、换模型、换平台都不必从零开始自我介绍。
- **克制、静谧的灵魂交互**：默认开启免打扰自动整理与全局灵息摘要，减少人工逐条审批；只在真正出现记忆冲突时才轻声询问你。
- **边界清晰的隔离与主权**：角色与容器默认各自独立，只有你授权的容器才可感知「关于我」或对应知识文集；每次自动改动均可查看明细并整批退回。
- **双模召回，兼顾速度与深度**：快速模式纯本地毫秒级检索且零外发；深度模式叠加 Embedding 语义向量与 `/rerank` 重排序，串联摘要、记忆、知识库与跨对话历史原文。

## 启动（Windows）

双击 `start.bat`。第一次会自动构建 WebUI（需要 [Node.js](https://nodejs.org/)），并在浏览器打开 `http://127.0.0.1:8730/`。
数据默认保存在 `%LOCALAPPDATA%\Anima`，可用 `start.bat --data-dir <目录>` 指定。

### 服务器部署（HTTPS + 令牌鉴权）

```bash
anima serve --host 0.0.0.0 --port 8730 --allow-remote --owner-token "<你的主人令牌>"
```

置于 Caddy / Nginx / Cloudflare Tunnel 的 HTTPS 反代后，在 WebUI「容器」页为每个远程工具签发独立的 `anm_...` 令牌即可跨设备安全同步。

## 开发

```bash
uv sync --extra server
uv run pytest
uv run anima serve --data-dir ./data          # 启动服务（API + MCP + WebUI）
uv run anima mcp --url http://127.0.0.1:8730  # Stdio MCP 桥接
cd webui && npm install && npm run dev        # WebUI 开发模式（http://localhost:5173）
uv run python scripts/make_st_demo.py out/    # 生成虚构演示角色卡与世界书
```

需要 Python ≥ 3.11 与 [uv](https://docs.astral.sh/uv/)；WebUI 需要 Node.js ≥ 20。核心库 `anima.core` 仅依赖 `pydantic` 与 `httpx`（见 [ADR-0007](docs/decisions/ADR-0007-core-as-library.md)）。

第三方组件与参考来源见 [NOTICE.md](NOTICE.md)。

## 文档

[灵魂视觉语言](docs/design/soul-visual-language.md) · [统一需求](docs/product/requirements.md) · [架构](docs/architecture/overview.md) · [决策记录](docs/decisions/README.md) · [开发日志](docs/development/progress-log.md)

## 许可证

尚未确定，见 [ADR-0004](docs/decisions/ADR-0004-license.md)。
