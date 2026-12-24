"""Formal Module Registry, Presets, and Infrastructure Guarantees.

Design invariants:
- Security & Data Sovereignty layers (``INFRASTRUCTURE_GUARANTEES``) are ALWAYS ON and
  cannot be disabled by any soul preset or user toggle.
- Cognitive & capability modules (``MODULE_SPECS``) are explicitly versioned, declare their
  dependency DAG, and support clean independent enable/disable with graceful degradation.
- Enabling a dependent module (e.g. ``will``) automatically ensures its dependencies
  (``values_self``, ``memory``); disabling a dependency cleanly cascades to its dependents.
"""

from __future__ import annotations

from typing import Any, Literal

PresetId = Literal["memory_only", "pro_assistant", "creative_lore", "full_soul", "app_backend"]

INFRASTRUCTURE_GUARANTEES: tuple[dict[str, str], ...] = (
    {
        "id": "permissions",
        "label": "权限隔离",
        "description": "每个伙伴只能读到自己的记忆，以及你允许分享的内容。",
    },
    {
        "id": "audience_gate",
        "label": "私聊保密",
        "description": "标为私密的记忆在群聊和公开场合会被直接拦下，不靠模型自觉。",
    },
    {
        "id": "data_sovereignty",
        "label": "数据留在本机",
        "description": "记忆存在这台设备的一个文件里。每次把内容发给模型都有记录。",
    },
    {
        "id": "backup_restore",
        "label": "随时带走",
        "description": "可以下载整库备份，也可以把一个伙伴存成 .anima 文件。",
    },
)

MODULE_SPECS: dict[str, dict[str, Any]] = {
    "memory": {
        "id": "memory",
        "version": 1,
        "label": "长期记忆",
        "description": "在不同应用里共用记忆，保留每次修改，随时可以查找。",
        "depends_on": [],
        "toggleable": False,
    },
    "forgetting": {
        "id": "forgetting",
        "version": 1,
        "label": "自然遗忘",
        "description": "久未提起的事慢慢变淡，深度回忆时可以重新想起。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "knowledge": {
        "id": "knowledge",
        "version": 1,
        "label": "资料库",
        "description": "聊天时可以查阅你放进资料库、并且允许 TA 看的文档。",
        "depends_on": [],
        "toggleable": True,
    },
    "persona_facets": {
        "id": "persona_facets",
        "version": 1,
        "label": "性格档案",
        "description": "保存性格、背景和说话方式，在不同应用里保持一致。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "affect": {
        "id": "affect",
        "version": 1,
        "label": "心情与关系",
        "description": "有自己的心情、亲近感和信任度，会随相处变化，也可以校准。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "values_self": {
        "id": "values_self",
        "version": 1,
        "label": "自我与原则",
        "description": "知道自己是谁，有始终坚持的原则。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "will": {
        "id": "will",
        "version": 1,
        "label": "目标与主动性",
        "description": "记得长期目标，会按你选的程度主动提起。",
        "depends_on": ["memory", "values_self"],
        "toggleable": True,
    },
    "deliberation": {
        "id": "deliberation",
        "version": 1,
        "label": "自动选择回忆方式",
        "description": "平时快速回应，遇到旧事或重要的问题自动改用深度回忆。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
}

SOUL_PRESETS: dict[str, dict[str, Any]] = {
    "memory_only": {
        "id": "memory_only",
        "label": "极简记忆",
        "tagline": "只记住偏好、备忘和资料，没有心情和性格。",
        "soul_type": "assistant",
        "default_mode": "eco",
        "will_autonomy": "passive",
        "modules": {
            "memory": True,
            "forgetting": False,
            "knowledge": True,
            "persona_facets": False,
            "affect": False,
            "values_self": False,
            "will": False,
            "deliberation": False,
        },
    },
    "pro_assistant": {
        "id": "pro_assistant",
        "label": "专业助手",
        "tagline": "记住工作习惯、原则和长期目标，适合学习、研究和开发。",
        "soul_type": "assistant",
        "default_mode": "eco",
        "auto_escalate": True,
        "will_autonomy": "suggest",
        "modules": {
            "memory": True,
            "forgetting": True,
            "knowledge": True,
            "persona_facets": False,
            "affect": False,
            "values_self": True,
            "will": True,
            "deliberation": True,
        },
    },
    "creative_lore": {
        "id": "creative_lore",
        "label": "创作角色",
        "tagline": "有完整的性格和世界设定，虚构和现实分开，适合写故事和角色扮演。",
        "soul_type": "character",
        "default_mode": "eco",
        "will_autonomy": "passive",
        "modules": {
            "memory": True,
            "forgetting": True,
            "knowledge": True,
            "persona_facets": True,
            "affect": False,
            "values_self": True,
            "will": False,
            "deliberation": False,
        },
    },
    "full_soul": {
        "id": "full_soul",
        "label": "完整灵魂",
        "tagline": "有心情、性格、原则和目标，会记得你们一起经历的事。",
        "soul_type": "character",
        "default_mode": "eco",
        "auto_escalate": True,
        "will_autonomy": "suggest",
        "modules": {
            "memory": True,
            "forgetting": True,
            "knowledge": True,
            "persona_facets": True,
            "affect": True,
            "values_self": True,
            "will": True,
            "deliberation": True,
        },
    },
    "app_backend": {
        "id": "app_backend",
        "label": "应用后端",
        "tagline": "给游戏角色、机器人或你自己的程序提供记忆。",
        "soul_type": "assistant",
        "default_mode": "eco",
        "auto_escalate": True,
        "will_autonomy": "proactive",
        "modules": {
            "memory": True,
            "forgetting": True,
            "knowledge": True,
            "persona_facets": False,
            "affect": False,
            "values_self": False,
            "will": False,
            "deliberation": True,
        },
    },
}


def default_modules_for_preset(preset: str) -> dict[str, bool]:
    p = SOUL_PRESETS.get(preset) or SOUL_PRESETS["full_soul"]
    return dict(p["modules"])


def resolve_modules(
    current: dict[str, bool] | None,
    requested: dict[str, bool] | None = None,
    *,
    preset: str = "full_soul",
) -> dict[str, bool]:
    """Resolve module toggles while guaranteeing dependency closure and core safety."""
    base = default_modules_for_preset(preset)
    if current:
        for k, v in current.items():
            if k in MODULE_SPECS:
                base[k] = bool(v)

    if requested:
        # 1. Apply explicit requests first
        for k, v in requested.items():
            if k not in MODULE_SPECS:
                continue
            if not MODULE_SPECS[k]["toggleable"]:
                base[k] = True
                continue
            base[k] = bool(v)

        # 2. If a user explicitly turned ON a module, pull in its dependencies
        changed = True
        while changed:
            changed = False
            for k, enabled in list(base.items()):
                if enabled and requested.get(k) is True:
                    for dep in MODULE_SPECS[k]["depends_on"]:
                        if not base.get(dep):
                            base[dep] = True
                            changed = True

        # 3. If a dependency was explicitly turned OFF (and dependent wasn't turned ON), cascade disable
        changed = True
        while changed:
            changed = False
            for k, enabled in list(base.items()):
                if enabled and any(not base.get(dep) for dep in MODULE_SPECS[k]["depends_on"]):
                    if requested.get(k) is True:
                        for dep in MODULE_SPECS[k]["depends_on"]:
                            base[dep] = True
                    else:
                        base[k] = False
                        changed = True

    base["memory"] = True
    return {k: bool(base.get(k, False)) for k in MODULE_SPECS}
