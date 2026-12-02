# AstrBot 接入研究

> 2026-12-01 · 依据：本机 `D:\AstrBotLauncher-0.1.5.6\AstrBot`，AstrBot **4.29.4**（AGPL-3.0），dashboard 运行于 127.0.0.1:6185。
> 证据等级：[源码] 已读；**[未运行]** 尚未在 AstrBot 中加载 JiuRecall 插件。

## 1. 宿主环境事实 [源码]

| 项 | 值 | 对 JiuRecall 的意义 |
|---|---|---|
| Python | 3.13.7（venv） | 核心最低版本定为 3.11，保证兼容 |
| SQLite | 3.50.4，FTS5 + trigram 分词可用 | 中文全文检索不需要额外分词库 |
| 已有包 | fastapi 0.141、uvicorn 0.35、pydantic 2.12、httpx 0.28、mcp 1.12、numpy 2.2、aiosqlite 0.21、starlette 0.47 | **核心与服务层只依赖这些包 → 嵌入模式零新增依赖** |
| 插件依赖安装 | `star_manager.py` 读取插件 `requirements.txt`，计算缺失项后 pip 安装到宿主环境 | 依赖冲突会影响整个 AstrBot；我们的插件 requirements 应为空或只有宽松下限 |
| 插件页面 | `metadata.yaml` 的 `views`（旧名 `pages`），静态 HTML 在 iframe 中运行，通过 `plugin_page_bridge.js` 与宿主通信 | 嵌入模式可以在 AstrBot 后台里放一个 JiuRecall 入口页 |
| 插件 Web API | `context.register_web_api(route, handler, methods, desc)`，挂在 `/api/plugins/extensions/<path>`（旧 `/api/plug/`），受 dashboard 鉴权 | 可以用来做嵌入页面的后端；但我们自己的 REST 服务路径更通用 |
| 事件钩子 | `on_llm_request`、`on_llm_response`、`on_waiting_llm_request`、`on_decorating_result`、`after_message_sent`、`on_astrbot_loaded`、`on_plugin_loaded/unloaded`、`on_agent_begin/done`、`on_using_llm_tool`、`llm_tool` | 捕获（消息/回复）+ 注入（on_llm_request）+ 工具（llm_tool）都有入口 |
| 模型 | `context.get_using_provider(umo)`、`context.llm_generate(...)` | 嵌入模式可复用 AstrBot 已配置的模型 |
| MCP | `data/mcp_server.json` 原生管理 MCP 服务器 | 第 1 层接入零代码 |

## 2. 本机现状

本机 AstrBot 同时安装了 `astrbot_plugin_memory_companion`、`astrbot_plugin_livingmemory`、`astrbot_plugin_mnemosyne`、`astrbot_plugin_private_companion`，并已配置一个 MCP 服务器。**多个记忆插件同时注入**是现实问题，不是假设。

## 3. 嵌入模式可行性判断

| 问题 | 结论 |
|---|---|
| 核心能否在 AstrBot 进程内运行？ | 可以：插件在宿主 asyncio 循环中运行，核心是纯 Python + sqlite3 + pydantic/httpx |
| 后台做梦任务？ | 可以作为 asyncio 任务运行；必须在 `terminate()` 中可取消，并能承受**插件热重载**（模块重新导入）——核心不得使用模块级单例 |
| WebUI？ | 两种方案：① 插件在进程内启动 JiuRecall HTTP 服务（独立端口），AstrBot 页面放入口链接/iframe；② 通过 bridge 调用 `register_web_api`。**选 ①**：同一套 WebUI 与 API，无需为 AstrBot 单独适配前端 |
| 同一数据库被两个实例同时打开？ | 必须禁止：数据目录加**实例锁**；嵌入实例与独立实例不能同时以写模式打开同一数据目录。迁移通过档案导出/导入完成 |
| 依赖冲突？ | 嵌入模式不 pip 安装任何新包；向量检索的可选依赖（sqlite-vec 等）仅在独立/服务器模式启用，嵌入模式缺失时降级为 FTS |

结论：**嵌入模式技术上可行**，但热重载、端口、锁等边界需要实测。按总纲要求，**先交付外部连接模式（客户端）**，嵌入模式在 P2 实现；两种模式共享同一插件代码，只是 `MemoryClient` 的实现不同（进程内核心 / HTTP SDK）。

## 4. 待实测（加载真实插件后补充证据）

- [ ] 外部连接模式：`on_llm_request` 注入 + 消息捕获 + 身份映射。
- [ ] 与 memory_companion / LivingMemory 共存时的注入去重。
- [ ] 热重载 10 次后无残留任务、无文件锁泄漏。
- [ ] MCP 第 1 层：在 `mcp_server.json` 添加 JiuRecall MCP Server 后模型可调用。
- [ ] 注册 `companion.external-memory.v1` provider。
