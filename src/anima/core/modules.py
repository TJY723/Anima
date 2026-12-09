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
        "description": "不同灵魂与命名空间默认物理隔离，所有读取必经 SQL 层授权过滤。",
    },
    {
        "id": "audience_gate",
        "label": "受众隐私闸门",
        "description": "群聊与公开场合自动屏蔽情境私密（private）记忆，不靠大模型自觉保密。",
    },
    {
        "id": "data_sovereignty",
        "label": "数据主权与审计",
        "description": "SQLite 单文件真源、系统凭据库密钥与完整出站日志（egress_log）。",
    },
    {
        "id": "backup_restore",
        "label": "备份恢复与迁移",
        "description": "在线一致性整库备份、SHA-256 校验恢复与开放 .anima 灵魂包导入导出。",
    },
)

MODULE_SPECS: dict[str, dict[str, Any]] = {
    "memory": {
        "id": "memory",
        "version": 1,
        "label": "长期记忆",
        "description": "跨群/跨平台记忆保存、三轴事实状态、版本历史与快速检索。",
        "depends_on": [],
        "toggleable": False,
    },
    "forgetting": {
        "id": "forgetting",
        "version": 1,
        "label": "自然遗忘与唤醒",
        "description": "按重要度与时间衰减记忆清晰度（铭刻/鲜活/淡化/沉睡），支持深度检索重新唤醒。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "knowledge": {
        "id": "knowledge",
        "version": 1,
        "label": "知识库资料馆",
        "description": "文档去重存储、Markdown 分块、文集授权与混合语义检索。",
        "depends_on": [],
        "toggleable": True,
    },
    "persona_facets": {
        "id": "persona_facets",
        "version": 1,
        "label": "人格档案与一体多面",
        "description": "版本化人格设定与场景侧面，保持跨平台一致的身份底色。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "affect": {
        "id": "affect",
        "version": 1,
        "label": "情感与关系温度",
        "description": "独立追踪该灵魂此刻的心境、亲近/信任度与「TA 眼中的你」，可锁定与回退。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "values_self": {
        "id": "values_self",
        "version": 1,
        "label": "价值观与自我认知",
        "description": "定义灵魂坚持的原则底线与自我叙事，形成稳定判断基准。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
    "will": {
        "id": "will",
        "version": 1,
        "label": "意志与长期目标（Will）",
        "description": "维护长期目标、主动意图与自发偏好形成，支持被动/建议/主动三档自主度。",
        "depends_on": ["memory", "values_self"],
        "toggleable": True,
    },
    "deliberation": {
        "id": "deliberation",
        "version": 1,
        "label": "混合判断与自动双模",
        "description": "自动识别沉睡回溯与关键场景，在「节能快回」与「深度思考」间智能切换。",
        "depends_on": ["memory"],
        "toggleable": True,
    },
}

SOUL_PRESETS: dict[str, dict[str, Any]] = {
    "memory_only": {
        "id": "memory_only",
        "label": "极简个人记忆",
        "tagline": "只记住偏好、备忘与资料，界面极简无打扰，适合普通用户与日常笔记。",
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
        "label": "专业协作助手",
        "tagline": "偏重开发/研究习惯、技术知识库、工程原则与长期目标，兼顾节能与深度。",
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
        "label": "创作与世界观角色",
        "tagline": "专注人格档案、虚构/现实严格隔离与知识设定集，方便导出酒馆卡与世界书。",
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
        "label": "完整数字灵魂",
        "tagline": "记忆、遗忘唤醒、情感温度、价值观、意志目标与智能判断全部就位，跨群延续。",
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
        "label": "第三方应用底座",
        "tagline": "为游戏 NPC、Bot 框架或自研 Agent 提供受控记忆、知识与自动双模能力。",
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
