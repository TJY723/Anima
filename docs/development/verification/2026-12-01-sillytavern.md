# 实机验证：SillyTavern 角色卡与世界书导入（2026-12-01）

- 对象：本机 `D:\SillyTavern-release`，SillyTavern **1.19.0**
- 隔离：用 `--dataRoot <临时目录> --port 8765 --listen false` 单独启动一个实例，**没有动用户自己的 ST 数据**；验证后已关闭
- 生成：`uv run python scripts/make_st_demo.py <out>`（虚构演示数据；世界书关键词是**手写**的，记忆→世界书自动编译尚未实现）
- 导入方式：ST 自身 HTTP 接口 `/api/characters/import`、`/api/worldinfo/import`（与 UI 导入按钮相同的后端路由）

## 结果

| 项目 | 结果 |
|---|---|
| PNG 卡（chara + ccv3 双块） | ✅ 导入成功，名称/开场白/标签/人格/内嵌世界书 3 条/`extensions.jiurecall.character_id` 全部保留 |
| V2 JSON 卡 | ✅ 导入成功（同名时 ST 自动加后缀"1"） |
| V3 JSON 卡 | ✅ 导入成功 |
| ST 落盘格式 | ✅ ST 重新写出的 PNG 同样含 `chara` + `ccv3` 两块（与源码阅读结论一致） |
| 独立世界书 | ✅ 导入成功；3 条条目的 key / keysecondary / constant / position / depth / selectiveLogic / `extensions.jiurecall.memory_ids` 全部保留 |
| 触发机制 | ✅ 见下表（在 ST 前端调用 `SillyTavern.getContext().getWorldInfoPrompt(chat, 8000, isDryRun=true)`，已用 `/world` 启用该世界书） |

| 输入消息 | 角色定义前（before） | 角色定义后（after） | @深度 |
|---|---|---|---|
| 今年的初雪我们还去散步吗？ | 用户画像（常驻） | — | depth 2：初雪约定 |
| 你还留着我送的那条围巾吗？ | 用户画像（常驻） | 灰蓝围巾 | — |
| 今天的作业好难。 | 用户画像（常驻） | — | — |

`{{user}}` / `{{char}}` 宏被 ST 正常替换（测试时未选中角色，所以 `{{char}}` 显示为 ST 默认名）。

## 未覆盖

- 未通过 UI 点击"导入内嵌世界书"流程验证内嵌 character_book 的触发（独立世界书已验证触发；内嵌书的条目已确认被 ST 正确解析）。
- 未接入真实模型做一次完整对话生成（触发检查用的是 ST 自己的 dry-run 扫描函数）。
- 记忆 → 世界书的**自动**关键词生成、token 预算控制、去重：尚未实现。
