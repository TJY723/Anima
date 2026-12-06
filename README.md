<div align="center">

# JiuRecall · 久忆

**Different models, same memories.**
AI 可以更换，记忆不该重来。

</div>

JiuRecall 是一个属于你自己的 AI 记忆与知识中心。你的角色、人格、共同经历和资料只保存一份——在你的电脑或你自己的服务器上——AstrBot、SillyTavern（酒馆）、编程 Agent 以及以后的新工具，都在你授权的范围内读写同一份记忆。

> 一个核心，多种部署，无数入口。

## 现在能用什么（如实）

**开发早期，还没有可以给普通用户使用的版本。**

| 能力 | 状态 |
|---|---|
| 记忆核心：多角色、公用/专属/自我空间、授权、三轴事实状态、版本与纠正、去重导入、单实例锁 | ✅ 已实现，有自动化测试（`tests/`） |
| SillyTavern 角色卡读写（V1/V2/V3，JSON/PNG）与世界书（内嵌 / 独立文件） | ✅ 已实现，**已在真实 SillyTavern 1.19.0 中导入并验证触发** |
| 聊天记录导入：ChatGPT 导出（json / zip）、SillyTavern `.jsonl`、通用 JSON、纯文本；说话人映射、重复导入不重复、整批撤销 | ✅ 已实现；**ST 聊天文件已用真实 ST 1.19.0 生成的文件验证**；ChatGPT 只用样例结构测试 |
| 本机 WebUI（中枢、星图、记忆、角色、时间线、导入、召回测试；浅色 / 深色；手机可用）+ REST API；Windows `start.bat` | ✅ 已实现并在浏览器中实际操作验证（[记录](docs/development/verification/2026-12-03-webui-observatory.md)） |
| 自动提取、做梦、知识库、语义检索、记忆淡化、读取记录查看、回收站恢复、角色卡导入、模型配置、备份恢复、记忆 → 世界书编译 | ⏳ 未实现。WebUI 不放这些功能的按钮；提取、做梦、知识库、备份在“工具”菜单中列为未完成并写明原因，语义检索、读取记录、回收站在相关页面注明还没有 |
| MCP、AstrBot 插件、远程访问 / Docker | ⏳ 未实现 |

路线见 [ROADMAP.md](ROADMAP.md)。

## 它最终要做什么

- **统一数据源**：原始对话、长期记忆、角色人格、知识库、权限只有一个权威实例，平台适配器不另存一份。
- **三种部署**：独立运行（Windows 一键启动 + 浏览器 WebUI）、AstrBot 插件（内嵌或连接已有实例）、服务器 / NAS（Docker）。
- **多角色与隔离**：每个角色有带版本的人格和专属记忆；公用记忆需要授权；角色之间默认互不可见。
- **分得清真假**：现实 / 角色设定 / 虚构世界、你说过的 / AI 猜的、计划 / 已完成。
- **会自己整理的记忆**：后台"做梦"总结、提取、合并、淡化——每次修改都能查看和撤销。
- **统一知识库**：一次上传，所有授权的角色和应用都能检索。
- **酒馆迁移**：一键导出角色卡与世界书，个人迁移 / 公开分享两种模式。

## 启动（Windows）

双击 `start.bat`。第一次会构建 WebUI（需要 [Node.js](https://nodejs.org/)），然后在浏览器打开 `http://127.0.0.1:8730/`。
数据默认保存在 `%LOCALAPPDATA%\JiuRecall`，可用 `start.bat --data-dir <目录>` 指定。服务只接受本机访问。

## 开发

```bash
uv sync --extra server
uv run pytest
uv run jiurecall serve --data-dir ./data      # 只启动服务（API + 已构建的 WebUI）
cd webui && npm install && npm run dev        # WebUI 开发模式（http://localhost:5173，代理 /api）
uv run python scripts/make_st_demo.py out/   # 生成演示角色卡与世界书（虚构数据）
```

需要 Python ≥ 3.11 与 [uv](https://docs.astral.sh/uv/)；WebUI 需要 Node.js ≥ 20。核心只依赖 `pydantic` 与 `httpx`（见 [ADR-0007](docs/decisions/ADR-0007-core-as-library.md)）。

第三方组件与参考来源见 [NOTICE.md](NOTICE.md)。

## 文档

[统一需求](docs/product/requirements.md) · [架构](docs/architecture/overview.md) · [决策记录](docs/decisions/README.md) · [研究报告](docs/research/2026-12-01-phase0-research-report.md) · [文档索引](docs/README.md)

## 许可证

尚未确定，见 [ADR-0004](docs/decisions/ADR-0004-license.md)。
