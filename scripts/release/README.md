# 预发布版合集

目标是让测试者解压后打开 `START.html`，即可选择独立试用、常用版、服务器或 AstrBot 插件。安装程序和插件包分别标明用途。页面不下载依赖，不自动运行程序，选择文件后的 SHA-256 校验只在浏览器里进行。

## 准备

1. 在干净的检出里核对源码和版本，在隔离环境完成 [Windows 构建与升级验证](../windows/README.md)。将安装和试用两个程序与同名校验文件放在一起。
2. 使用[服务器打包器](../server/package.py)生成源码包和 Linux x86-64 离线包。生产镜像应来自本机 Linux 容器引擎，构建输入必须已提交。确认镜像 ID、依赖锁、许可和两个 ZIP 都经过复验。
3. 构建并核对 [AstrBot 安装包](../../docs/adapters/astrbot.md)。
4. 确认当前检出、安装程序版本、镜像和已核验的源文件对应。散列文件需要从可信渠道取得。不要在缺少对应安装验收的情况下仅凭文件名或散列认定版本。

示例使用已准备好的 Windows 构建和新的输出目录。构建命令可在已安装相应依赖的虚拟环境下执行。服务器的语义版本与前端版本应匹配。

```sh
python scripts/server/package.py dist/server-check --offline
python scripts/astrbot/package.py dist/plugin-check
python scripts/release/assemble.py --windows dist/1.0.0-rc.2 --server dist/server-check --plugin dist/plugin-check dist/review-kit
```

## 生成和验证

[整合脚本](assemble.py)只读取指定目录下的五份文件及其校验文件。检查文件名、大小对应的实际字节、摘要、服务器版本、ZIP 完整性。将图标和示例截图内嵌到[离线模板](guide.html)。固定归档条目的时间与权限。输出目录必须不存在，保留旧包。不同构建时间、编译器或压缩库可能导致重新构建的程序和归档散列不同。

- 完整包和对应校验文件位于输出目录。解压完整包后，目录内有 5 个文件、5 份校验文件、`START.html` 和 `SHA256SUMS.txt`。总清单覆盖除自身外的 11 个文件。完整包的摘要单独保管。
- 先在验收环境解压到新目录，核对内外文件，再用浏览器离线打开。检查「Windows」「服务器部署」「AstrBot」「检查文件」，逐项试用。拖入文件校验时也要试同长度的损坏副本和改名副本。
- 如果已有 Playwright 与 Chromium，可运行下方[可选浏览器检查](guide_smoke.cjs)。本机已有 Playwright 未在 Node 模块搜索路径中时，可使用进程级环境变量 `PLAYWRIGHT_MODULE` 指向它的模块目录。脚本离线运行，不使用日常浏览器资料或真实剪贴板。参数应指向本机可信的解压目录。

```sh
node scripts/release/guide_smoke.cjs dist/readback/Anima-1.0.0-rc.2
```

整合操作不会推送、签名、更新 CI、创建 GitHub Release 或向插件市场提交内容。公开前应先确认软件授权、隐私、真实平台和系统提示。当前结果见[验收记录](../../docs/development/verification/1.0-rc2.md)。
