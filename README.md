<div align="center">

<img src="webui/public/anima.svg" width="68" alt="">

# Anima

**容器会换，灵魂不散。**

在自己的电脑上保存记忆，让不同的 AI 在你允许的范围内接着聊。

<a href="https://github.com/TJY723/Anima/releases/latest/download/Anima-Setup-x64.exe"><img src="docs/design/download-windows.svg" width="300" alt="下载 Anima 安装包 · Windows x64"></a>

[所有版本和校验文件](https://github.com/TJY723/Anima/releases/latest) · [首次使用指南](docs/product/quick-start.md) · [macOS / Linux 与源码运行](#from-source)

Windows 10 / 11 x64 · 无需管理员权限 · 已内置运行环境 · 手动记忆不需要 API 密钥

</div>

## 用一条偏好试试

1. **安装并打开**　运行 [Anima-Setup-x64.exe](https://github.com/TJY723/Anima/releases/latest/download/Anima-Setup-x64.exe)。浏览器会自动打开本机页面。安装包尚未签名，下载前请核对发布来源和 [SHA-256](https://github.com/TJY723/Anima/releases/latest/download/Anima-Setup-x64.exe.sha256)。
2. **给灵魂命名**　保留默认名字也可以。选「喜欢举例」或写一句自己的偏好，点「存入『关于我』并继续」。
3. **选一个应用**　打开过 Codex 或 Claude Code 的电脑可直接检测配置。点「连接并共享」，重新打开应用。如果用的是网页聊天，点「在 ChatGPT 等网页使用」预览后手动粘贴。
4. **确认读到了什么**　在新会话里发送最后一页的验证问题。页面会分别显示配置、连通和读到记忆的状态。暂时只在本机使用也可以。

<div align="center">
<img src="docs/design/first-run.png" width="880" alt="Anima 新手引导，依次唤醒灵魂、带入记忆、连接应用和确认结果">
</div>

### 已经有聊天记录？

在「带入记忆」拖入 ChatGPT 导出包、酒馆 JSONL、JSON 或 TXT，核对谁是你，再确认导入。原文先保存在本机。没配模型时，可以从近期导入的本人原话中挑一句偏好，也可以直接填写。

批量提取需要在「更多 → 模型与备份设置」选择整理模型。「自动整理」会显示已读消息、长期记忆、偏好和待确认项。使用云端模型会将整理内容发给相应服务商，可能产生费用。详见[导入、权限和排错](docs/product/quick-start.md)。

### 记忆由谁读取？

| 保存位置 | 用途 |
| --- | --- |
| 关于我 | 只给已获授权的角色和应用读取，例如沟通偏好和学习方式 |
| 当前灵魂的专属空间 | 保留和这个角色的共同经历、关系与约定 |
| 项目 | 任务、阶段和下一步交接。外部应用仍需要项目授权和专属令牌 |

## 个人首页

打开 Anima，在左上角创建或切换灵魂。首页、共同记忆和我的项目共用同一套本地服务。新库从空白开始，默认没有角色形象、个人档案样本或示例对话。

- **灵魂**展示当前伙伴对本人的印象、私聊依据和回应倾向。可以忽略单条依据、修正某个字段或恢复自动观察。
- **共同记忆**按当前灵魂筛选，点「记一件事」默认保存到对应空间。按 Ctrl / Cmd + K 查找记忆、项目和工具。
- **我的项目**区分项目阶段、任务进度和日历时间。火焰标明当前阶段，点其他节点可查看日期。支持归档、重开、交接预览和授权 MCP 协作。
- **更多**保留灵魂工作台、人物与友人档案、全部记忆管理、角色档案、资料库、连接应用、自动整理、导入、对话时间线、召回对比、模型和备份。

详见[人物、记忆与项目说明](docs/product/people-and-projects.md)。

## 现在能用什么（如实）

**活跃开发阶段。** Windows 安装和接入测试见[首次使用验证记录](docs/development/verification/2026-12-15-first-run.md)。参阅[个人首页验证记录](docs/development/verification/2026-12-15-personal-ui.md)。详见[人物与项目验证记录](docs/development/verification/2026-12-14-people-and-projects.md)及尚待验证的客户端范围。

| 能力 | 状态 |
|---|---|
| 人物与关系 | 确认 QQ、微信账号归属，按角色与场合设置称呼。从保存的私聊逐步归纳沟通习惯和相处方式，可追溯、纠正、暂停和恢复 |
| 项目与任务 | 自定义带日期的线性阶段计划，标出当前与下一站，支持版本恢复。按授权交接任务内容和进度，独立展示实际完成度与日历倒计时 |
| 不可关闭的安全与主权底座（审计 · 隐私隔离 · 数据主权） | ✅ 权限边界、`audience × visibility` 场景隔离门（Audience Gate）、`egress_log`/`access_log` 审计与全量备份恢复属于核心基础设施，不依赖任何可选人格模块 |
| 模块化灵魂预设与独立**意志（Will）**引擎（迁移 0007 + `core/modules.py`） | ✅ 5 套开箱预设（`memory_only` / `pro_assistant` / `creative_lore` / `full_soul` / `app_backend`）+ 8 个可独立启停的依赖闭环模块（记忆/遗忘/知识库/人格侧面/情感/价值自叙事/意志/模式切换），支持长期目标、主动意图与 3 档自主度（`passive` / `suggest` / `proactive`） |
| 记忆作用域与场合 | 群聊只召回可分享和公开的记忆，公开场合只召回公开记忆。这两类场合均跳过混合摘要、未分场合的印象、目标和对话原文。接入端须如实传递受众，知识库另按集合授权 |
| 内置轻量灵魂交互体验台与决策透视台（`POST /api/souls/{sid}/simulate`） | ✅ 无需外部宿主即可在 Anima 内模拟「私聊 DM / 群聊 Group / 公开」与「自动 / 节能 / 深度」对话，实时透视编译上下文与 `blocked_private_count` / 自动升级 / 唤醒 / 活跃意志决策 |
| 全量灾难恢复与 `.anima` 开放灵魂归档（`anima.core.services.archive`） | ✅ SQLite 在线一致性热备份（`anima backup` / `anima restore`，SHA-256 校验 + 完整性检查），以及单灵魂 `.anima` 归档导入导出（完整私密备份 `private_full` 与脱敏分享包 `share_sanitized`，内置可读 `readable/SOUL.md`） |
| 国内模型生态接入与成本守卫（`anima.core.services.gateway`） | ✅ 内置 DeepSeek / 阿里云百炼 / SiliconFlow / 智谱 BigModel / 火山方舟 / Moonshot Kimi / MiniMax / OpenAI / OpenRouter / Ollama / LM Studio 预设、30 天 RMB 费用估算看板、夜间错峰开关与超预算自动降级节能模式（Eco） |
| 独立多灵魂工作台（渐进披露 UI，无装饰星图） | ✅ `memory_only` 助手呈现极简干净的记忆界面；`full_soul` / `pro_assistant` 灵魂工作台分为「记忆与状态 / 交互体验台 / 模块与迁移」三页签，集成跨群渠道、情感演化、意志目标、Ebbinghaus 遗忘唤醒、4 层作用域徽标与 `.anima` 导入导出 |
| 容器感应、一键安全注入与灵魂胶囊（`anima.core.services.vessels`） | ✅ 自动探测本机 Codex / Claude Code / Antigravity / Cursor / AstrBot / SillyTavern / Cherry Studio；注入前自动备份 `.anima.bak`；为网页端 AI 一键生成可粘贴「灵魂胶囊」 |
| 记忆核心、知识库、向量重排与跨平台导入 | ✅ 统一知识库（SHA-256 去重 + 分块 + Embedding + `/rerank`）、Streamable HTTP `/mcp` + `anima mcp` Stdio 桥接、`--allow-remote` 远程服务、SillyTavern V1/V2/V3 角色卡与世界书、ChatGPT/ST/TXT/JSON 聊天导入 |
| 待推进阶段（M2～M3） | ⏳ AstrBot / SillyTavern 原生实时插件包、混合认知规则+语义提取深度评测、WebUI 角色卡/世界书可视化编排、Docker 镜像 |

### 实测性能基线（`benchmarks/bench_core.py`，单机本地实测）

可通过 `uv run python benchmarks/bench_core.py --json` 随时复现：

| 评测项 | 实测结果 | 说明 |
|---|---|---|
| 写入 1,000 条记忆（含 FTS5 trigram 索引） | **615.6 ms**（库体积 2132 KB / ~2.1 MB） | 纯本地 SQLite WAL |
| 1,000 条规模 · 节能模式（Eco）检索与上下文编译 | **5.06 ms**（输出 159 tokens） | O(1) 摘要缓存 + FTS5 命中快路径 |
| 5,000 条规模 · 节能模式（Eco）检索与上下文编译 | **13.06 ms**（库体积 8.52 MB） | 纯本地毫秒级响应 |
| 1024 维 `float32` 内存向量余弦扫描（2,000 / 10,000 向量） | **41.95 ms** / **281.38 ms** | 零外部向量库依赖（标准库 `array` + `math.sumprod`） |
| 5,000 条库全量在线备份 / SHA-256 校验恢复 | **188.1 ms** / **115.3 ms** | SQLite 在线 `backup()` API + 完整性检查 |

路线见 [ROADMAP.md](ROADMAP.md)。

## 核心理念

- **一个灵魂，任意容器**：所有对话、长期记忆、角色设定与知识文档只有一个权威实例，换工具、换模型、换平台都不必从零开始自我介绍。
- **克制、静谧的灵魂交互**：默认开启免打扰自动整理与全局灵息摘要，减少人工逐条审批；只在真正出现记忆冲突时才轻声询问你。
- **边界清晰的隔离与主权**：角色与容器默认各自独立，只有你授权的容器才可感知「关于我」或对应知识文集；每次自动改动均可查看明细并整批退回。
- **双模召回，兼顾速度与深度**：快速模式纯本地毫秒级检索且零外发；深度模式叠加 Embedding 语义向量与 `/rerank` 重排序，串联摘要、记忆、知识库与跨对话历史原文。

<a id="from-source"></a>

## 从源码运行（Windows / macOS / Linux）

先准备 [uv](https://docs.astral.sh/uv/)、Python 3.11 或以上和 [Node.js](https://nodejs.org/) 24。Windows 用户可以直接使用顶部的安装包。

已有数据请先备份。仅供试用的 `start-preview.bat` 使用独立数据库和端口 18731，与正式数据分开。

双击 `start.bat`。第一次会自动构建 WebUI（需要 [Node.js](https://nodejs.org/)），并在浏览器打开 `http://127.0.0.1:8730/`。
数据默认保存在 `%LOCALAPPDATA%\Anima`，可用 `start.bat --data-dir <目录>` 指定。
macOS / Linux 运行 `./start.sh`（行为与参数同 `start.bat`）。

### 服务器部署（HTTPS + 令牌鉴权）

```bash
anima serve --host 0.0.0.0 --port 8730 --allow-remote --owner-token "<你的主人令牌>"
```

置于 Caddy / Nginx / Cloudflare Tunnel 的 HTTPS 反代后，在 WebUI「容器」页为每个远程工具签发独立的 `anm_...` 令牌即可跨设备安全同步。

## 开发

```bash
uv sync --extra server
uv run pytest
node --test webui/tests/personal.test.mjs   # 界面逻辑测试使用 Node.js 24
uv run anima serve --data-dir ./data          # 启动服务（API + MCP + WebUI）
uv run anima mcp --url http://127.0.0.1:8730  # Stdio MCP 桥接
cd webui && npm install && npm run dev        # WebUI 开发模式（http://localhost:5173）
uv run python scripts/make_st_demo.py out/    # 生成虚构演示角色卡与世界书
```

需要 Python ≥ 3.11 与 [uv](https://docs.astral.sh/uv/)；WebUI 推荐 Node.js 24。核心库 `anima.core` 仅依赖 `pydantic` 与 `httpx`（见 [ADR-0007](docs/decisions/ADR-0007-core-as-library.md)）。

第三方组件与参考来源见 [NOTICE.md](NOTICE.md)。

[Windows 安装包构建与验证](scripts/windows/README.md)

## 文档

[灵魂视觉语言](docs/design/soul-visual-language.md) · [统一需求](docs/product/requirements.md) · [架构](docs/architecture/overview.md) · [决策记录](docs/decisions/README.md) · [开发日志](docs/development/progress-log.md)

## 许可证

Anima 的原创代码、文档和图标采用 [Apache License 2.0](LICENSE)。允许商用、修改和再分发。分发时请附上许可证，保留适用的声明，并在改动过的文件中标明修改。第三方组件和字体沿用各自的许可，详见 [NOTICE.md](NOTICE.md)。

该许可不授予对用户私有记忆、聊天记录、角色档案或导入资料的使用权。
