# 架构决策记录（ADR）

每个重大决策一份文件：背景 → 选项 → 决定 → 后果。状态：`提议` / `已接受` / `已取代`。
只有开发者确认后才改为"已接受"。

| 编号 | 标题 | 状态 |
|---|---|---|
| [0001](ADR-0001-sqlite-source-of-truth.md) | SQLite 为真源，开放档案格式保证可迁移 | 提议 |
| [0002](ADR-0002-tech-stack.md) | Python 后端 + React WebUI，桌面外壳延后 | 已接受（向量检索方案待实测） |
| [0003](ADR-0003-own-core-pluggable-engines.md) | 自研轻量核心，外部引擎可插拔 | 提议 |
| [0004](ADR-0004-license.md) | 开源许可证 | 已接受（Apache-2.0） |
| [0005](ADR-0005-three-axis-memory-status.md) | 记忆三轴标签（领域 / 认知 / 时态） | 提议 |
| [0006](ADR-0006-astrbot-integration.md) | AstrBot 三层接入策略 | 提议 |
| [0007](ADR-0007-core-as-library.md) | 核心是与运行环境解耦的库，部署形态是宿主 | 提议 |
