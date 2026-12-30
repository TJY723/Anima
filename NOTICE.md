# 第三方组件与参考来源

Copyright 2026 Anima Contributors

Anima 的原创部分采用 [Apache License 2.0](LICENSE)。下列第三方代码和字体保留各自的版权与许可。授权范围见 [ADR-0004](docs/decisions/ADR-0004-license.md)。

## 随 WebUI 打包分发

`webui/` 构建后，以下代码和字体会被打包进 `src/anima/server/webui/`。版本号以 `webui/package-lock.json` 为准。

| 组件 | 许可证 | 用途 |
|---|---|---|
| React、React DOM | MIT | 界面框架 |
| Radix UI（`radix-ui`） | MIT | 弹窗、下拉、开关等无样式组件 |
| shadcn/ui | [MIT](LICENSES/shadcn-ui.txt) | `webui/src/components/ui/` 下的组件源码，从 shadcn/ui 复制后修改 |
| Tailwind CSS、tw-animate-css | MIT | 样式 |
| class-variance-authority | Apache-2.0 | 组件样式变体 |
| clsx、tailwind-merge | MIT | 合并 class 名 |
| motion | MIT | 动效 |
| d3-force | ISC | 灵息场的力导向布局 |
| lucide-react | ISC、MIT | Lucide 图标及部分源自 Feather 的图标 |
| cmdk | MIT | Ctrl+K 搜索面板 |
| sonner | MIT | 操作提示 |
| qrcode-generator | MIT | 生成手机扫的连接码 |
| Inter（`@fontsource-variable/inter`） | SIL OFL 1.1 | 界面字体，本地打包，不从外部加载 |
| 思源黑体（`@fontsource-variable/noto-sans-sc`） | SIL OFL 1.1 | 中文界面字体，本地打包，不从外部加载 |
| 思源宋体（`@fontsource-variable/noto-serif-sc`） | SIL OFL 1.1 | 名字、标题和回忆正文，本地打包，不从外部加载 |
| JetBrains Mono（`@fontsource/jetbrains-mono`） | SIL OFL 1.1 | 等宽字体，本地打包，不从外部加载 |

仓库附带 [shadcn/ui 的许可原文](LICENSES/shadcn-ui.txt)。其他组件的许可随依赖包提供。分发编译后的界面时，请一并提供实际打包组件和字体所需的版权、许可及其他声明。

## Windows 离线分发

安装包内置 [CPython 3.13.17 Windows embeddable distribution](https://www.python.org/downloads/release/python-31317/)，保留原发行版的许可和运行库。Python 的许可见安装目录下的 `runtime/LICENSE.txt`。服务依赖按 `uv.lock` 选取，许可随包保存在 `runtime/packages`。WebUI 的依赖许可和字体声明随安装包存放在 `licenses/web` 下。各组件适用其原有许可。

## 数据

| 来源 | 许可 | 用在哪里 |
|---|---|---|
| [Open-Meteo](https://open-meteo.com/) | CC BY 4.0 | 天气预报和地名查询。默认不取，选了城市以后才向它的免费接口请求。免费接口限非商业用途，商业使用请自行向 Open-Meteo 申请 |
| [GeoNames](https://www.geonames.org/) | CC BY 4.0 | `src/anima/core/services/cities.py` 里的城市位置，经 Open-Meteo 查得，四舍五入到 0.1 度，个别位置做过更正 |

农历的大小月由系统自带的日历得出，并和天文计算核对。节气由太阳位置算出。

## 只参考做法，没有复制代码

| 项目 | 许可证 | 参考了什么 |
|---|---|---|
| mem0 OpenMemory UI | Apache-2.0 | 记忆表格的批量操作、记忆详情的版本和读取记录、按应用 / 角色授权的页面结构 |
| menglimi / astrbot_plugin_memory_companion | MIT | 以角色为中心的工作流、召回对比（能读到的 vs 被挡住的）、导入预览 |
| LivingMemory、Mnemosyne（AstrBot 插件） | AGPL-3.0 | 召回测试单独成页、三步导入；只学交互，没有复制任何代码 |

详见 [docs/research/webui-oss-reference.md](docs/research/webui-oss-reference.md) 与 [docs/design/soul-visual-language.md](docs/design/soul-visual-language.md)。
