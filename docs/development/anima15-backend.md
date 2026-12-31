# Anima 1.5 首批后端对接说明

适用于 C0、C1、C2。基线为 `18fcfd8`，首批后端分支为 `feat/anima-1.5-backend`。1.5.1 已整合网页与项目交接，仍应通过服务端返回的能力字段判断功能。本文描述接口及集成注意事项。

[虚构请求与响应](../../tests/fixtures/anima15/continuity.json) · [旧插件配对与流式用例](../../tests/test_anima15_contract.py) · [验收记录](verification/1.5-backend.md)

## 先跑通一段对话

选用虚构伙伴「潮汐」。用已有管理会话和请求封装访问 `/api`。示例里的 ID、版本与时间都需要用响应值替换，测试脚本不会连接真实平台或模型。

1. 获取 `GET /api/astrbot/links`。选已配对且能唯一识别本人的 QQ 连接，确认 `can_handoff` 为真、`handoff` 为假、方向包含两端。用样例 `enable` 开启。
2. 用 `web_request` 保存「给摄影展想三个选题」，模型桩依次返回「渡轮上的人」「雨后橱窗」「街角旧书店」。QQ 问「就第二个，继续」，宿主收到的临时提示只含第二项。
3. QQ 端保存 `qq_request` 与 `qq_reply` 的构图列表。网页发送 `resume_request`「接着 QQ 的构图方案，选第三个」，这一轮的提示只含「低机位」。收到终帧后显示「接着 QQ 的话题」。
4. 用户再说「改成第二个」。本轮选中「俯拍」。打开上句的依据时带上该句的 `answer_id`，仍可看到当时用的「低机位」。点击清除后两处都不能再取到这组临时内容，已保存的对话保留。
5. 用户说「我周三去摄影展」，下一轮说「改到周五」。如果指向明确，服务端返回待确认更正。追问现在的安排应答周五，追问原定时间可答周三。正式确认、放弃更正与调整独立提醒分开操作。

## 连接和权限

每个实例、每个伙伴最多同时选择一个 QQ 连接。新建与旧库升级都默认关闭。只支持该伙伴网页私聊与明确配对的本人 QQ 私聊。账号名称相同、朋友账号、群聊、跨伙伴、通用 MCP、公开预演和独立试用都拿不到这层临时线索。连接可以同时绑定朋友，但只能有一个已确认的本人 QQ 身份。无法唯一确定时保持关闭。

| 既有模式 | 允许的 `handoff_directions` | 生效点 |
| --- | --- | --- |
| `recall` | `web_to_qq` | QQ 宿主请求背景时可得到网页选项，不能写入 QQ 对话 |
| `capture` | `qq_to_web` | 已保存的 QQ 问答可供网页续聊，插件不能读取网页线索 |
| `both` | `web_to_qq` 和 `qq_to_web` | 两个方向分别校验 |
| 无授权或授权已失效 | 无有效方向 | 普通记忆仍遵循原权限 |

`GET /api/astrbot/links` 返回原数组。`can_handoff` 表示连接具备条件，`handoff` 表示当前开启，`handoff_directions` 表示开启后可用方向。标签要同时考虑开关和能力。旧服务缺少字段时隐藏新入口。试用环境不发起连接操作。

`PATCH /api/astrbot/links/{token_id}` 一次只需提交本次修改的设置。路径用列表中的 `token_id`，不使用密钥。开启示例如下。

```json
{"handoff":true,"expected_handoff_revision":0}
```

响应为完整连接列表。同一伙伴的所有连接共用 `handoff_revision`，切换目标只需对新连接提交一次开启，旧目标和旧片段随之失效。关闭传 `false` 和最新版本。旧客户端只提交 `room`、`deliver` 时保留续聊开关。主动发送、管理页面、记忆读取和记录各自授权，开启续聊不会额外放开这些能力。

| 返回值 | 客户端处理 |
| --- | --- |
| `403 PermissionDenied` | 保持原设置，提示检查本人绑定、配对、伙伴与权限。插件凭据不能调用管理接口 |
| `409 Conflict` | 重新读取版本，保留本地草稿，交给用户核对。避免自动重放到另一目标 |
| `422` | 开关与版本须成对提交，布尔值和非负整数须类型正确 |
| `404 NotFound` | 线索已过期、清除、无权访问或不属于该答复。清空详情，禁止回退到不带答复 ID 的整组查询 |
| `204` | 清除成功，重复删除同样返回空响应 |

## 线索列表、逐句依据和断线恢复

| 管理端入口 | 用途 |
| --- | --- |
| `GET /api/souls/{sid}/continuity` | 返回倒序摘要数组。每条含 `item_id`、`title`、`source`、`created_at`、`expires_at`、`revision`。`source` 为 `qq` 或 `webui`，时间为 UTC |
| `GET /api/souls/{sid}/continuity/{item_id}` | 查看当前整组的 `options` 与 `selected`。位置从 1 开始，未决定时为 `null` |
| `GET /api/souls/{sid}/continuity/{item_id}?answer_id={answer_id}` | 查看该回复当时使用的选项和决定。返回的序号保留原值，询问「第二个怎么样」不构成选择。对应样例 `answer_detail` |
| `DELETE /api/souls/{sid}/continuity/{item_id}` | 幂等清除一组。用户要关掉全部时关闭当前目标 |
| `GET /api/souls/{sid}/conversation?audience=dm` | 只有仍有效且确实使用过续聊的助手行带 `line.continuity`。用 `line.id` 查这句的临时依据 |

`POST /api/souls/{sid}/simulate` 返回整轮对象。`POST /api/souls/{sid}/simulate/stream` 保持原逐行 JSON 协议，取最后一帧的 `done`。续聊、事实核对、纠错都以最终对象为准。普通对话可以逐片展示。待核实的回答会延迟给出文字，不要用旧草稿填补等待时间。只对最终的 `reply` 发起朗读。

```json
{"done":{"reply":"行，换到低机位。","saved":{"mine":"evt_demo_user","answer":"evt_demo_reply"},"continuity":{"used":true,"source":"qq","item_id":"demo-qq-item","expires_at":"2026-12-20T12:00:00Z"},"evidence_check":{"level":null,"result":"unchecked","checked_final":false,"review":"not_run"}}}
```

上例仅列出相关字段。第一次显示时用 `done.saved.answer` 查详情。只有 `continuity.used` 为真时才显示来源。重试使用原 `turn`、场合和原文，已成功的回答不会重复保存或再次应用其决定。`turn` 长度为 8 至 64 个字母、数字、下划线或短横线。换说法仅允许最近一轮，发送 `again:true`。停止沿用 `POST /api/souls/{sid}/conversation/stop`。旧客户端回传的已保存历史在服务端按伙伴、场合、讲述者和顺序匹配，已撤回或无法确认的行不会作为本次对话的证据。

每组最多保留最近 40 个网页使用关联，只在内存中记录事件 ID 和选项位置。标签缺失时仍显示普通历史。端上不要把线索和预览写入本地持久存储、诊断或埋点。清除、到期、撤权、切换伙伴与锁定后丢弃打开的详情。

### 生效和失效

- 在真实私聊且成功保存完整文本问答后生成线索。网页请求需要 `use_llm:true` 和 `commit_turn:true`。未保存、试说、想象场景、账号预览、图片轮次、诊断输出、被停止的生成和未完成的写入都不能产生线索。
- 只保留有边界、连续编号的 2 至 6 个短标签，每项最多 48 字符。先检查整轮，再提取候选。跳号、日期、报价、版本号、过长列表、凭据、代码、受限来源等直接放弃。候选只用于聊天，编号不能授权外部操作。
- 先看本端是否已有选项。「接着 QQ 的构图」才明确限定来源。同样合理的两组或越界编号只提供澄清提示。「这个话题到这里」结束当前话题。
- 每个方向最多 3 组，实例最多 256 组。有效期为提交后 2 小时，到时即失效，读取和重复回调不延长。重启丢弃全部临时内容。关闭、换目标、解绑、撤权、撤回原话、相关记忆改版后重新校验。重新绑定不能取回旧线索。
- QQ 沿用 `POST /api/v1/astrbot/recall` 和 `…/capture`。提示放在 `context` 内，最多 480 字符，计入总上限 3,000，预算不够整段放弃。`capture` 仍返回 `inserted` 和 `duplicates`。不需要上传额外历史。网页侧计入原提示预算。原聊天按正常保存规则处理，清掉线索不会抹掉已发送或已保存的原话。
- 续聊和普通暗号匹配不增加模型请求。开启后，选中的最小背景会进入相应宿主或所配置的对话模型，可能增加输入用量。外部宿主决定最终回复，服务端无法撤回已交给宿主或模型的内容。

## 暗号和说话方式

使用 `GET /api/souls/{sid}/manner` 读取 `manner`、`revision`、`sign_modes` 和 `sign_idle_seconds`。`PUT` 仍提交整份 `manner` 与读到的 `revision`。请合并原表单其余字段再保存。旧服务缺少 `sign_modes` 时，`signs` 只提交 `you`、`ta`。旧客户端在新服务上编辑同名暗号且省略扩展字段时，服务端保留已设置的模式。

| `match` | 适用场景 |
| --- | --- |
| `direct` | 默认。直接呼唤「小狗，过来」或明确要求进入。普通描述「今天看到一只小狗」、举例、讨论规则和反问不启动 |
| `exact` | 只匹配完整暗号。比较前规范化全半角、大小写、首尾空白，先隔离引文 |
| `contains` | 允许引文外的普通提及也触发。明确拒绝、退出和工作场景仍有优先级 |

`until_exit` 默认 `false`。选中后，状态仅在本实例同一伙伴的本人网页私聊内持续，保存成功才延续。空闲 900 秒、显式退出、停止、转入工作或严肃求助时结束。试说、群聊、其他伙伴与另一端不继承。外部宿主只有单轮匹配。旧客户端重放已保存轮次不会重开状态。

## 事实核对与回执

最终对象的 `evidence_check` 给出本轮核对范围。缺失时按旧服务处理。不要把候选检索列表当作这句回答实际引用的依据。

| 字段 | 含义 |
| --- | --- |
| `level` | `none` 无可用依据，`vague` 指代不明，`faint` 信息有限，`clear` 有直接依据，`known` 询问是否认得，`null` 普通对话 |
| `result` | `supported` 本地检查通过，`partial` 保留有依据的一部分，`clarify` 请用户澄清，`fallback` 改用保守回答，`unchecked` 本轮未作最终核对 |
| `checked_final` | 是否已核对最终显示文本。为真也不等于外部事实已经证实 |
| `review` | `not_run` 没有进入追加复核，`local_only` 已禁用追加复核，`not_needed` 本机已能判断，`completed` 收到复核回答，`failed` 复核失败或没有可用文字 |

例如，仅有「我们见过一面」时，模型若自行补出地点，最终可以只答「只记得我们见过一面，在哪儿我想不起来了。」知道猫名是「年糕」但不知相遇经过时，可以只答「叫年糕。」若有两个同样合理的名字，先问是哪一只。

- `review_memory:false` 只关额外的事实复核请求。`manner.mend=off` 还会停用语气改写。本地检查继续工作。启用复核时最多增加一次 `soul_evidence` 调用，返回后仍需本地检查。`soul_playground` 为主对话，`soul_rewrite` 为用户单独启用的语气改写。耗用查原调用日志，失败可能也产生费用。
- `receipt.memories` 来自实际发给主对话模型的记忆引用。`corrected:true` 提示该依据的版本已变化或存在待核对的更正。被删或失去权限的记忆只计入 `gone`。旧回执缺少范围信息且轮次不唯一时不猜归属。临时线索走单独的 `continuity`，不写进模型调用日志。
- 核对采用本机规则，侧重明确姓名、人物关系、日期、数量、地点、否定和已发生与计划中的区别。材料不足或来源已撤回时优先澄清。复杂转述、方言、长距离指代与罕见改写仍可能误判。外部 QQ 宿主仅接收提示，输出不受本服务控制。

## 纠正和撤销

**只略过一条来源**。仅对带 `receipt.can_retry_without: true` 的最新已保存文字私聊开放。向 `POST /api/souls/{sid}/simulate` 或 `/simulate/stream` 发送同一轮的原问题及下列字段。示例中的三个 ID 需取自同一回执及对应的已保存回答。

```json
{
  "message": "聊聊摄影展",
  "audience": "dm",
  "turn": "demo-web-0003",
  "use_llm": true,
  "commit_turn": true,
  "again": true,
  "retry_without": { "answer_id": "evt_example", "memory_id": "mem_example" }
}
```

该次重答只从原回执中其余仍有权限的记忆取材。空集合保持为空。原问题、伙伴设定与表达习惯仍生效。不会追加旧回答、历史对话、个人摘要、知识库或跨端线索。独立记录中可能存在相同事实。成功后绑定新的依据，失败保留原回答。无效场景返回 422，旧回答、无关来源或授权变化在普通接口返回 409。流式接口开始后，业务错误以错误帧返回。遇到冲突须重新读取，客户端不应自动再调模型。旧服务可能忽略未知字段，因此不得在缺少能力标志时显示该操作。

**直接编辑记忆**。用 `GET /api/memories/{mid}` 读当前版本，`PATCH /api/memories/{mid}` 发送 `memory_edit`。成功后采用响应中的新 `revision`。原句不变，回执标记依据已更正。撤销是新一次编辑，按 `undo_edit` 格式把改前值与**最新版本**提交到 `POST /api/memories/edits`。遇到 409 要保留用户输入，加载最新值供核对。批量更新有冲突时不能部分写入。

**对话中改口**。仅在同一已保存私聊内，15 分钟内直接回复上一轮、能定位到一项本人计划时才提议更正。支持「改到周五」「不是星期三，是周五」和「我没说过要去」等明确短句。两个计划、旧星期不一致、转述、试说和停止均不自动确认。当前支持星期表达，不覆盖所有日历格式。

1. 终帧若含 `correction`，显示待核实。`memory_id` 为 `null` 表示计划还只有本人原话，尚未整理成长记忆。两句原话共同作为依据。`disputed:true` 表示否认，暂停使用旧依据和依赖它的待发送关怀。已发送的历史原样保留。
2. 用 `GET /api/dreaming/candidates?status=pending` 按 `candidate_id` 找到候选。待确认期间，当前私聊按更正理解安排，询问「原定」时才查同一事项的原日期。整条候选不得作为其他连接的新长期记忆使用。
3. 用户确认后 `POST /api/dreaming/candidates/{cid}/accept`。有原记忆时按 `approve_change` 提交 `{"supersede_conflict":true}`，旧版标为过期，返回新记忆。只有原话时提交 `{}`。原记忆被锁定、已编辑、已撤回或候选已被处理时，重新读取并核对。放弃候选用 `POST /api/dreaming/candidates/{cid}/reject`。已经确认的内容按当前有效记忆走显式编辑流程。
4. 更正和直接编辑返回的 `affected_reminders` 是按文字保守匹配的待办提醒列表。空数组表示没有匹配。**不会自动改提醒**。用户要同步改动时，先读取 `GET /api/souls/{sid}/reminders`，再单独确认并调用现有 `PATCH /api/souls/{sid}/reminders/{rid}`。

## 集成注意事项

- 这条分支基于 `18fcfd8`，没有合并主工作区的在途修改。合并时优先核对 `instance.py`、`talk.py`、服务路由与前端回执类型，保留双方各自的变更。本批沿用现有 `settings`、`memory_candidates`、`change_sets` 和事件引用，未新增 SQL 迁移号。
- 续聊目标以 `continuity.handoff.<sid>` 记录授权关系的内部 ID、模式与修订号。不会存入令牌明文。暗号扩展字段以带版本的 `interaction.signs.<sid>` 保存，兼容旧版严格读取。跨进程不共享临时状态。恢复备份后重新配对并显式开启。
- 整合版本另有 `0044_task_via.sql` 给项目任务记录来源，与续聊授权分开。用 `scripts/verify_continuity_upgrade.py` 可在临时库重放升级和回退。浏览器联调见[复验步骤](../../scripts/release/README.md#continuity)。真实 QQ、真实模型与人工可用性测试仍需另做联调。
