# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [未发布]

### 新增
- 聊天记录导入器 `jiurecall.importers`：ChatGPT 官方导出（conversations.json / zip，沿当前分支、跳过工具与隐藏内容）、SillyTavern `.jsonl`、通用 JSON、纯文本"说话人：内容"；稳定会话键与消息 ID，重复或追加后的文件不产生重复。
- `ImportService`：预览 → 说话人映射（我 / 角色 / 旁白 / 跳过 / 并入上一条）→ 一次导入一个批次；批次撤销。
- REST API（`jiurecall.server`）：角色与人格版本、授权、记忆增删改查与版本、召回测试、上传与导入、会话与原始消息。本机访问保护：Host 校验、拒绝跨站、写请求需 `X-JiuRecall-Client` 头、CSP。
- WebUI（`webui/`，React + Vite）：记忆中心、角色档案（人格编辑、字段锁定、版本回滚、记忆权限）、记忆库（浏览、搜索、添加、编辑、锁定、删除、版本历史、召回测试）、时间线、迁移中心。未实现的模块标为"规划中"。
- `jiurecall serve` 命令与 Windows `start.bat`。
- 迁移 0002：`raw_events.time_estimated / seq`，`sessions.title`。
- 项目正式命名为 **JiuRecall（久忆）**；合并总纲与补充需求为 `docs/product/requirements.md`。
- 记忆核心 `jiurecall.core`：SQLite（WAL、FTS5 trigram）存储与迁移；角色与人格版本（锁定字段、回滚）；命名空间与授权；记忆三轴标签、版本历史、纠正链、软删除；原始事件幂等导入；数据目录单实例锁；访问日志。
- `jiurecall.formats.sillytavern`：角色卡 V1/V2/V3 解析，V2+V3 导出（JSON / PNG 双块），未知字段无损保留；世界书内嵌与独立两种格式的生成与解析。
- `scripts/make_st_demo.py`：生成虚构演示卡与世界书。
- 文档：架构 v0.2、ADR-0007、AstrBot 接入研究、SillyTavern 实机验证记录。

### 修复
- 人格回滚曾把旧版本合并进当前版本而不是替换（测试发现）。
- 同一会话中时间相同的两条相同短消息（如两条"嗯"）曾被内容去重吞掉。
- 中文查询与记忆用词不连续时（"初雪散步" / "初雪那天去散步"）检索不到。
- 升级后浏览器继续使用缓存的旧 WebUI。

## 2026-12-01 研究
- Phase 0 第一轮研究报告、SillyTavern 格式核实、menglimi 生态笔记、MVP 范围、ADR-0001～0006。
