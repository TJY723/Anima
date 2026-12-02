# 更新日志

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)。

## [未发布]

### 新增
- 项目正式命名为 **JiuRecall（久忆）**；合并总纲与补充需求为 `docs/product/requirements.md`。
- 记忆核心 `jiurecall.core`：SQLite（WAL、FTS5 trigram）存储与迁移；角色与人格版本（锁定字段、回滚）；命名空间与授权；记忆三轴标签、版本历史、纠正链、软删除；原始事件幂等导入；数据目录单实例锁；访问日志。
- `jiurecall.formats.sillytavern`：角色卡 V1/V2/V3 解析，V2+V3 导出（JSON / PNG 双块），未知字段无损保留；世界书内嵌与独立两种格式的生成与解析。
- `scripts/make_st_demo.py`：生成虚构演示卡与世界书。
- 文档：架构 v0.2、ADR-0007、AstrBot 接入研究、SillyTavern 实机验证记录。

### 修复
- 人格回滚曾把旧版本合并进当前版本而不是替换（测试发现）。

## 2026-12-01 研究
- Phase 0 第一轮研究报告、SillyTavern 格式核实、menglimi 生态笔记、MVP 范围、ADR-0001～0006。
