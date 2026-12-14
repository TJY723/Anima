"""Owner-confirmed account links and per-soul, per-audience forms of address."""

from __future__ import annotations

import unicodedata
from typing import Any

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, NotFound, PolicyViolation
from anima.core.ids import new_id

PLATFORMS = {"qq": "qq", "wechat": "wechat", "weixin": "wechat", "微信": "wechat", "wx": "wechat"}


def _text(value: str, limit: int, *, optional: bool = False) -> str:
    clean = value.strip()
    if (not clean and not optional) or len(clean) > limit or any(unicodedata.category(c) == "Cc" for c in clean):
        raise PolicyViolation(f"请输入有效的单行文本（最多 {limit} 字）")
    return clean


def _account(platform: str, external_id: str) -> tuple[str, str]:
    key = PLATFORMS.get(platform.strip().lower())
    if not key:
        raise PolicyViolation("请选择 QQ 或微信")
    value = _text(external_id, 160)
    if any(c.isspace() for c in value):
        raise PolicyViolation("账号 ID 不能包含空白字符")
    return key, value


class PeopleService:
    def __init__(self, db: Database, owner_id: str) -> None:
        self.db = db
        self.owner_id = owner_id

    def _check_person(self, person_id: str) -> None:
        if not self.db.query_one(
            "SELECT 1 FROM principals WHERE id=? AND kind='user' AND archived_at IS NULL", (person_id,)
        ):
            raise NotFound("找不到该人物")

    def list_people(self) -> list[dict[str, Any]]:
        result = {
            r["id"]: {**dict(r), "is_owner": r["id"] == self.owner_id, "accounts": [], "addresses": []}
            for r in self.db.query(
                "SELECT id, display_name AS name FROM principals WHERE kind='user' AND archived_at IS NULL"
                " ORDER BY id=? DESC, created_at, rowid",
                (self.owner_id,),
            )
        }
        for r in self.db.query("SELECT * FROM external_identities WHERE confirmed=1 ORDER BY rowid"):
            if r["principal_id"] in result:
                result[r["principal_id"]]["accounts"].append({k: r[k] for k in ("id", "platform", "external_id")})
        for r in self.db.query("SELECT * FROM person_addresses"):
            if r["person_id"] in result:
                result[r["person_id"]]["addresses"].append(dict(r))
        return list(result.values())

    def save(self, name: str, person_id: str | None = None) -> dict[str, str]:
        name = _text(name, 80)
        with self.db.tx() as c:
            if person_id is None:
                person_id = new_id("user")
                c.execute(
                    "INSERT INTO principals(id, kind, display_name, created_at) VALUES (?, 'user', ?, ?)",
                    (person_id, name, utcnow()),
                )
            else:
                self._check_person(person_id)
                c.execute("UPDATE principals SET display_name=? WHERE id=?", (name, person_id))
        return {"id": person_id, "name": name}

    def link(self, person_id: str, platform: str, external_id: str) -> dict[str, str]:
        key, value = _account(platform, external_id)
        with self.db.tx() as c:
            self._check_person(person_id)
            old = c.execute(
                "SELECT * FROM external_identities WHERE platform=? AND external_id=?", (key, value)
            ).fetchone()
            if old and old["confirmed"]:
                if old["principal_id"] != person_id:
                    raise Conflict("这个账号已绑定其他人物，请先在原档案解绑")
                return {"id": old["id"]}
            xid = new_id("external_identity")
            c.execute(
                "INSERT INTO external_identities(id,platform,external_id,principal_id,confirmed,created_at)"
                " VALUES (?,?,?,?,1,?) ON CONFLICT(platform,external_id) DO UPDATE SET"
                " id=excluded.id, principal_id=excluded.principal_id, confirmed=1, created_at=excluded.created_at",
                (xid, key, value, person_id, utcnow()),
            )
        return {"id": xid}

    def unlink(self, person_id: str, link_id: str) -> None:
        with self.db.tx() as c:
            self._check_person(person_id)
            if not c.execute(
                "UPDATE external_identities SET confirmed=0 WHERE id=? AND principal_id=? AND confirmed=1",
                (link_id, person_id),
            ).rowcount:
                raise NotFound("账号已解绑或不属于该人物")

    def set_address(self, person_id: str, soul_id: str, names: dict[str, str]) -> dict[str, str]:
        with self.db.tx() as c:
            self._check_person(person_id)
            if not c.execute(
                "SELECT 1 FROM principals WHERE id=? AND kind IN ('character','agent','app') AND archived_at IS NULL",
                (soul_id,),
            ).fetchone():
                raise NotFound("请选择有效的角色或助手")
            fields = ("dm", "group", "public")
            values = [_text(names[k], 40, optional=True) for k in fields]
            c.execute(
                'INSERT INTO person_addresses(person_id,soul_id,dm,"group",public) VALUES (?,?,?,?,?) '
                'ON CONFLICT(person_id,soul_id) DO UPDATE SET dm=excluded.dm,"group"=excluded."group",public=excluded.public',
                (person_id, soul_id, *values),
            )
        return dict(zip(fields, values, strict=True))

    def resolve(self, platform: str, external_id: str) -> str | None:
        row = self.db.query_one(
            "SELECT p.id FROM external_identities e JOIN principals p ON p.id=e.principal_id"
            " WHERE e.platform=? AND e.external_id=? AND e.confirmed=1 AND p.kind='user' AND p.archived_at IS NULL",
            _account(platform, external_id),
        )
        return row["id"] if row else None

    def address(self, person_id: str | None, soul_id: str, audience: str) -> str:
        if audience not in ("dm", "group", "public"):
            raise PolicyViolation("未知的对话场合")
        row = self.db.query_one("SELECT * FROM person_addresses WHERE person_id=? AND soul_id=?", (person_id, soul_id))
        # No fallback to a private nickname, account ID or owner's address.
        return row[audience] if row else ""
