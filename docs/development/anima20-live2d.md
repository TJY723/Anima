# 本地形象与沉浸聊天

## 选择形象

在「此刻」或私聊的「沉浸 → 场景」打开「形象与场景」。晨光、晚霞、雨窗和素色按浏览器、服务地址与伙伴保存。选择本地背景后可随时移除，回到上一次的内置场景。自选图片只接受不超过 12 MiB 的 PNG、JPEG 或 WebP。背景不会进入对话、记忆或模型请求。

「选择 Live2D 模型」只读取用户选定的导出文件夹。浏览器的文件夹选择器可能使用“上传”字样。网页把选中的资源保留在当前窗口，仅把所需的文件对象和动作状态传给同源显示页。切到其他伙伴不会带过去。移除、刷新、锁定或关闭窗口会丢弃这次选择。切回同一伙伴或从首页进入沉浸时会重新创建画布，从当前朗读状态继续。

- 选择只含一个 `.model3.json` 的导出目录，包含清单指定的 `.moc3` 和 1 至 12 张 PNG 贴图。支持中文、空格、子目录和清单中的逐段百分号编码。清单必须使用目录内的相对路径。拒绝网址、绝对路径、向上跳转、重复文件和含混的转义。
- 最多 256 个文件，单文件不超过 64 MiB，合计不超过 192 MiB，清单不超过 1 MiB。贴图每边最多 8192 像素，单张最多 32 × 1024² 像素，总计最多 64 × 1024² 像素。显卡还可能有更低上限。
- 支持 Cubism Core 网格、裁剪、常见混合模式、眨眼、呼吸、视线、心情和口型。可选读取 Idle、TapHead、TapBody 等分组中各一段不超过 2 MiB 的 `.motion3.json` 参数曲线。缺动作时用小幅姿态反馈。未实现完整物理、姿势、表情编辑器和全部 SDK 特效。模型自带的脚本、声音和事件不会执行。
- 点击模型的命中区，或聚焦画布按空格或回车，会触发互动。按 Esc 退出沉浸并回到进入按钮。可在沉浸内停止朗读，在「更多 → 依据和纠错」查看来源。口型依照该伙伴正在播放的状态估算。暂停动效或系统要求减少动态时保持静止，停止朗读会闭嘴。
- 运行库缺失、版本不支持、模型无效、显卡不可用和上下文丢失时退回原立绘、火焰或头像。可以继续聊天，在场景里重新选择或移除模型。进入后台、滚出可视范围、切换或退出会卸载显示页并释放其渲染资源。

## 可选依赖和本地构建

默认构建不需要第三方渲染依赖。显示器使用浏览器自带 WebGL 1、WebAssembly 和 `createImageBitmap`，没有新增 npm 包、云端下载或外部脚本地址。只有用户选模型后才会请求同一服务上的 `anima-stage/vendor/live2dcubismcore.min.js`。这是一份会在应用同源环境运行的脚本，必须来自使用者核准的可信 SDK。请核对 [Cubism Core 接口](https://docs.live2d.com/en/cubism-sdk-manual/cubism-core-api-reference/) 和 [Live2D 的 SDK 使用及发布说明](https://www.live2d.com/en/sdk/license/)，另行核对模型的许可范围。

本地验收采用已有 Cubism SDK for Web 5-r.4 所附 Core，要求包含 `Moc.prototype.hasMocConsistency`。脚本会检查名称、大小和基本文件特征，输出 SHA-256 便于与可信副本比对。它无法鉴别第三方脚本的真伪。已有不同版本时停止并保留原文件。

仅在获准使用运行库的本机私有构建中，从仓库根目录运行以下命令。运行库路径替换为自己已经持有的 SDK 文件。重建会替换项目的 WebUI 构建输出。

```powershell
uv sync --locked --extra server
npm --prefix webui ci
uv run --no-sync python scripts/prepare_live2d.py "C:\SDK\Core\live2dcubismcore.min.js"
npm --prefix webui run build
```

如只做临时验收，可把运行库直接放进仓库外的专用构建目录。先安装上述项目依赖，准备本机的 Playwright 与 Chromium。使用已有的 `PLAYWRIGHT_MODULE` 和 `BROWSER_BIN` 环境变量即可指定路径。

```powershell
$qa = Join-Path ([IO.Path]::GetTempPath()) ("anima-viewer-" + [Guid]::NewGuid().ToString("N"))
$site = Join-Path $qa "site"
Push-Location webui
npm exec -- vite build --outDir $site
Pop-Location
uv run --no-sync python scripts/prepare_live2d.py "C:\SDK\Core\live2dcubismcore.min.js" --site $site
uv run --no-sync python scripts/verify_stage_ui.py --site $site --output $qa
uv run --no-sync python scripts/verify_stage_ui.py --site $site --output $qa --model "C:\Models\AuthorizedExport"
```

检查脚本只启动临时回环服务，采用合成对话和模拟朗读。最后一条需要可正常显示并有可点击区域的导出模型。输出目录会包含本地截图和测试库，请勿上传。无授权素材时可运行普通场景脚本及 `tests/test_prepare_live2d.py`、`webui/tests/modelFolder.test.mjs`、`webui/tests/stageMotion.test.mjs` 等测试。

## 部署检查

公开包应从不含运行库的干净提交构建，只携带 `index.html`、`viewer.css`、`stage.js`、`renderer.js` 和 `motion.js` 五个自写显示文件。SDK、模型目录和验收截图均不随源码分发。不要把准备好的本机私有站点目录复制到对外服务。服务端启用同源嵌入的范围仅为 `/anima-stage/index.html` 的成功或缓存响应。反向代理如统一设置 `DENY` 会阻止显示，检查该路径的 200 和 304 响应，保留其他页面原有策略。

无运行库也可以正常使用普通聊天、沉浸、照片墙和记忆管理。要恢复默认构建，使用未准备过运行库的干净工作树重新构建。无需改变数据库、角色卡或授权。
