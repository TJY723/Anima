<div align="center">

<img src="webui/public/anima.svg" width="72" alt="Anima 的银蓝火焰">

# Anima

**容器会换，灵魂不散。**

养一个只属于你的 AI 伙伴。TA 记得你们的事，有自己的性格和心情。<br>
今天在 QQ 里聊，明天在 Codex 里干活，都是同一个 TA。<br>
项目做到一半换个 AI，也能从上次停下的地方接着做。

<a href="https://github.com/TJY723/Anima/releases/latest/download/Anima-Setup-x64.exe"><img src="docs/design/download-windows.svg" width="280" alt="下载 Windows 版"></a>

[第一次使用](docs/product/quick-start.md) · [全部下载](https://github.com/TJY723/Anima/releases/latest) · [遇到问题](https://github.com/TJY723/Anima/issues/new/choose) · [English](README.en.md)

<sub>Windows 10 / 11 x64 · 不需要管理员权限 · 免费开源 · 记忆存在你自己的电脑里</sub>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/design/1.5/resume-dark.png">
  <img src="docs/design/1.5/resume.png" alt="伙伴首页显示待继续的摄影展构图、目前心情和雨夜剪辑项目的进度">
</picture>

<div align="center"><sub>截图里的伙伴和故事都是虚构的。你安装后从空白开始。</sub></div>

## 在 QQ 选好，回到网页接着聊

让伙伴列出三个摄影展构图，回到网页说「接着 QQ 的摄影展构图，选第三个」。点回答下的「接着 QQ 的话题」，就能看到带过来的选项。只支持已配对的本人 QQ 私聊，默认关闭。线索在运行中的 Anima 里最多保留两小时，清掉、关闭或重启后失效。[如何授权和清除](docs/adapters/astrbot.md#handoff)

记错了日期，点回答下的「依据」就能改正，也可以只在这次重答时略过一条。重答会再次调用模型。[看一次改正](docs/design/1.5/edit.png)

## 换个 AI，接着做

在 Codex 里做到一半，换到 Claude Code，通常要把项目从头讲一遍。项目放在 Anima 里，另一边说一句「接着做」就行。

- **接手前先读。** 要求、已经做了什么、下一步是什么，另一个 AI 自己会去看。
- **做完一步就写回。** 你在 Anima 里看得到做到了百分之几，谁在哪个应用里改的，每一版都留着。
- **能看能改由你定。** 每个项目单独授权。两边同时改时，后写的那个要先读最新的，不会悄悄盖掉。

<img src="docs/design/project-handoff.png" alt="虚构的声音地图项目：你定下要求，Codex 做到 40%，Claude Code 接着做到 65%，下面写着要求、交接和下一步">

在「项目」里建好项目和任务，在「协作权限」里选「可以更新」，再把两个应用都连上。交接的是进度和说明，代码还在你自己的文件夹里。[具体怎么用](docs/product/people-and-projects.md#handoff)

## 这是一个初级版本

1.5.1 是公开测试版。升级前请先[备份](docs/product/quick-start.md#upgrade)。本次续聊用模拟 QQ 和本地模拟模型验证，真实 QQ 端的最终回复仍待实测。遇到问题请[告诉我们](https://github.com/TJY723/Anima/issues/new/choose)，附上「系统设置 → 帮助」里的问题信息就行，不要发真实聊天和密钥。

目前还没充分测过的有：各家真实模型服务、较大项目的多次接力（目前只用一个小网页，真实跑通过一次 Codex 到 Claude Code）、云端声音、麦克风、QQ 群聊，主动消息和提醒在 QQ、微信里的送达，QQ 里的语音和表情包，用真手机连 DeepSeek Harness，以及连续多天运行。

## TA 能做什么

**记得你们的事。** 聊过的、约好的、重要的，排成一条时光。生日和约定快到时 TA 会想起来，铭刻的事不会淡忘。每条记忆都能查到原话，点一下就能改。

**记不得就直说。** 问起没记住的事，TA 会说没有印象，不顺着你的话编。你点一下就能补上。模型偶尔还是会说错，回答下面会写明 TA 到底想起了哪件事。

**到点来叫你。** 聊天时说一声「明天三点提醒我交房租」就行。在哪里说的，就在哪里提醒。

**有自己的样子。** 性格、口头禅、对你的称呼都由你定，常见的「AI 腔」可以逐项关掉。心情会随相处变化，首页那团火也跟着变。你们从初识走到相伴，每一步因为哪句话，都看得见。

**能听，能看，能画。** 听 TA 说话，发照片给 TA 看，或者让 TA 画给你。QQ 私聊里也能发语音。放进你喜欢的表情包，TA 会看心情发一张。声音可以用电脑自带的，也可以接云端服务。

**不止一个。** 可以让几个伙伴坐到一桌聊天，TA 们会互相接话，也会意见不合。

**过自己的日子。** 作息、日记、主动关心，还有伙伴之间的小世界。TA 知道今天的农历、节气和节日。选一座城市，TA 也会留意那里的天气。作息、日记、主动关心和小世界默认关着，由你决定开哪些。

**从别处搬来。** 支持酒馆角色卡（PNG 和 JSON），也能导入 ChatGPT 等聊天记录。

<table>
<tr>
<td width="50%"><img src="docs/design/1.5/talk.png" alt="接着 QQ 的话题选第三项，查看本次依据"></td>
<td width="50%"><img src="docs/design/days.png" alt="一起经历的时光，旁边是铭刻的事、提醒、日期与约定"></td>
</tr>
<tr>
<td align="center"><sub>想起了哪件事都写明，没有的事就直说</sub></td>
<td align="center"><sub>一起经历的时光，还有提醒和约定</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/design/together.png" alt="两个伙伴和你坐在一桌聊天，各有各的看法"></td>
<td width="50%"><img src="docs/design/conversation-style.png" alt="伙伴的说话页，语气、称呼、长短都能选，也能自己写"></td>
</tr>
<tr>
<td align="center"><sub>一起聊，也会各执一词</sub></td>
<td align="center"><sub>怎么说话由你定，选项之外还能自己写</sub></td>
</tr>
</table>

## 三步开始

1. **安装。** 下载并运行 `Anima-Setup-x64.exe`，浏览器会自动打开。安装包还没有代码签名，Windows 会提示「未知发布者」。请只从[本仓库的发行页](https://github.com/TJY723/Anima/releases/latest)下载，介意的话先核对同名的 `.sha256`。
2. **接上模型。** 选一家模型服务，贴上你自己的密钥，Anima 会当场试一下能不能用。费用由模型服务收取，有的服务提供免费模型或免费额度。暂时不接，也能手动记事和查记忆。
3. **认识 TA。** 取个名字，写几句性格，或者带一张角色卡来，然后开始聊。

只想先看看？[试用版](https://github.com/TJY723/Anima/releases/latest/download/Anima-Preview-x64.exe)用单独的数据，不碰电脑上的其他应用。

## 带 TA 去别的地方

在「连接应用」里操作，随时可以收回授权。

| 去哪里 | 怎么带过去 |
| --- | --- |
| Codex、Claude Code、Antigravity、Cursor | 点「带 TA 过去」，重开应用后新建对话 |
| QQ、微信 | 通过 AstrBot 插件，在 AstrBot 里也能看到 TA 的房间。[安装和配对](docs/adapters/astrbot.md) |
| DeepSeek Harness | 装「Anima 记忆」插件，安卓手机上的也能扫码连。[图解](docs/adapters/dsh.md) |
| ChatGPT 等网页 | 挑好要带的记忆，复制过去 |
| 自己的 Linux 服务器 | 电脑关机后也能用。[部署说明](docs/product/server.md) |

## 你的记忆归你

- 记忆存在你自己的电脑或服务器上，没有 Anima 账号，也不会上传给我们。
- 聊天、整理、声音和图片用到云端模型时，相关内容会发给你选的那家服务。每次都有记录，可以查。
- 每个应用能读什么，由你分别授权。私聊里的事不会带进群聊。
- 每天自动备份一次，误删或者文件坏了都能找回，也可以改存到移动硬盘。
- 可以随时下载整库备份，也可以把一个伙伴单独存成文件带走。备份没有加密，请放在可信的地方。

[完整的隐私说明](docs/security/principles.md) · [私下报告安全问题](SECURITY.md)

## 常见问题

**要花钱吗？** Anima 免费。模型费用由你选的服务收取，可以在 Anima 里设每天的 Token 上限。声音和画图单独计费。

**有手机版吗？** 没有手机应用。手机上可以通过 QQ 找到 TA，前提是电脑或服务器开着。

**Mac 和 Linux 能用吗？** 安装版只有 Windows。其他系统可以[从源码运行](#from-source)，Linux 服务器有现成的安装包。

**怎么升级？** 先下载整库备份，从托盘退出旧版，再运行新安装包。记忆会保留。[升级与备份](docs/product/quick-start.md#upgrade)

更多见[第一次使用](docs/product/quick-start.md#help)和 Anima 里的「系统设置 → 帮助」。

<a id="from-source"></a>

## 从源码运行

正在查看 `2.0` 开发分支？请先读[独立试用、各场景验收与回退](docs/development/anima20.md)。本分支保留 1.5.1 的版本号，试用数据请与日常记忆分开。

需要 Python 3.11 或以上、[uv](https://docs.astral.sh/uv/) 和 [Node.js](https://nodejs.org/) 24。下面的命令使用单独的数据目录，不会碰到日常的记忆。

```sh
uv sync --locked --extra server
npm --prefix webui ci
npm --prefix webui run build
uv run --locked --extra server anima serve --open --preview --port 18731 --data-dir ./data/preview
```

Windows 也可以双击 `start-preview.bat`。想日常使用，运行 `start.bat` 或 `./start.sh`。

<details>
<summary>给开发者：测试、基准和架构</summary>

```sh
uv run --locked --extra server ruff check src tests scripts
uv run --locked --extra server pytest -q
npm --prefix webui test
npm --prefix webui run typecheck
uv run --locked --extra server python benchmarks/recall_quality.py --size 10000 --repeat 3
uv run --locked --extra server python benchmarks/chat_quality.py
uv run --locked --extra server python benchmarks/relationship_journey.py
```

内置基准使用虚构样本，默认不调用付费模型。在 1 万条记录里做本地关键词检索，32 道自编题有 30 道首条命中，没有共同词的两道改写题未命中。对话基准默认回放标注答案，不代表真实模型的效果。

核心库只依赖 `pydantic` 与 `httpx`。服务层提供本地界面、REST 和 MCP。

[架构和接口](docs/architecture/current.md) · [Windows 构建](scripts/windows/README.md) · [验收记录](docs/development/verification/1.1.0.md) · [路线图](ROADMAP.md) · [更新日志](CHANGELOG.md) · [全部文档](docs/README.md)

</details>

想一起做，请看[贡献说明](CONTRIBUTING.md)。

## 许可证

代码、文档和图标采用 [Apache License 2.0](LICENSE)。第三方组件和字体沿用各自的许可，见 [NOTICE.md](NOTICE.md)。这份许可不包含任何人的记忆、对话和角色。
