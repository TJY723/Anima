"""Import chat history files: preview → user maps speakers → ingest as one revertible batch."""

from __future__ import annotations

from typing import Any, Callable

from anima.core.db import Database, utcnow
from anima.core.errors import PolicyViolation
from anima.core.services.characters import CharacterService
from anima.core.services.events import EventIn, EventService
from anima.core.services.relationship_signals import preference_candidate
from anima.importers import ParsedFile, parse

SPEAKER_ACTIONS = ("user", "assistant", "system", "skip", "merge")
_USER_NAMES = {"我", "user", "you", "用户", "me", "human"}


def suggest_role(name: str, role_hint: str | None) -> str:
    if role_hint in ("user", "assistant", "system"):
        return role_hint
    return "user" if name.strip().lower() in _USER_NAMES else "assistant"


class ImportService:
    def __init__(self, db: Database, events: EventService, characters: CharacterService, owner_id: str,
                 *, on_ingested: Callable[[list[str]], None] | None = None) -> None:
        self.db = db
        self.events = events
        self.characters = characters
        self.owner_id = owner_id
        self._on_ingested = on_ingested

    def preview(self, data: bytes, filename: str = "", fmt: str | None = None) -> dict[str, Any]:
        pf = parse(data, filename, fmt)
        ext_ids = [m.external_id for c in pf.conversations for m in c.messages if m.external_id]
        known = 0
        platform = f"import:{pf.format}"
        for i in range(0, len(ext_ids), 500):
            chunk = ext_ids[i:i + 500]
            known += self.db.query_one(
                f"SELECT COUNT(*) FROM raw_events WHERE platform=? AND external_event_id IN ({','.join('?' * len(chunk))})",
                [platform, *chunk])[0]
        return {
            "format": pf.format,
            "filename": filename,
            "conversation_count": len(pf.conversations),
            "message_count": pf.message_count,
            "already_imported": known,
            "conversations": [
                {"key": c.key, "title": c.title, "message_count": len(c.messages),
                 "first_at": next((m.occurred_at for m in c.messages if m.occurred_at), None),
                 "last_at": next((m.occurred_at for m in reversed(c.messages) if m.occurred_at), None)}
                for c in pf.conversations[:200]
            ],
            "speakers": [
                {"name": name, **info, "suggested": suggest_role(name, info["role_hint"])}
                for name, info in sorted(pf.speakers().items(), key=lambda kv: -kv[1]["count"])
            ],
            "sample": [
                {"speaker": m.speaker, "content": m.content[:200], "occurred_at": m.occurred_at}
                for m in (pf.conversations[0].messages[:8] if pf.conversations else [])
            ],
            "warnings": pf.warnings,
        }

    def run(self, data: bytes, filename: str = "", *, fmt: str | None = None, character_id: str | None = None,
            speaker_roles: dict[str, str] | None = None, learn_relationship: bool = False) -> dict[str, Any]:
        pf = parse(data, filename, fmt)
        roles = {name: suggest_role(name, info["role_hint"]) for name, info in pf.speakers().items()}
        for name, action in (speaker_roles or {}).items():
            if action not in SPEAKER_ACTIONS:
                raise PolicyViolation(f"未知的说话人处理方式：{action}")
            roles[name] = action
        if character_id:
            self.characters.get(character_id)  # raises NotFound
        if learn_relationship:
            speakers = pf.speakers()
            if (not character_id or len(speakers) != 2 or {roles[name] for name in speakers} != {"user", "assistant"}
                    or not speaker_roles or not all(name in speaker_roles for name in speakers)):
                raise PolicyViolation("学习相处习惯前，请指定角色并确认只有你和它两位说话人。")
        with self.db.tx() as conn:
            batch_id = self.events.create_batch(pf.format, filename)
            inserted = duplicates = 0
            sessions = []
            now = utcnow()
            for conv in self._apply_roles(pf, roles):
                events = []
                for seq, (role, m) in enumerate(conv):
                    sender = self.owner_id if role == "user" else character_id if role == "assistant" else None
                    events.append(EventIn(role=role, content=m.content, occurred_at=m.occurred_at or now,
                                          external_event_id=m.external_id, sender_principal_id=sender,
                                          time_estimated=m.occurred_at is None, seq=seq))
                if not events:
                    continue
                r = self.events.ingest(f"import:{pf.format}", conv.key, events, character_id=character_id,
                                       import_batch_id=batch_id, title=conv.title,
                                       direct_soul_id=character_id if learn_relationship else None)
                inserted += r.inserted
                duplicates += r.duplicates
                sessions.append(r.session_id)
            skipped = sum(1 for c in pf.conversations for m in c.messages if roles.get(m.speaker) == "skip")
            stats = {"conversations": len(sessions), "inserted": inserted, "duplicates": duplicates,
                     "skipped": skipped, "character_id": character_id, "speaker_roles": roles,
                     "learn_relationship": learn_relationship}
            self.events.set_batch_stats(batch_id, stats)
            # Select across every new session, excluding duplicates, ignored speakers and earlier batches.
            # Keep these owner-only options out of batch history, logs and automatic memory writes.
            choices: list[str] = []
            if inserted:
                rows = conn.execute(
                    "SELECT content FROM raw_events WHERE import_batch_id=? AND role='user' "
                    "AND sender_principal_id=? AND length(content) BETWEEN 3 AND 120 "
                    "ORDER BY occurred_at DESC, rowid DESC", (batch_id, self.owner_id))
                for row in rows:
                    text = row[0].strip()
                    if text not in choices and preference_candidate(text):
                        choices.append(text)
                        if len(choices) == 3:
                            break
                rows.close()
        if inserted > 0 and sessions and self._on_ingested:
            self._on_ingested(sessions)
        return {"import_batch_id": batch_id, "format": pf.format, "session_ids": sessions,
                "warnings": pf.warnings, "preference_suggestions": choices, **stats}

    @staticmethod
    def _apply_roles(pf: ParsedFile, roles: dict[str, str]):
        """Yield per-conversation lists of (role, message), applying skip and merge."""
        for conv in pf.conversations:
            out: list[tuple[str, Any]] = []
            for m in conv.messages:
                action = roles.get(m.speaker, "assistant")
                if action == "skip":
                    continue
                if action == "merge":  # a line misread as "speaker: text" belongs to the previous message
                    if out:
                        _, prev = out[-1]
                        prev.content = f"{prev.content}\n{m.raw_prefix or m.speaker + '：'}{m.content}"
                    continue
                out.append((action, m))
            yield _Conv(conv.key, conv.title, out)


class _Conv(list):
    def __init__(self, key: str, title: str, items: list) -> None:
        super().__init__(items)
        self.key = key
        self.title = title
