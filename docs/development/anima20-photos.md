# Anima 2.0 共同回忆与照片墙

## 入口和操作

在「回忆 → 时光与照片」进入这位伙伴的照片墙。首页「时光」也能切到照片墙。其他视图不会预先读取相册。首次进入默认展示最近有图的月份，左右箭头跳到相邻有图月份，月份下拉框可以直接选更早的月份。每页最多 24 张，按保存顺序从新到旧排列。

- 来源标签区分「你的照片」和伙伴的画作。点开后用左右方向键或单指横滑切换本页图片，用加减键或双指捏合缩放，放大后可拖动。按 `0` 或点百分比还原。按 `Esc` 或点关闭回到原图所在位置。要浏览下一页，先退出大图再翻页。
- 切到「重要节点」可展开「查看依据」，有原话时可跳到完整对话。切换到时间线或日记会保留所选月份，点「全部月份」解除筛选。纪念日按所选年份计算，2 月 29 日在平年显示为 2 月最后一天。旁栏「日期与约定」始终展示实际下一次日期。
- 真实私聊、手动记忆、小世界想象场景、想象作息分别标示。照片墙只展示本人和当前伙伴在网页私聊中已经保存的图片。临时图片、未发送附件、QQ、群聊、公开预演、导入消息和表情包不进入相册。
- 月份无图时可换月。读取失败时点「重新读取照片」重试当前页，单张失败时点「重试图片」。相册所有重试都只读，不会重发聊天或调用画图服务。

## 数据边界

网页使用现有本人鉴权。仅进入照片墙后读取 `GET /api/souls/{sid}/pictures/album`，可选参数为 `month=YYYY-MM`、`tz`（当地相对 UTC 的分钟偏移量）、`before` 和 `limit`（1 到 60）。返回 `months`、`month`、`items`、`more`、`next`。继续翻页时保留月份并把 `next` 原样作为 `before`，避免按偏移量分页时新增或撤回导致的重复和漏项。月份按事件时间和请求提供的固定偏移计算，跨夏令时的历史边界可能与当时的当地时间有差异。

`photo_wall.py` 先从图片定位消息，检查有效伙伴和专属空间读取权限、网页私聊会话、原始轮次、本人发言、实际发送者以及图片作者，不读取私聊正文。画作要求同一轮本人发言仍有效。单独暂停学习不会隐藏已保存的对话，明确排除来源后相应图片不再进入相册。取图走原来的 `GET /api/souls/{sid}/pictures/{pid}?album=true`，在同一数据库事务内重新验证来源后读取文件。普通聊天仍可按原接口预览尚未发送的图片。

列表和图片响应都禁止 HTTP 缓存。图片进入可视区域附近才申请字节，打开大图会再次鉴权。临时 URL 仅保留在当前窗口，切页、换人、锁屏、离开照片墙或页面转入后台时释放。网页删除画作或收回一轮后，通过窗口事件和同源 `BroadcastChannel` 发出不含图片、身份或正文的失效信号。已打开的相册重新读取列表，聊天页清理已存图片缓存。改写消息时回到输入框的附件仍是独立草稿。

跨设备或不支持广播的浏览器依赖重新聚焦和可见时每 15 秒一次的列表复查。其他设备上的变更可能在复查前仍然可见。服务端无法撤销用户已经另存到设备上的文件。

## 隔离复验

使用现有 Python、Node、Playwright 和 Chromium 或 Edge 环境。从仓库根目录执行。若 Playwright 不在 Node 默认模块路径中，可设置 `PLAYWRIGHT_MODULE` 指向已安装的包目录。`BROWSER_BIN` 可指定本机浏览器可执行文件。

```powershell
$env:ANIMA_SCAN_DRIVES = '0'
$env:PYTHONUTF8 = '1'
$qa = Join-Path ([IO.Path]::GetTempPath()) ('anima-photos-' + [Guid]::NewGuid().ToString('N'))
$site = Join-Path $qa 'site'
.venv/Scripts/python.exe -m pytest -q tests/test_photo_wall.py tests/test_pictures.py tests/test_shared_time.py tests/test_timeline.py tests/test_talk.py
.venv/Scripts/python.exe -m ruff check src/anima/core/services/photo_wall.py tests/test_photo_wall.py scripts/verify_photos_ui.py
Push-Location webui
node --test tests/photo.test.mjs tests/time.test.mjs tests/pictures.test.mjs tests/talk.test.mjs tests/archive.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node node_modules/vite/bin/vite.js build --outDir $site
Pop-Location
.venv/Scripts/python.exe scripts/verify_photos_ui.py --site $site --output $qa
```

脚本在临时库中生成几何色块图、两个模拟伙伴、两个有图月份、模拟 QQ 和群聊等排除样本。它仅启动回环地址的鉴权服务，不联系外部模型或真实联系人。测试覆盖 320、390、768、1280、1440 宽度及浅深两种主题、横屏大图、键盘与合成触控、网络失败、两窗口撤回、附件保留、切换伙伴和锁屏后的迟到请求。预期在输出目录看到截图和通过提示。真实移动设备还需要用浏览器在手机上实测缩放、返回和手势冲突。

本功能使用已有表和文件存储，无需迁移或复制图片。回退时同时恢复对应版本的 WebUI 和服务端即可。
