"""Prefixed, time-sortable identifiers (ULID-style, Crockford base32).

IDs are globally unique strings so that archives can move between instances
(local <-> server <-> AstrBot-embedded) without key collisions.
"""

from __future__ import annotations

import os
import threading
import time

_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_lock = threading.Lock()
_last_ms = 0
_last_rand = 0


def _encode(value: int, length: int) -> str:
    chars = []
    for _ in range(length):
        chars.append(_ALPHABET[value & 31])
        value >>= 5
    return "".join(reversed(chars))


def ulid() -> str:
    """Monotonic ULID: 48-bit ms timestamp + 80-bit randomness."""
    global _last_ms, _last_rand
    with _lock:
        ms = int(time.time() * 1000)
        if ms == _last_ms:
            _last_rand = (_last_rand + 1) & ((1 << 80) - 1)
        else:
            _last_ms = ms
            _last_rand = int.from_bytes(os.urandom(10), "big")
        return _encode(ms, 10) + _encode(_last_rand, 16)


PREFIXES = {
    "user": "usr",
    "character": "chr",
    "app": "app",
    "agent": "agt",
    "namespace": "nsp",
    "grant": "grt",
    "story": "sty",
    "scene": "scn",
    "world_memory": "wmm",
    "table": "tbl",
    "table_line": "tln",
    "persona_version": "psv",
    "session": "ses",
    "event": "evt",
    "import_batch": "imp",
    "memory": "mem",
    "memory_version": "mev",
    "external_identity": "xid",
    "job": "job",
    "change_set": "chg",
    "access": "acc",
    "egress": "egr",
    "file": "fil",
    "picture": "pic",
    "sticker": "stk",
    "sticker_line": "stl",
    "reminder": "rmd",
    "reminder_call": "rmc",
    "document": "doc",
    "document_version": "dcv",
    "collection": "col",
    "chunk": "chk",
    "token": "tok",
    "provider": "prv",
    "candidate": "cnd",
    "change_item": "chi",
    "channel": "chn",
    "affect": "aff",
    "goal": "gol",
    "task": "tsk",
    "date": "dat",
    "journal": "jrn",
    "care": "car",
    "person_note": "pnt",
}


def new_id(kind: str) -> str:
    return f"{PREFIXES[kind]}_{ulid()}"
