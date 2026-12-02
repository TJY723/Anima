# SillyTavern 角色卡与世界书格式（源码核实）

> 依据：SillyTavern **1.19.1**，commit `82b64a45`（2026-11-19），AGPL-3.0。只记录读源码得到的事实，行号对应该 commit。
> 规范：Character Card V2（malfoyslastname/character-card-spec-v2）、V3（kwaroran/character-card-spec-v3）。
>
> 状态：**[源码] 已核实；[已运行] 2026-12-01 在 ST 1.19.0 实测导入与触发**。

## 1. PNG 角色卡（`src/character-card-parser.js`）

- 元数据存放在 PNG `tEXt` 块，内容是 **base64 编码的 UTF-8 JSON**。
- 关键字：`chara`（V2）与 `ccv3`（V3），比较时大小写不敏感。
- **读取**：先找 `ccv3`，找不到再找 `chara`；都没有则报错。
- **写入**：先删除已有的 `chara` 和 `ccv3` 块，然后在 IEND 前插入：
  1. `chara` = 原始 JSON（ST 内部是 V2 结构，`spec: "chara_card_v2"`）；
  2. `ccv3` = 同一 JSON，把 `spec` 改为 `chara_card_v3`、`spec_version` 改为 `3.0`。

**我们的导出策略：** 同时写 `chara`（V2）和 `ccv3`（V3）两块，保证老工具与新工具都能读。不要只写 `ccv3`。

## 2. JSON 角色卡（`src/endpoints/characters.js` `importFromJson`，约 884 行）

判定顺序：
1. 有 `spec` → 视为 V2/V3：清除私有字段（`unsetPrivateFields`），从 `data.*` 读取（`readFromV2`），名字经 `sanitize`。
2. 否则有 `name` → V1 扁平结构（`description / personality / first_mes / mes_example / scenario / creator_notes / tags`…）。
3. 否则有 `char_name` → Pygmalion/Gradio 格式。

`readFromV2`（约 504 行）字段映射：`name, description, personality, scenario, first_mes, mes_example, tags` 直接来自 `data`；`talkativeness ← data.extensions.talkativeness`（缺省 0.5），`fav ← data.extensions.fav`（缺省 false）。

其他导入入口（约 1573 行）：`charx`（V3 zip 包）、`byaf`、YAML。

## 3. V2 / V3 规范字段（我们需要读写的部分）

```text
{
  spec: "chara_card_v2" | "chara_card_v3",
  spec_version: "2.0" | "3.0",
  data: {
    name, description, personality, scenario, first_mes, mes_example,
    creator_notes, system_prompt, post_history_instructions,
    alternate_greetings: string[], tags: string[], creator, character_version,
    character_book?: CharacterBook,
    extensions: Record<string, any>,          // 未知字段保留区
    // V3 新增：
    nickname?, creator_notes_multilingual?, source?: string[],
    assets?: Array<{type, uri, name, ext}>,
    group_only_greetings: string[], creation_date?, modification_date?
  }
}
```

**无损往返规则：** 导入时把所有我们不理解的 `data.*` 字段与 `data.extensions` 原样保存在角色的"外部扩展"字段里；导出时原样写回。导入的脚本、正则、`extensions` 中任何可执行内容**一律不执行**。

## 4. 世界书：两套字段，不能混用

### 4.1 角色卡内嵌 `character_book`（规范字段）

```text
{ name?, description?, scan_depth?, token_budget?, recursive_scanning?, extensions: {},
  entries: [{
    keys: string[], content: string, extensions: {}, enabled: boolean,
    insertion_order: number, case_sensitive?, name?, priority?, id?, comment?,
    selective?, secondary_keys?: string[], constant?,
    position?: "before_char" | "after_char",
    use_regex?   // V3
  }] }
```

ST 将其转换为内部条目时（`public/scripts/world-info.js` `convertCharacterBook`，约 5617 行）：
- `key ← keys`，`keysecondary ← secondary_keys`，`order ← insertion_order`，`disable ← !enabled`；
- `position ← extensions.position ?? (position === 'before_char' ? 0 : 1)`；
- ST 专有设置都从 `extensions.*` 读：`depth, probability, useProbability, selectiveLogic, group, group_override, group_weight, scan_depth, case_sensitive, match_whole_words, role, sticky, cooldown, delay, exclude_recursion, prevent_recursion, delay_until_recursion, vectorized, ignore_budget, triggers, outlet_name, automation_id, match_*`。

→ 我们生成内嵌世界书时，规范字段写顶层，ST 专有设置写 `extensions`（下划线命名）。

### 4.2 独立世界书文件（ST 原生格式）

`POST /api/worldinfo/import`（`src/endpoints/worldinfo.js` 约 99 行）只校验 JSON 顶层存在 `entries`。前端另外支持转换 NovelAI、Agnai、Risu 格式。

条目字段（`newWorldInfoEntryDefinition`，约 4082 行）及默认值：

| 字段 | 默认 | 说明 |
|---|---|---|
| `uid` | — | 整数，也是 `entries` 的键 |
| `key` / `keysecondary` | `[]` | 主/辅关键词 |
| `comment` | `""` | 标题/备注 |
| `content` | `""` | 注入内容 |
| `constant` | false | 常驻（蓝灯） |
| `selective` | true | 是否启用辅助关键词逻辑 |
| `selectiveLogic` | 0 | 0 AND_ANY，1 NOT_ALL，2 NOT_ANY，3 AND_ALL |
| `order` | 100 | 插入顺序（越大越靠近末尾/优先级见 ST 文档） |
| `position` | 0 | 0 角色定义前，1 角色定义后，2 AN 顶，3 AN 底，4 @深度，5 示例前，6 示例后，7 outlet |
| `depth` | 4 | position=4 时生效 |
| `role` | 0 | @深度注入的角色：0 system，1 user，2 assistant |
| `probability` / `useProbability` | 100 / true | 触发概率 |
| `disable` | false | |
| `ignoreBudget`, `excludeRecursion`, `preventRecursion`, `delayUntilRecursion` | false/0 | |
| `group`, `groupOverride`, `groupWeight` | "" / false / 100 | 互斥组 |
| `scanDepth`, `caseSensitive`, `matchWholeWords`, `useGroupScoring` | null | null = 跟随全局 |
| `sticky`, `cooldown`, `delay` | null | 定时效果 |
| `vectorized` | false | 交给向量检索触发 |
| `matchPersonaDescription` 等 `match*` | false | 扫描额外字段 |
| `triggers` | `[]` | 仅在指定生成类型触发 |
| `characterFilterNames/Tags/Exclude` | 不在模板中 | 角色过滤 |

## 5. 对"记忆 → 世界书"生成器的直接影响

1. 常驻条目（核心画像、锁定关系）→ `constant: true`，`position: 0 或 1`，控制数量与总 token。
2. 事件/事实条目 → 关键词触发；主关键词用实体名与别名，`keysecondary` + `selectiveLogic` 降低误触发。
3. 同一主题的多个版本用 `group` 互斥，避免新旧事实同时注入。
4. 每条 `comment` 写可读标题，并在 `extensions`（内嵌）或额外字段中带上我们的 `memory_id`，以便往返时追溯来源。
5. 公开分享模式：生成器只能读取被标记为可公开的命名空间；导出前预览逐条展示。

## 6. Phase 2 验收清单（必须在真实 ST 上做）

- [x] V2 JSON、V3 JSON、PNG（双块）导入 ST 成功，字段正确（2026-12-01，ST 1.19.0，见 [验证记录](../development/verification/2026-12-01-sillytavern.md)）。
- [~] 内嵌世界书：ST 已正确解析条目；未通过 UI 的"导入内嵌世界书"流程验证触发。
- [x] 独立世界书导入成功，常驻与关键词触发在 ST 的 WI 扫描中生效（dry-run，未做真实模型生成）。
- [ ] 从 ST 导出的卡再导入我们系统，`extensions` 无损（单元测试已覆盖我们自己的往返；尚未用 ST 导出文件测试）。

## 7. 聊天文件 `.jsonl`（2026-12-02 实测 ST 1.19.0）

- 第一行是头部：`{chat_metadata: {integrity: <uuid>, ...}, user_name: "unused", character_name: "unused"}`——新版不再在头部写真实名字，会话标题应取文件名（`角色 - 2026-12-02@00h29m03s429ms`）。
- 之后每行一条：`{name, is_user, is_system, send_date, mes, extra, swipes?, swipe_id?, swipe_info?}`。
  - `send_date` 为 ISO-8601（旧版本还有 `June 19, 2023 2:20pm` 与 `2024-07-12@01h31m37s123ms` 等格式，解析器都支持）。
  - `/sys` 产生的旁白：`name: "System"`、`extra.type: "narrator"`。
  - `is_system` 可能是 `false` 也可能是空字符串 `""`；被隐藏的消息为 `true`。
- `chat_metadata.integrity` 在同一聊天的多次保存中保持不变，可作为会话的稳定键。
