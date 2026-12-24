# Windows x64 离线安装包

目标是在普通 Windows 用户账户下运行。安装程序和托盘宿主使用 .NET Framework 4.8，不安装全局 Python 或 Node。当前候选版未签名。散列校验用于发现文件变化，发布者身份需另行核实。

## 构建

在干净的 Windows x64 检出中准备 Python 3.11 或以上、uv、Node.js 24 和 .NET Framework 4.8 编译器。在仓库根目录运行以下命令。

```powershell
uv sync --locked --extra server
uv run --locked --extra server python scripts/windows/build.py
```

[构建器](build.py)先核对 Python、WebUI、程序集版本，再执行 `npm ci` 与生产构建。它校验 [Python 3.13.17 官方嵌入包](https://www.python.org/downloads/release/python-31317/)的 SHA-256，按锁文件和哈希安装 x64 运行依赖。打包范围包含应用源码、SQLite 结构定义、构建后的界面、[同版 DSH 插件](../../docs/adapters/dsh.md)、运行库、许可及声明。打包器会检查本机路径及常见数据文件，发布前仍需独立审阅。

- `dist/1.1.0/Anima-Setup-x64.exe` 是当前用户离线安装程序。
- `dist/1.1.0/Anima-Preview-x64.exe` 只能启动[独立试用](../../docs/product/quick-start.md#preview)。与安装程序共用同一份应用压缩包。试用程序及数据在 `%LOCALAPPDATA%\AnimaPreview` 下按版本独立存放，不创建快捷方式。普通安装程序也接受 `--preview` 参数，仅限已验证支持的版本。
- 每个程序都有同名的 `.exe.sha256` 校验文件。编译与压缩时间戳可能使两次构建的散列不同。
- [Anima.cs](Anima.cs) 分别编译成安装程序和托盘宿主。图标源于 [Anima 火焰](../../webui/public/anima.svg)。程序按版本安装在 `%LOCALAPPDATA%\Programs\Anima`，默认记忆库在 `%LOCALAPPDATA%\Anima`。
- 安装前检查内置压缩包与各文件的摘要。相同版本文件完好时复用现有安装。修复会先在独立目录展开并核对文件，保留旧程序目录。发布后请使用新版本号标识新的二进制文件。

## 托盘和登录启动

安装后从托盘的「通用设置」或网页齿轮「系统设置 → 常规与外观」进入。默认不自启。开启后仅使用 [当前用户的启动文件夹](https://support.microsoft.com/en-us/windows/configure-startup-applications-in-windows-115a420a-0bff-4a6f-90e0-1934c844e473)，无需管理员权限。`--login-quiet` 让本次登录只驻留托盘，`--login` 会请求打开网页。普通启动和双击已经运行的图标都能打开网页。退出保留下次登录偏好。

[启动项管理](LoginShortcut.cs)仅操作当前用户启动文件夹里的 `Anima.lnk`。网页不能指定目标路径和启动参数。识别已有项目时核对目标版本目录、可执行文件名、说明、工作目录和参数。安装新版本时仅更新已确认归属的旧版条目。遇到同名冲突、目录链接或策略限制时不覆盖。Windows 可能另行禁用启动项，见[使用指南](../../docs/product/quick-start.md#startup)。

## 在独立目录验收

```powershell
$setup = 'dist/1.1.0/Anima-Setup-x64.exe'
$expected = (Get-Content -LiteralPath "$setup.sha256" -Raw).Split(' ')[0]
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $setup).Hash -ne $expected) { throw 'SHA-256 mismatch' }
uv run --locked --extra server ruff check src tests scripts deploy adapters benchmarks
uv run --locked --extra server pytest -q
node --test webui/tests/*.mjs
node --test adapters/dsh/test/plugin.test.mjs
npm --prefix webui run typecheck
uv run --locked --extra server python scripts/windows/smoke.py $setup
uv run --locked --extra server python scripts/windows/preview.py $setup
uv run --locked --extra server python scripts/windows/startup_smoke.py $setup
uv run --locked --extra server python scripts/windows/endurance.py $setup --seconds 30 --interval 5
```

[冒烟测试](smoke.py)创建临时用户和客户端配置目录，使用回环地址及独立端口，移除 PATH 中的开发工具，抑制桌面通知和浏览器自动打开。它核对开始菜单快捷方式、首次写入、授权召回、同版重装、损坏文件修复、退出与重开。测试只改临时目录中的内容。

[试用隔离测试](preview.py)需要把普通安装程序和独立试用程序放在同一目录。它在临时用户下同时启动两个服务，检查数据、授权、快捷方式、应用配置和临时密钥。直接重开试用目录下的程序也应回到原试用库。

[登录启动测试](startup_smoke.py)仅在临时用户下生成和读取快捷方式，复验默认关闭、安静登录、重复打开、同名冲突、升级保留选择和关闭后重装。带 `--browser` 会用已安装的 Playwright 和 Chromium 操作成品页面，检查开关、刷新、搜索、快速切换与窄屏。可设置当前进程的 `PLAYWRIGHT_MODULE` 指向已有模块。整个过程不注销 Windows 用户。

若要测试从旧版本升级，将已核验的 0.1.1、RC1 或 RC2 安装程序作为第二个参数传入。两个版本不能指向同一个文件。测试要求 0.1.1 无凭据的旧配置重新授权，并确认 RC1、RC2 已签发的有效凭据能继续读取。

```powershell
uv run --locked --extra server python scripts/windows/smoke.py $setup dist/0.1.1/Anima-Setup-x64.exe
uv run --locked --extra server python scripts/windows/smoke.py $setup dist/1.0.0-rc.1/Anima-Setup-x64.exe
uv run --locked --extra server python scripts/windows/smoke.py $setup dist/1.0.0-rc.2/Anima-Setup-x64.exe
```

[持续运行测试](endurance.py)用合成数据检查并发更新、旧版本冲突、重复消息、授权撤销、备份和重启。测试超过 16 小时后还会检查管理会话过期。报告路径需是新文件。运行长测时请保持测试机器唤醒。

```powershell
uv run --locked --extra server python scripts/windows/endurance.py $setup --seconds 58320 --interval 120 --report dist/session-1.1.0.json
```

以上命令不调用云模型。客户端驱动、界面和安装测试仅覆盖各自实际执行的链路。公开发布前还应从发布页重新下载并核验文件，检查原生系统提示和图形界面，记录真实设备与客户端版本。见[当前验证记录](../../docs/development/verification/1.1.0.md)。

## 使用已安装的两个命令行客户端复验交接

[handoff.py](handoff.py) 需要本机已有的 Codex 和 Claude Code 原生 Windows 可执行文件。不自动下载客户端。将以下两个参数指向受信任的本机路径。

```powershell
$codex = (Get-Command codex.exe).Source
$claude = (Get-Command claude.exe).Source
uv run --locked --extra server python scripts/windows/handoff.py $setup --codex $codex --claude $claude
```

脚本使用临时用户目录和两份独立配置。Codex app-server 直接调用 MCP 工具，不启动模型轮次。Claude Code 连接只在本机监听的固定响应服务，限定两个 Anima 工具。脚本检查未授权项目不可见、两次更新的作者、交接内容、版本冲突与回读。它验证客户端协议和授权，不能说明云端模型在自由对话中会主动完成交接。不同客户端版本可能修改实验性接口，复现时请同时记录版本号。
