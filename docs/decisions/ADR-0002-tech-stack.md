# ADR-0002：Python 后端 + Web 前端，桌面外壳延后

- 状态：已接受（2026-12-01，开发者在补充需求 §12 中给出相同候选栈）；向量检索方案待实测

## 背景
优先级：本地运行效率、安装简单、Windows、可迁移、低维护、易扩展、可换模型。AstrBot 生态为 Python；主要记忆/LLM 库以 Python 为主；开发机已有 Python 3.13、uv、Node 24、Rust 工具链、Ollama。

## 选项
| | 后端 | 优点 | 缺点 |
|---|---|---|---|
| A | Python (FastAPI) | 与 AstrBot、EverOS、mem0 同语言；AI 生态最全；开发快 | 打包成安装包较繁琐 |
| B | TypeScript (Node) | 前后端同语言；LongMemory 可直接复用 | AstrBot 适配器仍需 Python；AI 库较少 |
| C | Rust (Tauri 全栈) | 体积小、性能好 | 开发速度慢，贡献者门槛高 |

## 决定
后端选 A：Python ≥3.11（AstrBot 当前为 3.13）、FastAPI、SQLite(FTS5)、sqlite-vec（向量，备选 LanceDB）、`uv` 管理依赖。
前端：React + TypeScript + Vite，构建后由后端静态托管；Phase 1 通过浏览器访问 127.0.0.1。
桌面外壳：Phase 4 再在 Tauri（Python sidecar）与 PyInstaller + 系统托盘之间选择，届时以实测安装包体积和启动时间决定。

## 后果
- 前端需要 Node 构建链，但运行时用户不需要 Node（发布已构建产物）。
- 不引入微服务；单进程 + 后台线程/任务。
