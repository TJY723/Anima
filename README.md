<div align="center">

<img src="webui/public/anima.svg" width="68" alt="Anima 的银蓝火焰">

# Anima

**容器会换，灵魂不散。**

把记忆留在自己的电脑或服务器里。换一个 AI，接着上次的事往下做。

<a href="https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Setup-x64.exe"><img src="docs/design/download-windows.svg" width="300" alt="下载 Anima 1.0.0-rc.2 候选版 · Windows x64"></a>

[先试用，不改日常库](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Preview-x64.exe) · [本版与校验文件](https://github.com/TJY723/Anima/releases/tag/v1.0.0-rc.2) · [首次使用](docs/product/quick-start.md) · [从源码运行](#from-source) · [English](README.en.md)

Windows 10 / 11 x64 · 无需管理员权限 · 内置运行环境 · 手动记忆无需模型密钥

</div>

> **1.0.0-rc.2 预发布版。** 此分支的按钮指向候选版。日常使用可选择[最新稳定版](https://github.com/TJY723/Anima/releases/latest)。升级前请先[备份旧库](docs/product/quick-start.md#upgrade)。

**第一次来？** 下载 [Anima-Preview-x64.exe](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Preview-x64.exe)，双击即可打开[独立试用](docs/product/quick-start.md#preview)。保存一条偏好后，点「试试私聊」和「换到群聊」对照结果。试用不会连接日常应用。

| 想怎么用 | 从这里开始 |
| --- | --- |
| 在 Windows 上给 Codex 或 Claude Code 接入记忆 | [安装与首次连接](docs/product/quick-start.md)。已有数据请先备份 |
| 电脑关机后仍能访问 | [单人服务器部署](docs/product/server.md)。Linux x86-64 离线包和源码包任选一个，桌面库与服务器库各自独立 |
| 让 AstrBot 认出本人和朋友 | [安装私聊插件](docs/adapters/astrbot.md)。需运行 Anima 普通版或服务器版，逐个确认 QQ 或微信账号，默认只读 |

[下载带离线指南的合集](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-1.0.0-rc.2-Public.zip) · [Linux 离线镜像](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Server-linux-amd64-1.0.0-rc.2.zip) · [服务器源码包](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Server-source-1.0.0-rc.2.zip) · [AstrBot 私聊插件](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/astrbot_plugin_anima-v0.1.0.zip)

## 先让它记住一句话

1. **安装并打开。** 运行 `Anima-Setup-x64.exe`，浏览器会自动打开。安装包尚未签名。请核对[同版校验值](https://github.com/TJY723/Anima/releases/download/v1.0.0-rc.2/Anima-Setup-x64.exe.sha256)，也可直接使用随包的 `.sha256`。
2. **保留默认名字或取个新名字。** 在「带入记忆」选择「喜欢举例」，点「存入『关于我』并继续」。
3. **选一个常用应用。** 在检测到的 Codex 或 Claude Code 旁选「连接并共享」。重新打开该应用，新建对话，发出下面这句验证问题。

> 请调用 Anima 的 recall_memory，查找我的沟通和学习偏好。只说你实际找到的内容。

回到引导页，检查应用有没有真正读到记忆。使用网页聊天可以选「在 ChatGPT 等网页使用」，逐条勾选、预览并复制。暂时只想记在本机也可以。整个流程无需写代码。

[查看四步引导](docs/design/first-run.png) · [带入 ChatGPT、酒馆或文本记录](docs/product/quick-start.md#import) · [连接排错与撤销](docs/product/quick-start.md#access)

## 从你和它的相处开始

![灵魂首页展示印象、依据、最近记忆与进行中的任务，内容为虚构示例](docs/design/personal-home.png)

**「先让我把话说完」和「我想听听你的反对意见」，适合不同的回应。** 每个灵魂分别观察自己和每个人的私聊。你可以看到它根据哪几句话形成了印象，忽略误会，修改态度，或暂停观察。语气、主动程度和口头禅会随当前话题调整。最终用词取决于接入的模型。

- **灵魂**打开你和当前伙伴的首页。选「说话方式」可在本机[试几句不同的说法](docs/design/conversation-style.png)，预览不会保存对话。
- **共同记忆**可以追溯原话、修改一条记忆或记录新约定。「更多 → 全部记忆管理」可以批量合并、锁定、标为过期或移入回收站。
- **我的项目**把起点、当前位置和终点放在同一条线上。按实际完成度更新任务，按日期看倒计时。交接给另一个已授权的助手时，它能读到要求、最新改动和下一步。
- **更多**收纳人物与友人档案、资料库、导入、连接应用、自动整理、灵魂工作台及备份。按 `Ctrl / Cmd + K` 可搜索项目、记忆和工具。

[查看项目界面](docs/design/project-handoff.png) · [人物、称呼与跨应用交接](docs/product/people-and-projects.md)

截图使用虚构的「城市声音地图」项目。新安装的记忆库从空白开始。

## 记忆会交给谁

| 你做的选择 | 影响 |
| --- | --- |
| 记录在当前灵魂的专属空间 | 留在这段关系中。其他角色不会因共享「关于我」而读到它 |
| 连接并共享 | 此应用可读「关于我」。选「仅连接」会关闭这项读取权。项目与资料库分别授权 |
| 绑定两个平台的账号 | 经你确认后，把来自接入端的两个稳定 ID 对应到同一人。不会登录平台或读取通讯录 |
| 连接 AstrBot 私聊插件 | 只为已选账号读取，友人仅有对应角色的相处提示。启用记录后保存符合条件的私聊文字与模型回复。先征得对方同意 |
| 让外部应用查询、复制文字到网页 | 返回或粘贴的内容交给该应用处理。撤销授权能阻止后续读取，已经发出的内容需要在对方处管理 |
| 开启云端整理、对话、向量或重排 | 相应服务商会收到处理所需的内容，可能收费。可在设置中查看用量和外发记录 |
| 下载整库备份 | 包含私人记录和附件，ZIP 未加密。只保存在可信位置。公开分享角色请另用经预览的公开模板 |

Anima 专注于保存、整理和按权限提供记忆。它不会自动读取其他软件的全部聊天，也不会自行上网收集资料。导入、接入和模型调用的边界见[隐私说明](docs/security/principles.md)。

<a id="from-source"></a>

## 从源码运行

需要 Python 3.11 或以上、[uv](https://docs.astral.sh/uv/) 和 [Node.js](https://nodejs.org/) 24。Windows 可双击 `start.bat`，macOS / Linux 可运行 `./start.sh`。启动脚本默认使用当前用户的正常数据目录。

只想试用本分支时，Windows 可双击 `start-preview.bat`。也可以从仓库根目录运行以下命令，在独立目录打开界面。

```sh
uv sync --locked --extra server
cd webui
npm ci
npm run build
cd ..
uv run --locked --extra server anima serve --open --preview --port 18731 --data-dir ./data/preview
```

加上 `--preview` 后使用独立数据目录，关闭客户端检测和自动配置，模型密钥只在本次服务运行期间有效。单独指定 `--data-dir` 只隔离记忆库。要做无副作用的接入检查，请使用[隔离安装测试](scripts/windows/README.md)。本机管理页锁定时，在启动窗口按回车重新打开。

## 复现与开发

```sh
uv run --locked --extra server ruff check src tests scripts adapters deploy benchmarks
uv run --locked --extra server pytest -q
node --test webui/tests/*.mjs
npm --prefix webui run typecheck
uv run --locked --extra server python benchmarks/recall_quality.py --size 10000 --repeat 3
uv run --locked --extra server python benchmarks/chat_quality.py
uv run --locked --extra server python benchmarks/relationship_journey.py
```

内置基准使用虚构样本，默认不调用付费模型。1 万条记录的本地关键词检索在 32 道自编题中首条命中 30 道。没有共同词的两道改写题未命中。对话基准默认回放标注答案，用于验证出处、纠错和重启后的连续性。详见[候选版验收记录](docs/development/verification/1.0-rc2.md)与[原始基准](docs/development/verification/1.0-rc1.md)。

核心库仅依赖 `pydantic` 与 `httpx`。服务层提供本地管理界面、REST 和 MCP。参阅[当前架构和接口](docs/architecture/current.md)、[Windows 构建](scripts/windows/README.md)、[路线图](ROADMAP.md)、[更新日志](CHANGELOG.md)及[完整文档](docs/README.md)。

## 许可证

原创代码、文档和图标采用 [Apache License 2.0](LICENSE)。第三方组件和字体沿用各自的许可，见 [NOTICE.md](NOTICE.md)。该许可不授予对用户私有记忆、对话、角色或导入资料的使用权。
