# ADR-0007：核心是与运行环境解耦的库，部署形态是宿主

- 状态：提议 · 日期：2026-12-01 · 依据：统一需求 §4、§9；[AstrBot 接入研究](../adapters/astrbot.md)

## 背景
需求要求 Standalone / Embedded(AstrBot) / Server 三种形态共用同一核心，并明确"不要先按独立 Web 服务设计，再把整个项目塞进 AstrBot 插件"。

## 决定
1. `jiurecall.core` 是纯库：一个 `JiuRecall` 实例对象，`JiuRecall.open(data_dir)` / `jr.close()`。核心 API 为**同步且线程安全**，异步宿主用 `asyncio.to_thread` 调用（FastAPI 的同步路由自动进线程池）；不导入 FastAPI/uvicorn/MCP；无模块级可变全局状态；所有后台任务由实例持有并在 close 时取消。
2. `jiurecall.server` 提供 `create_app(jr)`，宿主决定如何运行（独立进程 uvicorn、Docker、AstrBot 进程内后台 server）。
3. `jiurecall.client` 提供 HTTP SDK，实现与 core 服务相同的 Protocol；AstrBot 插件只依赖 Protocol，按配置选择进程内 core 或远端 client。
4. 依赖白名单：core = pydantic、httpx、sqlite3；server = + fastapi、uvicorn、mcp。均已在本机 AstrBot 4.29.4 venv 中存在（核实于 2026-12-01）。版本下限取宽松值（pydantic>=2.5、fastapi>=0.110、httpx>=0.25）。
5. 数据目录进程锁：同一时刻一个数据目录只能被一个实例打开，防止出现两个"权威库"。

## 后果
- 嵌入模式不需要 pip 安装任何新包，降低破坏用户 AstrBot 环境的风险。
- 存储层使用同步 sqlite3 + `asyncio.to_thread`，单写连接加锁；不依赖 aiosqlite。
- 需要一组"宿主无关"测试：同一测试集分别对进程内 core 与经 HTTP 的 client 运行。
