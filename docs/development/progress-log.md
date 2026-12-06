# 开发日志

## 2026-12-01 · Phase 0 第一轮

做了什么：
- 浅克隆并阅读 menglimi 六个仓库（memory_companion、private_companion、remember_you、content/together companion、lite），确认许可证与演进关系；发现 `companion.external-memory.v1` 可作为 AstrBot 陪伴生态兼容层。
- 阅读 SillyTavern 1.19.1 源码中角色卡 PNG 读写、JSON 导入、世界书字段定义与 character_book 转换，整理为格式笔记。
- 通过 GitHub API 与 README 调研 EverOS、LongMemory、MemOS、mem0、supermemory、LivingMemory 等；B 站搜索三组关键词。
- 编写研究报告、MVP 范围、架构草案、6 份 ADR、README/ROADMAP/CHANGELOG/.gitignore。

没做（如实记录）：
- 没有实际运行任何竞品、SillyTavern 或 AstrBot。
- 没有写任何功能代码。

下一步：等待开发者确认项目名、许可证、技术栈与冷依依资料格式；随后做实机验证与 Phase 1 骨架。

## 2026-12-01 · 第二轮：补充需求、架构 v0.2、第一批代码

做了什么：
- 合并两份需求文档为 `docs/product/requirements.md`（唯一权威稿），统一名称 JiuRecall。
- 读本机 AstrBot 4.29.4 源码：插件钩子、`register_web_api`、插件页面 views、依赖安装方式；核对其 venv 已有 fastapi/uvicorn/pydantic/httpx/mcp，SQLite 3.50.4 支持 FTS5 trigram。→ 架构 v0.2：核心是与宿主解耦的库（ADR-0007）。
- 实现核心存储与服务、SillyTavern 格式层；14 个测试通过。
- 在隔离的 SillyTavern 1.19.0 实例中实测导入 PNG/V2/V3 卡与独立世界书，并验证关键词触发（见 verification/2026-12-01-sillytavern.md）。

发现的问题：
- 人格回滚是"合并"而不是"替换"——已修复并有测试。
- Windows 下 curl 上传中文文件名会乱码（ST 侧文件名，与我们格式无关）；适配器上传时文件名应使用 ASCII 或由 ST 侧命名。
- 本机 AstrBot 同时启用了 4 个记忆/陪伴插件，注入冲突是真实问题。

没做（如实记录）：
- AstrBot 尚未加载任何 JiuRecall 插件；没有 WebUI、REST、MCP。
- 记忆→世界书的关键词是手写的，自动编译未实现。
- 检索仍是词法基线，没有向量与评测数据。

## 2026-12-02 · P0 第一段：导入器、REST API、WebUI

做了什么：
- 四种聊天导入格式 + 说话人映射 + 批次撤销；REST API；React WebUI 五个页面；`jiurecall serve` 与 `start.bat`。
- 用隔离的 SillyTavern 1.19.0 通过它自己的命令生成真实聊天文件，经 WebUI 导入；在浏览器中走完创建角色 → 改人格 → 回滚 → 添加记忆 → 召回隔离 → 撤权 → 导入 → 时间线 → 撤销 → 重启的流程（见 verification/2026-12-02-p0-import-api-webui.md）。
- 测试 14 → 30 项。

发现的问题（均已修复并有测试）：相同短消息被内容去重吞掉；中文不连续用词检索不到；ST 新版聊天头部写 "unused"；升级后浏览器加载旧 WebUI；记忆详情显示空间 ID。

没做（如实记录）：
- ChatGPT 导出只用样例结构测试；没有真实导出文件。
- 自动提取 / 做梦 / 模型网关 / 知识库 / 备份恢复仍未实现；召回仍是词法基线。
- WebUI 只在约 1000px 宽的窗口中检查过。

## 2026-12-03 · WebUI 换成「观测台」设计

做了什么：
- 把已确认的样稿移植进 `webui/`：中枢（全屏星图 + 召回）、星图（筛选 / 详情）、记忆（时光 / 类别 / 全部）、角色（人格版本 / 回滚 / 锁定 / 权限）、召回测试（含“被挡在外面”）、时间线、导入三步。浅色默认，可切深色；手机宽度可用。
- 全部接真实 REST API，没有模拟数据；服务端报告为未完成的能力只在“工具”菜单中列出原因。
- 新增 `NOTICE.md`；`start.bat` 在 WebUI 源码比构建产物新时自动重新构建。
- 在临时数据目录上用虚构数据实际操作验证（见 verification/2026-12-03-webui-observatory.md）。

发现的问题（均已修复）：字体被 CSP 拦截；后台页加载后停在 Logo；纯日期差一天；计划中的记忆不能填将来日期；手机上角色名被裁；提示挡住确认按钮。

没做（如实记录）：
- 1280 宽和手机宽度只在内置浏览器中模拟检查过，没有用真机。
- 导入结果不返回会话 ID，“在时间线中查看”不能直接展开那段对话。
- 读取记录查看、回收站恢复、语义检索、记忆淡化、角色卡导入仍未实现。
