"""Checked full snapshots and portable, separately scoped soul templates.

Shareable templates include public memories and selected persona fields. The
owner can review the actual text and verify it has not changed before export.
"""

from __future__ import annotations

import hashlib
import io
import json
import secrets
import sqlite3
import tempfile
import threading
import zipfile
from pathlib import Path
from typing import Any, Literal

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.lock import DirectoryLock
from anima.core.modules import SOUL_PRESETS, resolve_modules
from anima.core.services import backup_io, recovery, stages
from anima.core.services.agents import AgentService
from anima.core.services.characters import CharacterService
from anima.core.services.dates import DateIn, DateService
from anima.core.services.manner import Manner, keep
from anima.core.services.memories import MemoryService
from anima.core.services.permissions import PermissionService
from anima.core.services.relationships import Correction, RelationshipService
from anima.core.services.souls import SoulService

BundleMode = Literal["private_full", "share_sanitized"]

# Decompression limits for untrusted archives (zip-bomb protection). Checked against the
# declared ``ZipInfo.file_size`` before any member is read; ``zipfile`` never yields more
# than the declared size for a member, so the declared values bound actual memory/disk use.
FULL_BACKUP_MAX_TOTAL_BYTES = 4 * 1024**3  # 4 GiB
FULL_BACKUP_MAX_MEMBER_BYTES = 4 * 1024**3  # 4 GiB
FULL_BACKUP_MAX_MEMBERS = 10_000
SOUL_BUNDLE_MAX_TOTAL_BYTES = 512 * 1024**2  # 512 MiB
SOUL_BUNDLE_MAX_MEMBER_BYTES = 512 * 1024**2  # 512 MiB
SOUL_BUNDLE_MAX_MEMBERS = 10_000


def _check_zip_limits(zf: zipfile.ZipFile, *, max_total: int, max_member: int, max_members: int, label: str) -> None:
    infos = zf.infolist()
    if len(infos) > max_members:
        raise PolicyViolation(f"{label}文件数量超出上限（{len(infos)} > {max_members}）")
    total = 0
    for info in infos:
        if info.file_size > max_member:
            raise PolicyViolation(f"{label}单个文件解压后过大：{info.filename}（{info.file_size} 字节 > {max_member}）")
        total += info.file_size
        if total > max_total:
            raise PolicyViolation(f"{label}解压后总大小超出上限（> {max_total} 字节）")


def _check_soul_limits(zf: zipfile.ZipFile) -> None:
    _check_zip_limits(zf, max_total=SOUL_BUNDLE_MAX_TOTAL_BYTES, max_member=SOUL_BUNDLE_MAX_MEMBER_BYTES,
                      max_members=SOUL_BUNDLE_MAX_MEMBERS, label=".anima 包")


def _sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _render_soul_md(soul_doc: dict[str, Any], goals: list[dict[str, Any]]) -> str:
    lines = [
        f"# {soul_doc['name']}",
        "",
        f"> Exported by Anima (`.anima` v1 · preset: `{soul_doc.get('preset', 'full_soul')}`)",
        "",
    ]
    if soul_doc.get("self_narrative"):
        lines += ["## Self Narrative", soul_doc["self_narrative"], ""]
    persona = soul_doc.get("persona") or {}
    if persona:
        lines.append("## Persona")
        for key in ("description", "personality", "speaking_style", "background", "scenario"):
            if persona.get(key):
                lines.append(f"- **{key}**: {persona[key]}")
        lines.append("")
    elif soul_doc.get("description"):
        lines += ["## Description", str(soul_doc["description"]), ""]
    values = soul_doc.get("core_values") or []
    if values:
        lines.append("## Core Values & Boundaries")
        for v in values:
            rule = v.get("rule") if isinstance(v, dict) else str(v)
            if rule:
                lines.append(f"- {rule}")
        lines.append("")
    active_goals = [g for g in goals if g.get("status") == "active"]
    if active_goals:
        lines.append("## Active Goals & Intentions")
        for g in active_goals:
            lines.append(f"- [{g.get('kind', 'goal')}] {g.get('title', '')}" + (f" — {g['detail']}" if g.get("detail") else ""))
        lines.append("")
    return "\n".join(lines).strip() + "\n"


def _render_memories_md(name: str, memories: list[dict[str, Any]]) -> str:
    lines = [f"# {name} — Memories ({len(memories)})", ""]
    for m in memories:
        tag = f"[{m.get('kind', 'fact')} · {m.get('realm', 'reality')}]"
        lines.append(f"- {tag} {m['content']}")
    return "\n".join(lines).strip() + "\n"


class ArchiveService:
    def __init__(
        self,
        data_dir: Path,
        db: Database,
        souls: SoulService,
        memories: MemoryService,
        characters: CharacterService,
        agents: AgentService,
        permissions: PermissionService,
        owner_id: str,
        global_namespace_id: str,
        instance_id: str,
    ) -> None:
        self.data_dir = Path(data_dir)
        self.db = db
        self.souls = souls
        self.memories = memories
        self.characters = characters
        self.agents = agents
        self.permissions = permissions
        self.owner_id = owner_id
        self.global_namespace_id = global_namespace_id
        self.instance_id = instance_id

    # ------------------------------------------------------------------ full instance backup & restore

    @staticmethod
    def check_backup_limits(zf: zipfile.ZipFile) -> None:
        _check_zip_limits(zf, max_total=FULL_BACKUP_MAX_TOTAL_BYTES, max_member=FULL_BACKUP_MAX_MEMBER_BYTES,
                          max_members=FULL_BACKUP_MAX_MEMBERS, label="备份包")

    def export_full_backup(self, target_path: str | Path, stop: threading.Event | None = None) -> dict[str, Any]:
        return backup_io.export_snapshot(self.data_dir, Path(target_path), self.db,
                                         check_limits=self.check_backup_limits, stop=stop)

    @staticmethod
    def prepare_restore(archive_path: Path, stage: Path, own: backup_io.Own | None = None) -> dict[str, Any]:
        if not archive_path.is_file():
            raise NotFound("未找到整库备份文件")
        try:
            with zipfile.ZipFile(archive_path, "r") as zf:
                ArchiveService.check_backup_limits(zf)
                return backup_io.prepare(zf, stage, own)
        except (zipfile.BadZipFile, sqlite3.DatabaseError, ValueError, TypeError, KeyError,
                RuntimeError, EOFError, OverflowError, RecursionError) as exc:
            raise PolicyViolation("备份文件损坏或版本不兼容，请重新导出整库备份") from exc
        except OSError as exc:
            raise PolicyViolation("无法暂存备份，请检查可用磁盘空间和目录写入权限") from exc

    def restore_full_backup(self, archive_path: str | Path, target_dir: str | Path, *, overwrite: bool = False) -> dict[str, Any]:
        target = Path(target_dir).expanduser().resolve()
        target.mkdir(parents=True, exist_ok=True)
        lock = DirectoryLock(target)
        lock.acquire()
        try:
            if not overwrite and ((target / "anima.db").exists() or (target / "files").exists()):
                raise PolicyViolation("目标目录包含数据，请选择新目录或显式确认覆盖")
            with tempfile.TemporaryDirectory(dir=target, prefix="restore-") as temp:
                stage = Path(temp) / "data"
                stage.mkdir()
                meta = self.prepare_restore(Path(archive_path).expanduser().resolve(), stage)
                recovery.queue(target, secrets.token_hex(16), stage, recovery.fingerprint(stage))
            if recovery.activate_pending(target) != "complete":
                raise PolicyViolation("未能切换备份，请检查可用磁盘空间和目录权限")
            return {**meta, "restored_to": str(target)}
        finally:
            lock.release()

    # ------------------------------------------------------------------ single-soul .anima bundle export & import

    def _collect_soul(self, soul_id: str, mode: BundleMode) -> tuple[dict, list, list, dict]:
        if mode not in ("private_full", "share_sanitized"):
            raise PolicyViolation(f"未知导出模式：{mode}")
        soul = self.souls.get_soul(soul_id, include_history=True)
        ns_ids = soul["own_namespace_ids"]
        marks = ",".join("?" * len(ns_ids))
        raw_mems = [
            dict(r)
            for r in self.db.query(
                f"SELECT * FROM memories WHERE deleted_at IS NULL AND namespace_id IN ({marks}) ORDER BY created_at",
                tuple(ns_ids),
            )
        ]

        exported_mems: list[dict[str, Any]] = []
        self_ns = soul.get("self_namespace_id")
        for m in raw_mems:
            if mode == "share_sanitized" and m.get("visibility") != "public":
                continue
            item = {
                "space": "self" if (self_ns and m["namespace_id"] == self_ns) else "own",
                "kind": m["kind"],
                "content": m["content"],
                "realm": m["realm"],
                "epistemic": m["epistemic"],
                "temporal": m["temporal"],
                "importance": float(m["importance"]),
                "stability": float(m["stability"]),
                "activation": float(m["activation"]),
                "pinned": bool(m["pinned"]),
                "visibility": m.get("visibility", "private"),
                "occurred_at": m.get("occurred_at"),
                "emotion_tag": m.get("emotion_tag") or "",
                "emotion_intensity": float(m.get("emotion_intensity") or 0.0),
                "source_platform": m.get("source_platform") or "",
                "source_channel": m.get("source_channel") or "",
            }
            if mode == "share_sanitized":
                # Do not transfer confirmation, source metadata, private timestamps
                # or how often someone revisits a particular memory.
                item = {k: item[k] for k in ("content", "space", "visibility", "temporal")}
                item["kind"] = "fact"
                item["epistemic"] = "ai_inferred"
                item["realm"] = "character_self" if item["space"] == "self" else "reality"
            else:
                item.update(valid_from=m["valid_from"], valid_to=m["valid_to"], locked=bool(m["locked"]),
                            tier=m["tier"], cues=m["cues"])
            exported_mems.append(item)

        goals = self.souls.list_goals(soul_id) if mode == "private_full" else []
        soul_doc = {
            "name": soul["name"],
            "soul_type": soul["soul_type"],
            "platform": soul["platform"],
            "category": soul["category"],
            "description": soul["description"],
            "preset": soul["preset"],
            "modules": soul["modules"],
            "default_mode": soul["default_mode"],
            "core_values": soul.get("core_values", []),
            "self_narrative": soul.get("self_narrative", ""),
            "will_autonomy": (soul.get("will") or {}).get("autonomy", "suggest"),
            "persona": soul.get("persona") if soul["soul_type"] == "character" else None,
            "affect": soul.get("affect") if mode == "private_full" else {
                "mood": "平静",
                "mood_note": "",
                "warmth": 0.55,
                "trust": 0.55,
                "impression": "",
                "locked": False,
            },
        }

        extra = {}
        if mode == "share_sanitized":
            persona = soul_doc["persona"]
            if persona is not None:
                fields = ("name", "description", "personality", "speaking_style", "background", "scenario")
                soul_doc["persona"] = {k: persona[k] for k in fields if isinstance(persona.get(k), str)}
            soul_doc["platform"] = "manual"
            soul_doc["core_values"] = [
                {"rule": str(v.get("rule", ""))} if isinstance(v, dict) else {"rule": str(v)}
                for v in soul_doc["core_values"]
            ]
        else:
            row = self.db.query_one(
                "SELECT * FROM relationship_settings WHERE person_id=? AND soul_id=?", (self.owner_id, soul_id))
            if row:
                extra["relationship"] = {
                    "voice": json.loads(row["voice_json"]), "paused": bool(row["paused"]),
                    "disposition": row["disposition"],
                    "muted": json.loads(row["muted_json"]), "impression": row["impression"], "attitude": row["attitude"],
                }
            manner = self.db.query_one("SELECT manner_json FROM soul_manner WHERE soul_id=?", (soul_id,))
            if manner:
                extra["manner"] = json.loads(manner["manner_json"])
            extra["bond"] = stages.packed(self.db, self.owner_id, soul_id)
            extra["dates"] = [{**r, "yearly": bool(r["yearly"])} for r in map(dict, self.db.query(
                "SELECT title,month,day,year,yearly,lead_days FROM soul_dates WHERE soul_id=? ORDER BY month,day,id", (soul_id,)))]
            extra["history"] = soul.get("affect_history") or []
            extra["channels"] = soul.get("channels") or []
        return soul_doc, exported_mems, goals, extra

    @staticmethod
    def _share_data(profile: dict, memories: list) -> dict:
        content = {"profile": profile, "memories": memories}
        return {**content, "fingerprint": _sha256_bytes(json.dumps(content, sort_keys=True).encode())}

    def share_preview(self, soul_id: str) -> dict:
        with self.db.tx():
            profile, memories, _, _ = self._collect_soul(soul_id, "share_sanitized")
        return self._share_data(profile, memories)

    def export_soul_bundle(self, soul_id: str, *, mode: BundleMode = "private_full", preview: str | None = None) -> bytes:
        with self.db.tx():
            soul_doc, exported_mems, goals, extra = self._collect_soul(soul_id, mode)
        if preview is not None and (
            mode != "share_sanitized" or self._share_data(soul_doc, exported_mems)["fingerprint"] != preview
        ):
            raise Conflict("分享内容有变化，请重新预览再下载")
        buf = io.BytesIO()
        checksums: dict[str, str] = {}
        with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
            def put(rel: str, raw: bytes) -> None:
                zf.writestr(rel, raw)
                checksums[rel] = _sha256_bytes(raw)

            put("soul.json", json.dumps(soul_doc, ensure_ascii=False, indent=2).encode("utf-8"))
            put("memories.jsonl", ("\n".join(json.dumps(x, ensure_ascii=False) for x in exported_mems) + ("\n" if exported_mems else "")).encode("utf-8"))
            put("will.json", json.dumps({"autonomy": soul_doc["will_autonomy"], "goals": goals}, ensure_ascii=False, indent=2).encode("utf-8"))
            if mode == "private_full":
                if "relationship" in extra:
                    put("relationship.json", json.dumps(extra["relationship"], ensure_ascii=False).encode())
                if "manner" in extra:
                    put("manner.json", json.dumps(extra["manner"], ensure_ascii=False, indent=2).encode())
                put("bond.json", json.dumps(extra["bond"], ensure_ascii=False, indent=2).encode())
                hist = extra["history"]
                put("affect_history.jsonl", ("\n".join(json.dumps(x, ensure_ascii=False) for x in hist) + ("\n" if hist else "")).encode("utf-8"))
                put("dates.json", json.dumps(extra["dates"], ensure_ascii=False, indent=2).encode())
                put("channels.json", json.dumps(extra["channels"], ensure_ascii=False, indent=2).encode("utf-8"))
            put("readable/SOUL.md", _render_soul_md(soul_doc, goals).encode("utf-8"))
            put("readable/MEMORIES.md", _render_memories_md(soul_doc["name"], exported_mems).encode("utf-8"))

            manifest = {
                "format_version": "1.0",
                "kind": "soul_bundle",
                "mode": mode,
                **({"soul_id": soul_id} if mode == "private_full" else {}),
                "soul_name": soul_doc["name"],
                "soul_type": soul_doc["soul_type"],
                "preset": soul_doc["preset"],
                "modules": soul_doc["modules"],
                "memory_count": len(exported_mems),
                "goal_count": len(goals),
                "created_at": utcnow(),
                "checksums": checksums,
            }
            zf.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8"))
            _check_soul_limits(zf)

        return buf.getvalue()

    def import_soul_bundle(self, data: bytes, *, rename_to: str | None = None) -> dict[str, Any]:
        try:
            contents = self._read_bundle(data)
            with self.db.tx():
                return self._apply_bundle(*contents, rename_to=rename_to)
        except (ValueError, TypeError, AttributeError, KeyError, OverflowError, RecursionError, EOFError,
                RuntimeError, zipfile.BadZipFile, sqlite3.IntegrityError) as exc:
            raise PolicyViolation("档案包损坏或字段格式不正确，已取消导入") from exc

    @staticmethod
    def _read_bundle(data: bytes) -> tuple:
        try:
            zf = zipfile.ZipFile(io.BytesIO(data), "r")
        except zipfile.BadZipFile as exc:
            raise PolicyViolation("上传的文件不是有效的 .anima 压缩包") from exc

        with zf:
            _check_soul_limits(zf)
            try:
                manifest = json.loads(zf.read("manifest.json").decode("utf-8"))
            except Exception as exc:
                raise PolicyViolation(".anima 包缺少 manifest.json") from exc
            if (not isinstance(manifest, dict) or manifest.get("kind") != "soul_bundle"
                    or manifest.get("format_version") != "1.0"
                    or manifest.get("mode") not in ("private_full", "share_sanitized")):
                raise PolicyViolation("不是兼容的单灵魂 .anima 档案包")
            names = zf.namelist()
            checks = manifest.get("checksums")
            if not isinstance(checks, dict) or not {"soul.json", "memories.jsonl"} <= checks.keys():
                raise PolicyViolation("档案包缺少数据或校验信息")
            if checks.keys() - set(names):
                raise PolicyViolation(".anima 包文件缺失")
            if len(set(names)) != len(names) or set(names) != {*checks, "manifest.json"} or "manifest.json" in checks:
                raise PolicyViolation("档案包包含重复条目或未校验的内容")
            for rel, expected in checks.items():
                try:
                    raw = zf.read(rel)
                except KeyError as exc:
                    raise PolicyViolation(f".anima 包文件缺失：{rel}") from exc
                if _sha256_bytes(raw) != expected:
                    raise PolicyViolation(f".anima 包校验失败（SHA-256 不匹配）：{rel}")

            soul_doc = json.loads(zf.read("soul.json").decode("utf-8"))
            mem_lines = [ln for ln in zf.read("memories.jsonl").decode("utf-8").splitlines() if ln.strip()]
            mem_items = [json.loads(ln) for ln in mem_lines]
            will_doc = json.loads(zf.read("will.json").decode("utf-8")) if "will.json" in zf.namelist() else {}
            channels = json.loads(zf.read("channels.json").decode("utf-8")) if "channels.json" in zf.namelist() else []

            relation = json.loads(zf.read("relationship.json")) if "relationship.json" in checks else None
            days = json.loads(zf.read("dates.json")) if "dates.json" in checks else []
            manner = json.loads(zf.read("manner.json")) if "manner.json" in checks else None
            bond = json.loads(zf.read("bond.json")) if "bond.json" in checks else None
            if manifest["mode"] == "share_sanitized":
                if channels or relation or days or manner or bond:
                    raise PolicyViolation("分享包不可导入私人关系、日期或渠道")
                # Older templates could include private goals. Do not reactivate them.
                will_doc = {"goals": []}
            if manifest.get("memory_count") != len(mem_items) or soul_doc.get("soul_type") not in ("character", "assistant"):
                raise PolicyViolation("档案包的角色类型或记忆数量与清单不符")
        return manifest, soul_doc, mem_items, will_doc, channels, relation, days, manner, bond

    def _apply_bundle(self, manifest: dict, soul_doc: dict, mem_items: list, will_doc: dict, channels: list,
                      relation: dict | None, days: list, manner: dict | None = None,
                      bond: dict | None = None, *, rename_to: str | None) -> dict[str, Any]:
        desired_name = (rename_to or soul_doc.get("name") or "导入灵魂").strip()
        if not desired_name or len(desired_name) > 100 or "\x00" in desired_name:
            raise PolicyViolation("请提供 1 到 100 个字符的角色名称")
        existing_names = {
            r["display_name"] for r in self.db.query("SELECT display_name FROM principals WHERE archived_at IS NULL")
        }
        final_name = desired_name
        idx = 2
        while final_name in existing_names:
            final_name = f"{desired_name} ({idx})"
            idx += 1

        soul_type = soul_doc.get("soul_type") or "character"
        if soul_type == "character":
            persona = dict(soul_doc.get("persona") or {})
            persona["name"] = final_name
            new_id = self.characters.create(final_name, persona=persona, share_global=False, author="import")
            ch = self.characters.get(new_id)
            own_ns = ch["character_namespace_id"]
            self_ns = ch["self_namespace_id"]
        else:
            slug_base = "".join(ch if ch.isalnum() else "-" for ch in final_name.lower()).strip("-") or "soul"
            slug = slug_base
            n = 2
            while self.db.query_one("SELECT 1 FROM agents WHERE slug=?", (slug,)):
                slug = f"{slug_base}-{n}"
                n += 1
            ag = self.agents.create(
                final_name,
                slug=slug,
                platform=soul_doc.get("platform") or "mcp",
                category=soul_doc.get("category") or "agent",
                description=soul_doc.get("description") or "",
                share_global=False,
            )
            new_id = ag["id"]
            own_ns = ag["namespace_id"]
            self_ns = ag["namespace_id"]

        preset = soul_doc.get("preset") or ("full_soul" if soul_type == "character" else "pro_assistant")
        if preset not in SOUL_PRESETS:
            preset = "full_soul"
        modules = resolve_modules(None, soul_doc.get("modules"), preset=preset)
        self.souls.update_modules(new_id, preset=preset, modules=modules)
        self.souls.update_soul_settings(new_id, default_mode=soul_doc.get("default_mode") or "eco")
        self.souls.update_values_and_self(
            new_id,
            core_values=soul_doc.get("core_values") or [],
            self_narrative=soul_doc.get("self_narrative") or "",
        )
        autonomy = will_doc.get("autonomy") or soul_doc.get("will_autonomy") or "suggest"
        if autonomy in ("passive", "suggest", "proactive"):
            self.souls.set_will_autonomy(new_id, autonomy)

        aff = soul_doc.get("affect") or {}
        if aff:
            self.souls.update_affect(
                new_id,
                mood=aff.get("mood"),
                mood_note=aff.get("mood_note"),
                warmth=aff.get("warmth"),
                trust=aff.get("trust"),
                impression=aff.get("impression"),
                locked=bool(aff.get("locked", False)),
                author="system",
                reason="从 .anima 灵魂包导入",
            )

        if relation is not None:
            change = Correction(revision=0, **relation)
            if change.source_id or change.reading:
                raise PolicyViolation("档案包不得引用本地消息")
            RelationshipService(self.db).edit(self.owner_id, new_id, change)
        if manner is not None:
            keep(self.db, new_id, Manner.model_validate(manner))
        if bond is not None:
            stages.keep(self.db, new_id, stages.Kept.model_validate(bond))

        imported_mems = 0
        for item in mem_items:
            ns = self_ns if item.get("space") == "self" else own_ns
            if ns == own_ns and item.get("realm") in ("character_self",):
                ns = self_ns
            shared = manifest["mode"] == "share_sanitized"
            mid = self.memories.add(
                self.owner_id,
                ns,
                item["content"],
                kind=item.get("kind") or "fact",
                realm=item.get("realm") or ("character_self" if ns == self_ns and soul_type == "character" else "reality"),
                epistemic="ai_inferred" if shared else item.get("epistemic") or "user_stated",
                temporal=item.get("temporal") or "timeless",
                importance=float(item.get("importance", 0.5)),
                stability=float(item.get("stability", 0.5)),
                activation=float(item.get("activation", 1.0)),
                pinned=not shared and bool(item.get("pinned", False)),
                tier=None if shared else item.get("tier"), cues="" if shared else item.get("cues") or "",
                valid_from=item.get("valid_from"), valid_to=item.get("valid_to"),
                visibility=item.get("visibility") or "private",
                occurred_at=item.get("occurred_at"),
                emotion_tag=item.get("emotion_tag") or "",
                emotion_intensity=float(item.get("emotion_intensity") or 0.0),
                source_platform=item.get("source_platform") or "",
                source_channel=item.get("source_channel") or "",
                reason="导入 .anima 灵魂包",
            )
            if not shared and item.get("locked"):
                self.memories.set_locked(self.owner_id, mid, True)
            imported_mems += 1

        dates = DateService(self.db, self.permissions, self.owner_id, self.global_namespace_id)
        for item in days:
            dates.add(new_id, DateIn.model_validate(item))

        imported_goals = 0
        for g in will_doc.get("goals") or []:
            if g.get("title"):
                goal = self.souls.create_goal(
                    new_id,
                    kind=g.get("kind") or "goal",
                    title=g["title"],
                    detail=g.get("detail") or "",
                    priority=float(g.get("priority") or 0.6),
                    autonomy_hint=g.get("autonomy_hint") or "suggest",
                    locked=bool(g.get("locked", False)),
                )
                if g.get("status", "active") != "active":
                    self.souls.update_goal(new_id, goal["id"], status=g["status"])
                imported_goals += 1

        skipped_channels = 0
        for ch_item in channels:
            if ch_item.get("platform") and ch_item.get("channel_key"):
                existing = self.souls.resolve_channel(ch_item["platform"], ch_item["channel_key"])
                if existing and existing != new_id:
                    skipped_channels += 1
                    continue
                self.souls.bind_channel(
                    new_id,
                    ch_item["platform"],
                    ch_item["channel_key"],
                    ch_item.get("label") or "",
                    audience=ch_item.get("audience") or "dm",
                )

        return {
            "soul_id": new_id,
            "name": final_name,
            "soul_type": soul_type,
            "preset": preset,
            "mode": manifest.get("mode", "private_full"),
            "imported_memories": imported_mems,
            "imported_goals": imported_goals,
            "skipped_channels": skipped_channels,
        }
