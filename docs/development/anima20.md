# Anima 2.0 开发分支试用与验收

本页适用于 `2.0` 分支。应用版本号沿用 1.5.1，AstrBot 插件沿用 0.4.1。未发布新版安装包。开发试用应使用自己新建的空目录。

## 独立试用

从本分支的仓库根目录运行。需要 Python 3.11 或以上、uv 和 Node.js 24。安装依赖后可离线完成本地界面检查。

```sh
uv sync --locked --extra server
npm --prefix webui ci
npm --prefix webui run build
uv run --no-sync anima serve --preview --open --port 18731 --data-dir ./data/preview-20
```

浏览器打开后，先到「系统设置 → 常规与外观 → 当前服务」核对试用库。使用全新的目录可以从选择伙伴开始。暂时不接模型也可以浏览、记一件事，或在聊天里查看这句话会让伙伴想起什么。要真正生成回复，请先核对对话模型和数据去向。已配置的外部服务可能收费。

再次运行同一条启动命令会打开同一个试用库。终端按 `Ctrl+C` 停止。数据目录可能含聊天和图片，不要提交或传给其他人。

## 按场景验收

| 场景 | 怎么检查 | 合格表现 |
| --- | --- | --- |
| A · [本人私聊与换端接续](anima20-continuity.md) | 配置直接称呼，分别直接叫、引用和要求退出。授权接续后在另一端先讨论第二项，再明确选定 | 引用不触发，退出生效，讨论不改选择。能查看方向和时效，清除线索保留原聊天 |
| B · [依据与成长](anima20-growth.md) | 查看变化的依据日期。改一条原话、撤销，重答时选「这次不用」 | 按当前有效来源重算。缺少地点时不会把猜测当成共同经历，原角色卡不变 |
| C · [日常与主动开口](anima20-life.md) | 分别查看作息、日记、主动消息和兴趣分享。暂存一条邀约后暂停或取消安排 | 兴趣分享默认关闭。想象生活有标识，失效留言不继续展示或投递，明确预约的闹钟独立处理 |
| D · 首页与沉浸聊天 | 从「此刻」继续，带着草稿或附件进出沉浸，在朗读时打开「更多 → 依据和纠错」 | 无需退出就能停止朗读、查来源、修改和撤销。Esc 先关闭当前弹层，再退出沉浸，焦点回到入口 |
| E · [时光与照片](anima20-photos.md) | 进入「回忆 → 时光与照片」，按月筛选，点开大图切换、缩放，再从另一窗口撤回 | 只展示本人与该伙伴已保存的网页私聊照片和画作。关闭后回到原位置。跨设备的撤回需等下一次前台复查 |
| F · [本机形象](anima20-live2d.md)与[分段通话](anima20-call.md) | 在「形象与场景」选择背景和可选模型。私聊点电话图标并核对数据去向，开口打断一次生成和一次朗读 | 没有运行库时仍能聊天。换伙伴不串形象和口型，挂断后不继续听写，文字草稿和待发图片仍在 |
| G · [多窗口、升级与回退](anima20-upgrade.md) | 两个已授权窗口选相同服务、本人和伙伴，在一边更正、撤回，在另一边返回最新消息 | 闲置窗口按服务端结果更新。阅读历史时不跳到底部，手动刷新保留草稿，不把独立库合并 |

选择「素色」后添加本地背景应立即显示，移除后恢复素色。内置场景按伙伴保存。窗口锁定会清除临时背景、模型和相册对象地址。请勿把相册中的已保存图片与窗口内临时选择的背景混为一谈。

## 可重复检查

先完成上面的依赖安装和 WebUI 构建。以下基础检查不需要真实 QQ、模型密钥或可选形象素材。升级脚本需要本地有相应的 Git 历史和标签。

```sh
uv run --no-sync ruff check src tests scripts adapters benchmarks deploy
uv run --no-sync python -m pytest -q -ra
npm --prefix webui run typecheck
npm --prefix webui test
npm --prefix webui run build
node --test adapters/dsh/test/plugin.test.mjs
uv run --no-sync python scripts/verify_anima20_upgrade.py
uv run --no-sync python scripts/verify_continuity_upgrade.py
```

浏览器检查使用本地 Playwright 和 Chromium。可用 `PLAYWRIGHT_MODULE` 和 `BROWSER_BIN` 指向已安装的模块与浏览器。前六项使用临时记忆库和回环服务，外部模型及平台交互使用测试替身。最后两项在浏览器中模拟服务。截图保存在各脚本输出的目录，使用私人模型拍摄的截图应留在本机。

```sh
uv run --no-sync python scripts/verify_continuity_ui.py
uv run --no-sync python scripts/verify_growth_ui.py
uv run --no-sync python scripts/verify_service_connection_ui.py
uv run --no-sync python scripts/verify_resume_ui.py
uv run --no-sync python scripts/verify_photos_ui.py
uv run --no-sync python scripts/verify_stage_ui.py
cd webui
node tests/life-smoke.cjs
node tests/call-smoke.cjs
```

可选形象实测见[本地构建和模型检查](anima20-live2d.md)。默认构建仅包含五个自写显示文件。公开构建请使用不含私有文件的干净工作树，先检查容器上下文以及 Windows 与服务端源码包。不要把运行库、模型或第三方贴图放进分发包。

## 升级与边界

- 1.5.1 和本分支均使用数据库结构 44。演练使用合成数据。升级前保留整库 ZIP 和停机副本，回退用旧程序打开停机副本的工作副本。导入整库 ZIP 时旧授权失效，必须重新配对。独立桌面库和服务器库没有双向同步。
- 换端接续只处理授权的短选项和话题标签，无法还原自由对话的全部细节。相册跨设备在前台重新聚焦和每 15 秒复查，另加网络耗时。月份使用请求时的 UTC 偏移，历史夏令时交界处可能跨月。
- 通话按停顿分段，口型依据播放状态近似。没有持续全双工、完整物理和全部模型特效。浏览器合成音频只验证控制流程，不能给出真人对话延迟。
- 真实验收需另备获准使用的测试账号、模型、设备和环境。用本人 QQ 往返选择后撤销授权，再换伙伴检查隔离。连续多日对照原话检查模型是否擅自补写地点。在手机上用中文输入法、双指缩放和系统锁屏，确认草稿、位置和关麦。用外放及蓝牙分别检查回声、漏字和打断延迟。桌面版在单独测试账号中检查系统凭据的保存、重启读取和撤销，听取本机语音。容器需在有可用引擎的隔离环境里启动，再验证空库和形象页。
