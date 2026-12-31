# Anima 2.0 独立日常与主动开口

使用入口见[TA 的生活](../product/people-and-projects.md#ta-的生活)和[把主动关心送到 QQ](../adapters/astrbot.md#把主动关心送到-qq)。

## 配置与兼容

网页读取 `GET /api/souls/{sid}/life`，保存使用 `PUT /api/souls/{sid}/life?tz=480`，其中 `tz` 是当地相对 UTC 的分钟数。AstrBot 房间的 `life`、`save_life` 调用同一个 `LifeService`。首页的 `life` 摘要仍只返回原来的三项。

- 读取后保留 `day`、`journal`、`care`、`topics`、`weekly`、`quiet_from`、`quiet_to`、`asks` 和新选项。保存时只提交设置字段、读到的 `revision` 和已确认的 `model.key`（以字符串字段 `model` 提交）。另一端已修改时返回 409，重新读取后由用户确认是否继续。写入失败不自动重试。
- `share`、`care_paused`、`revision` 存在原有 `settings` 表的 `life.options.<sid>` 中。旧页面省略两个新开关和 `asks` 时保留原值。未带版本号的旧请求无法识别并发写入。更换模型后可以先暂停或关闭，不会因此授权新模型。
- 开启兴趣分享不改作息、主动开口或 QQ 授权。指定问候的 `days` 是 0 到 6，周一为 0，空数组表示每天。同一条问候一天只写一次。安静时段的起止小时相同时不设安静时段。

## 生成、展示与回执

1. 作息延续前一天的计划、兴趣和精力。日常话题经全半角、大小写和标点归一化后按伙伴去重。换一种说法的同一件事仍可能被视作新话题。网页答复和 QQ 成功投递产生的兴趣消息均标记为想象日常，供日记和记忆整理排除。
2. 用户约定的问候优先，其次检查日期、约定和近况等来源，最后才考虑兴趣。普通留言共用滚动七天上限和 20 小时间隔。两次未回应后间隔延长到 72 小时。QQ 送达回执不算用户回复。指定问候不计次数和间隔，仍遵守暂停、安静时段和最近两小时的聊天保护。独立闹钟继续使用原提醒服务。
3. 后台写入前核对设置版本、授权模型和当前理由。读取待展示留言、答复、插件取件与送达回执时重新检查。删除来源、取消计划、暂停或拒绝后，失效草稿不能继续送出。网页按 `visible_seconds` 到期隐藏，锁屏、切换伙伴或页面转入后台时丢弃旧快照，恢复后重新读取。
4. QQ 投递按留言 ID 领取一次。失败回执清空待确认的投递文本，保留 ID，不自动补发。原留言仍可能在首页有效，迟到的成功回执不会生成对话。已经交给外部客户端的文本无法从服务端远程撤回。

## 隔离复验

使用已有开发环境，在仓库根目录执行。后端用临时库、模拟模型和模拟账号。浏览器脚本用 Vite 在内存构建组件和模拟接口，覆盖网页及插件的五种宽度、浅深两种主题和关键交互。脚本不连接真实 QQ，也不检验真实模型输出。

```powershell
$env:ANIMA_SCAN_DRIVES = '0'
$env:PYTHONUTF8 = '1'
.venv/Scripts/python.exe -m pytest -q tests/test_life_sharing.py tests/test_life.py tests/test_own_words.py tests/test_circle.py tests/test_outside.py tests/test_astrbot_room.py tests/test_conversation_corrections.py
Set-Location webui
node --test tests/life-share.test.mjs tests/life.test.mjs tests/astrbot.test.mjs
node node_modules/typescript/bin/tsc --noEmit -p tsconfig.json
node tests/life-smoke.cjs
```

若 Playwright 不在项目的 Node 模块路径中，将 `PLAYWRIGHT_MODULE` 指向已安装的 Playwright 包。用 `BROWSER_BIN` 指定 Chromium 或 Edge 可执行文件。设置 `LIFE_SCREENSHOTS` 可将截图写入现有目录。
