<div align="center">

<img src="webui/public/anima.svg" width="68" alt="Anima 的银蓝火焰">

# Anima

**容器会换，灵魂不散。**

把记忆留在自己的电脑或服务器里。换一个 AI，接着上次的事往下做。

<a href="https://github.com/TJY723/Anima/releases"><img src="docs/design/download-windows.svg" width="300" alt="从发行页选择 Windows x64 安装或试用版"></a>

[接入 DeepSeek Harness](docs/adapters/dsh.md) · [首次使用](docs/product/quick-start.md) · [自托管](docs/product/server.md) · [从源码运行](#from-source) · [English](README.en.md)

Windows 10 / 11 x64 · 无需管理员权限 · 内置运行环境 · 手动记忆无需模型密钥

</div>

> **1.3.0 公开测试版**　功能可以日常使用，仍可能有问题。安装包没有签名，Windows 会提示来源未知，运行前请核对同名的 `.sha256`。升级前先[备份旧库](docs/product/quick-start.md#upgrade)。遇到问题请[告诉我们](https://github.com/TJY723/Anima/issues)，不要附上真实聊天内容或密钥。

| 想从哪里开始 | 选择这个入口 |
| --- | --- |
| 不动日常库，先看它能记住什么 | 双击 `Anima-Preview-x64.exe`，保存偏好并[对照私聊和群聊](docs/product/quick-start.md#preview) |
| 登录后自动连接本地记忆 | Windows 常用版点左下角「系统设置 → 常规与外观」，开启[登录自启与静默运行](docs/product/quick-start.md#startup)。默认关闭 |
| 已经用 DeepSeek Harness | 在 DSH 的「添加插件」粘贴 `dsh-anima-memory-1.3.0.tgz` 的完整路径。[只用工作区小笔记，或接上一个角色](docs/adapters/dsh.md) |
| 从普通私聊中学习用语和偏好 | 在「角色与记忆」下允许更新，首页「我们的默契」可以查看、暂停和纠正。[了解范围](docs/adapters/dsh.md#工作区和默契) |
| 看灵魂此刻的态度，试一句话 | 首页查看此刻的心情，右侧「TA 眼中的你」有态度和印象，点「试一句话」预览回应与处理办法。[了解判断和纠正](docs/product/quick-start.md#decisions) |
| 在手机上让电脑助手接手项目 | 在常用版「连接应用 → 聊天与网页端 → 手机发任务」检查项目权限。使用自己的远程助手和 MCP。[接入说明](docs/product/quick-start.md#mobile) |
| 让不同助手接着上次的事往下做 | 双击 `Anima-Setup-x64.exe`。[连接 DSH、Codex 或 Claude Code](docs/product/quick-start.md)，安装版已经带有 DSH 插件 |
| 关机后仍需要记忆服务 | [单人服务器部署](docs/product/server.md)，选 Linux x86-64 离线包或源码包。桌面库与服务器库各自独立 |
| 让 AstrBot 认出本人和朋友 | [安装私聊插件](docs/adapters/astrbot.md)。需运行普通版或服务器版，逐个确认 QQ 或微信账号，默认只读 |

## 先让它记住一句话

1. **安装并打开。** 核对安装程序与随包的 `.sha256`。安装包尚未签名。运行 `Anima-Setup-x64.exe`，浏览器会自动打开。
2. **接上模型，保存一条偏好。** 给灵魂取名，或保留默认名字。选一家模型服务，贴上密钥，Anima 会当场试一下能不能用，也可以「以后再接」。然后选择「喜欢举例」，点「存入『关于我』并继续」。
3. **在常用应用里试试。** 保持 Anima 运行，按下面任选一个入口。

**DeepSeek Harness**　展开「DeepSeek Harness」，复制插件路径，在 DSH 的「插件 → 添加插件」粘贴并启用。已有其他灵魂插件时可选「只补记忆」。要带入熟悉的说话方式，选「角色与记忆」。如果上一步存入了「关于我」，单独允许读取。把一次性连接码粘贴到插件面板，确认后新开对话问「我喜欢怎样学新知识？」。[查看图解](docs/adapters/dsh.md)

**Codex、Claude Code 或 Antigravity**　在检测到的应用旁点「带 TA 过去」。伙伴会带着性格和你们的记忆去那里，换到哪个应用都是同一个 TA。重新打开应用，新建对话，发出下面这句验证问题。

> 请调用 Anima 的 recall_memory，查找我的沟通和学习偏好。只说你实际找到的内容。

回到「查看连接结果」核对实际读取情况。使用网页聊天可选「在 ChatGPT 等网页使用」，逐条勾选、预览并复制。也可以只保存在本机。

[查看引导](docs/design/first-run.png) · [带入 ChatGPT、酒馆或文本记录](docs/product/quick-start.md#import) · [从酒馆角色卡带一个伙伴来](docs/product/quick-start.md#card) · [连接排错与撤销](docs/product/quick-start.md#access)

## 从你和它的相处开始

![伙伴首页：此刻的心情、想先开口的一句话、一起经历的时光、铭刻的事和重要日期，内容为虚构示例](docs/design/personal-home.png)

**「先让我把话说完」和「我想听听你的反对意见」，适合不同的回应。** 每个灵魂分别观察自己和每个人的私聊。你可以看到它根据哪几句话形成了印象，忽略误会，修改态度，或暂停观察。语气、主动程度和口头禅会随当前话题调整。最终用词取决于接入的模型。

- **相处记录**把一段经历和它的影响连起来。对方说「最近失眠」，下次见面可以轻声问候。说「已经好多了」，挂念会缓和。一次道歉不会自动消除分歧。点[查看相处记录](docs/design/1.1/journal.png)可追溯来源、修正或忽略，再用「试一句话」核对变化。模拟状态有误读的可能。
- **灵魂**首页分开显示此刻心情和长期关系。左侧切换伙伴，手机上点左上角名字。首页从上到下是心情、你们的时光和铭刻的事，可以直接记事或对话，或在「性格」「设置」两页调整原则、目标和功能。「说话」页分成语气、声音和画图、细调三部分，可以调整口头禅和 AI 腔，并[试说一句](docs/product/people-and-projects.md#调整默契与说话方式)，试说不会存进对话。
- **共同记忆**打开当前灵魂的[专属档案](docs/product/quick-start.md#personal-archive)。「长篇回忆」在本地按主题串起允许学习的私聊与本人手记。也可以[预览发送内容，让当前灵魂用自己的口吻写回忆](docs/product/quick-start.md#story-writer)，逐篇选择一次写作或自动续写。可以连读，逐段查原话、纠正理解，也能单独翻阅默契、约定和经历。左侧「记忆库」可以批量合并、锁定、标为过期或移入回收站。
- **我的项目**把起点、当前位置和终点放在同一条线上。按实际完成度更新任务，按日期看倒计时。交接给另一个已授权的助手时，它能读到要求、最新改动和下一步。
- **连接应用**管理各应用的接入与授权。导入、聊天记录和自动整理都在「记忆库」里，备份在「系统设置」。按 `Ctrl / Cmd + K` 可搜索项目、记忆和工具。

[查看项目界面](docs/design/project-handoff.png) · [人物、称呼与跨应用交接](docs/product/people-and-projects.md)

截图使用虚构的「城市声音地图」项目。新安装的记忆库从空白开始。

## 记忆会交给谁

| 你做的选择 | 影响 |
| --- | --- |
| 记录在当前灵魂的专属空间 | 留在这段关系中。其他角色不会因共享「关于我」而读到它 |
| 带伙伴去一个应用 | 应用以这个伙伴的身份读写 TA 的专属记忆，内容会经过该应用使用的模型。勾选「也能读『关于我』」后，这个伙伴在所有地方都能读到。项目与资料库分别授权 |
| 不带伙伴，只用记忆 | 应用用自己的一份记忆。以后带伙伴过去时，它记过的内容可以一并交给 TA |
| 绑定两个平台的账号 | 经你确认后，把来自接入端的两个稳定 ID 对应到同一人。不会登录平台或读取通讯录 |
| 连接 DSH | 每个工作区单独配对。只读时短文本用于查找。允许写入的「角色与记忆」会记录完成回合的用户短消息。连接同一角色的工作区共享该角色的记忆 |
| 连接 AstrBot 私聊插件 | 只为已选账号读取，友人仅有对应角色的相处提示和关于这个人的单独笔记。启用记录后保存符合条件的私聊文字与模型回复。先征得对方同意 |
| 让外部应用查询、复制文字到网页 | 返回或粘贴的内容交给该应用处理。撤销授权能阻止后续读取，已经发出的内容需要在对方处管理 |
| 开启云端整理、对话、声音、图片、向量或重排 | 相应服务商会收到处理所需的内容，可能收费。可在设置中查看用量和外发记录 |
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

内置基准使用虚构样本，默认不调用付费模型。1 万条记录的本地关键词检索在 32 道自编题中首条命中 30 道。没有共同词的两道改写题未命中。对话基准默认回放标注答案，用于验证出处、纠错和重启后的连续性。见[1.1.0 验收范围与模型对照](docs/development/verification/1.1.0.md)、[RC2 验收记录](docs/development/verification/1.0-rc2.md)与[原始基准](docs/development/verification/1.0-rc1.md)。

核心库仅依赖 `pydantic` 与 `httpx`。服务层提供本地管理界面、REST 和 MCP。参阅[当前架构和接口](docs/architecture/current.md)、[Windows 构建](scripts/windows/README.md)、[路线图](ROADMAP.md)、[更新日志](CHANGELOG.md)及[完整文档](docs/README.md)。

想参与请看[贡献说明](CONTRIBUTING.md)。发现安全问题请[私下报告](SECURITY.md)。

## 许可证

原创代码、文档和图标采用 [Apache License 2.0](LICENSE)。第三方组件和字体沿用各自的许可，见 [NOTICE.md](NOTICE.md)。该许可不授予对用户私有记忆、对话、角色或导入资料的使用权。
