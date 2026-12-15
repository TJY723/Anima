# Windows x64 离线版

## 构建

在干净的 64 位 Windows 检出中，准备 Python 3.11 或以上、uv、Node.js 24 与系统自带的 .NET Framework 4.8 编译器。在仓库根目录运行下列命令。

```powershell
python scripts/windows/build.py
```

脚本会使用 `npm ci` 重建 WebUI 依赖及产物。仅在构建环境执行。安装包使用 [Python 3.13.17 官方 Windows 嵌入包](https://www.python.org/downloads/release/python-31317/)，校验 SHA-256 后，按锁文件与哈希安装 x64 轮子。允许打包的应用内容包括 Python 源码、SQLite 结构定义、构建后的网页资源和许可文件。构建器会拒绝部分常见的本地数据文件及当前用户目录标记，发布前仍需独立检查。

- `dist/Anima-Setup-x64.exe` 是当前用户的离线安装程序。
- `dist/Anima-Setup-x64.exe.sha256` 是本次构建的校验值。重新构建时，编译器和压缩时间戳可能使二进制不同。
- `Anima.cs` 使用同一份源码生成安装程序和托盘宿主。图标由仓库的 `webui/public/anima.svg` 按 16、24、32、48、64、128、256 像素导出。
- 安装路径按版本隔离。发布新版本前同步更新项目、WebUI、锁文件和程序集版本。不要用不同的安装包覆盖已发布的同一版本。

## 验证

```powershell
uv run --extra server ruff check src tests scripts/windows
uv run --extra server pytest -q
node --test webui/tests/*.mjs
python scripts/windows/smoke.py dist/Anima-Setup-x64.exe
```

冒烟测试会在新的临时用户目录启动安装包，只使用本机回环端口和虚构内容。测试进程设置独立的用户目录、应用目录与 Codex 配置目录，移除 PATH 中的开发工具，抑制通知区域和自动打开浏览器。验证开始菜单快捷方式、首页、记忆授权、配置回读、工具召回、退出和重开。为了防止误操作，不对真实客户端目录执行连接测试。测试不需要模型。

发布前还应从 GitHub 下载公开文件，核对校验值，在隔离环境打开图形界面并走完引导。原生 Windows 安全提示、真实设备体验与付费模型质量需要分别验证。
