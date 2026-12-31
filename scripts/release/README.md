# 整合 Anima 1.5.1 本地验收包

解压后打开 `START.html`，可选择 Windows 常用版、独立试用、服务器、DeepSeek Harness 或 AstrBot。指南使用本地文件，不下载依赖，不自动运行程序。校验只在浏览器中进行。

## 准备构建

使用同一次经过审阅的检出，提交打包输入，核对版本与许可。安装程序和插件包都需保留同名的 `.sha256` 文件。

1. 在干净的 Windows x64 环境完成[桌面构建和升级验证](../windows/README.md)，输出至 `dist/1.5.1`。包括登录启动和独立试用隔离测试。
2. [服务器打包器](../server/package.py)使用本机 Linux Docker 引擎生成源码包和 Linux x86-64 离线包。确认镜像 ID、依赖锁、许可、两个 ZIP 以及新卷恢复流程。两个发行包都要在隔离的 Compose 项目实际启动。
3. 打包并验证 [AstrBot](../../docs/adapters/astrbot.md) 与 [DeepSeek Harness](../../docs/adapters/dsh.md)。`dsh-anima-memory` 使用固定文件白名单，独立文件、安装程序、服务器下载响应必须逐字节一致。

以下示例从仓库根目录执行。Python 环境需有 `server` 扩展。使用不存在的输出目录，保留之前的构建。

```sh
python scripts/server/package.py dist/server-check --offline
python scripts/server/distribution_smoke.py dist/server-check/Anima-Server-source-1.5.1.zip
python scripts/server/distribution_smoke.py dist/server-check/Anima-Server-linux-amd64-1.5.1.zip
python scripts/astrbot/package.py dist/plugin-check
python src/anima/server/dsh_package.py adapters/dsh dist/dsh-check
node --test adapters/dsh/test/plugin.test.mjs
python scripts/release/assemble.py --windows dist/1.5.1 --server dist/server-check --plugin dist/plugin-check --dsh dist/dsh-check dist/review-kit
```

## 独立回读

[整合脚本](assemble.py)检查六个发行文件的摘要、版本和结构，并将图标、示例截图嵌入[离线模板](guide.html)。对 DSH 还会与当前源码重新生成的包做字节比较。归档条目使用固定的时间和权限。编译器和平台依赖可能使重新构建的二进制文件摘要不同。

- `Anima-1.5.1-Public.zip` 是预备分发的合集，文件名不表示已经发布。外层的 `.zip.sha256` 单独保管。解压到新目录，核对内部六个发行文件、六个校验文件和 `START.html`，共 13 项，另有 `SHA256SUMS.txt` 清单。散列只能用于比对文件，来源及签名需另行核实。
- 离线检查导航、放大图片、复制、文件验证。也要试改名、同长度损坏和拒绝浏览器剪贴板访问等情况。
- 已具备 Playwright、Chromium 和 Node.js 的环境可运行下列检查。必要时把进程级 `PLAYWRIGHT_MODULE` 指向已安装的 Playwright 模块。[浏览器回读](guide_smoke.cjs)使用解压后的完整包。[新手检查](onboarding_smoke.py)使用本次构建的 WebUI、本机回环端口和两个临时空库。桌面首次运行、托盘打开和升级由 Windows 脚本另测。

```sh
python -m zipfile -e dist/review-kit/Anima-1.5.1-Public.zip dist/readback
node scripts/release/guide_smoke.cjs dist/readback/Anima-1.5.1
python scripts/release/onboarding_smoke.py
```

在隔离的本机环境加载并核对离线镜像后，运行[服务器连续测试](../server/endurance.py)。短测覆盖一次性配对码过期、重启、两位用户的读取范围和撤销。核对 16 小时的会话过期需另跑长测。保持测试机唤醒，每次使用新的报告文件名。桌面长测见 [Windows 说明](../windows/README.md)。

```sh
python scripts/server/smoke.py
python scripts/server/endurance.py --offline-zip dist/server-check/Anima-Server-linux-amd64-1.5.1.zip --seconds 600 --interval 10 --report dist/server-short-1.5.1.json
python scripts/server/endurance.py --offline-zip dist/server-check/Anima-Server-linux-amd64-1.5.1.zip --seconds 360 --interval 5 --report dist/server-idle-1.5.1.json
```

第二种间隔接近服务端关闭空闲连接的时间。每次保留两名用户并发发送的检查。若出现连接失败，保留失败报告并核对插件版本和服务日志，不要重放配对或记录请求。

如需验证 16 小时会话到期，执行以下命令。

```sh
python scripts/server/endurance.py --offline-zip dist/server-check/Anima-Server-linux-amd64-1.5.1.zip --seconds 58320 --interval 120 --report dist/server-session-1.5.1.json
```

<a id="continuity"></a>

## 1.5 网页与模拟 QQ 联调

先构建 WebUI。使用含 `server` 和测试依赖的 Python 环境、Node.js 及可用的 Playwright 浏览器。需要时可将进程环境变量 `PLAYWRIGHT_MODULE` 指向已有模块，`PLAYWRIGHT_CHANNEL` 设为 `chrome`。脚本只使用回环端口和临时库。网页和适配器请求经过实际服务，模型用本地模拟响应，浏览器禁止访问外站。请勿替换成个人资料或真实凭据。

```sh
npm --prefix webui run build
python scripts/verify_continuity_upgrade.py
python scripts/release/continuity_smoke.py desktop
python scripts/release/continuity_smoke.py mobile
```

升级检查需要本地已有 `647234f` 和 `18fcfd8` 两个 Git 对象。分别验证旧库写入、升级、旧代码打开升级前副本、新代码重新打开升级库。检查任务、附件、记忆、账号、暗号、续聊授权和数据库完整性。

浏览器检查使用两位虚构伙伴，覆盖八组视口下的首页、输入区和回执。窄屏组会打开深色与舒适大字，模拟触控和较小的可见区域。检查输入法选词、草稿隔离、双向续聊、另一窗口同步清除、撤销授权、修改日期、重新回答、撤销、临时略过一条记忆，以及停下与刷新后的实际存储结果。模拟视口不能替代手机实测。

加 `--output dist/qa/desktop-run` 可将截图和无障碍快照写入新目录。再加 `--record` 可保留两窗操作录像，需要与 Playwright 配套的 FFmpeg。只保留虚构场景的材料，验收文件不进入发行包。

## 独立核验 DSH 目录安装

```sh
python scripts/release/dsh_index.py ../anima-index.json
```

[索引生成器](dsh_index.py)只向检出目录以外的全新路径写入，指向当前完整 Git 提交和 `adapters/dsh` 子目录。更新源码或重写历史后需重新核对索引、安装文件和许可。公开前在独立 DSH 配置中分别验证直接添加 `.tgz` 和添加自定义索引、搜索、安装、启用、拒绝写入及撤销。测试目录收录无法证明外部目录已收录。公开地址、Git 提交和社区目录需要分别验收。

社区目录的[投稿说明](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/blob/main/contributing.md)要求每项使用单独的 YAML。[三张截图的声明](../../adapters/dsh/screenshots.json)只供目录展示，不会改变 `.tgz`。发布后检查目标分支上的插件子目录、图标、三张图和 Release 附件都能正常打开。仅在公开来源和实际安装通过后申请收录。

这些步骤不会向 GitHub、npm 或插件市场提交内容。正式发布前需重新核对隐私、签名、原生系统提示及公开文件回下载结果。见[验收记录](../../docs/development/verification/1.5.1.md)。
