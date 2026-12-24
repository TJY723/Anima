"""Measure local chat ingestion, lookups and rollback in an isolated fictional archive.

Run with Python assertions enabled. This measures the storage service, excluding browser
startup, user interaction and model time. All clocks are wall time in milliseconds.
"""

from __future__ import annotations

import json
import statistics
import time
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Callable

import httpx

from anima import Anima
from anima.core.secrets import MemorySecretStore

BATCHES = 100
SESSIONS = 10
TURNS = 50
PREFERENCE = "我喜欢先看一个例子，再学原理。"


def offline(request: httpx.Request) -> httpx.Response:
    raise AssertionError("Model access is forbidden during the local history benchmark")


def recording(index: int, turn: int) -> dict:
    text = f"学习小组 第 {index} 天的第 {turn} 次记录 • 复习示例，约定下次继续讨论。"
    if (index, turn) == (1, 14):
        text = PREFERENCE
    return {
        "id": f"{index}-{turn}",
        "role": "assistant" if turn % 2 else "user",
        "time": 1654200900 + index * 4500 + turn,
        "content": text,
    }


def batch(number: int) -> bytes:
    sessions = [
        {"id": f"conv-{i}", "title": f"集合 {i}", "messages": [recording(i, j) for j in range(TURNS)]}
        for i in range(number * SESSIONS, (number + 1) * SESSIONS)
    ]
    return json.dumps(sessions, ensure_ascii=False).encode()


def elapsed(start: float) -> float:
    return round((time.perf_counter() - start) * 1000, 2)


def median_ms(fn: Callable, repeats: int = 4) -> float:
    samples = []
    for _ in range(repeats):
        start = time.perf_counter()
        fn()
        samples.append(elapsed(start))
    return round(statistics.median(samples), 2)


def run(folder: Path) -> dict:
    with Anima.open(folder, secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline)) as a:
        soul = a.characters.create("星舟")
        per_batch = SESSIONS * TURNS
        total = BATCHES * per_batch
        result = {"batches": BATCHES, "conversations": BATCHES * SESSIONS, "messages": total}
        started = time.perf_counter()
        for i in range(BATCHES):
            inserted = a.imports.run(
                batch(i), "chats.json", character_id=soul,
                speaker_roles={"user": "user", "assistant": "assistant"}, learn_relationship=True,
            )
            assert inserted["inserted"] == per_batch and inserted["duplicates"] == 0
            assert inserted["preference_suggestions"] == ([PREFERENCE] if i == 0 else [])
            if i == 0:
                first = inserted["import_batch_id"]
        result["generate_and_import_ms"] = elapsed(started)
        assert a.events.count() == total
        assert a.relationships.get(a.owner_id, soul)["messages"] == total // 2
        assert a.events.timeline()["total"] == result["conversations"]
        result["median_ms"] = {
            "batch_list": median_ms(a.events.list_batches),
            "timeline_first_page": median_ms(a.events.timeline),
            "phrase": median_ms(lambda: a.events.timeline(q="我喜欢先看")),
            "two_characters": median_ms(lambda: a.events.timeline(q="原理")),
        }
        [hit] = a.events.timeline(q="我喜欢先看")["items"]
        page = a.events.window(hit["id"], a.owner_id, anchor=hit["event_id"])
        assert page["events"][14]["content"] == PREFERENCE
        copy = a.imports.run(batch(0), "duplicate.json", character_id=soul)
        assert copy["duplicates"] == per_batch and not copy["inserted"] and not copy["preference_suggestions"]
        started = time.perf_counter()
        removed = a.events.revert_batch(first)
        result["revert_one_batch_ms"] = elapsed(started)
        assert removed == per_batch and a.events.count() == total - per_batch
        assert not a.events.timeline(q="我喜欢先看")["items"]
        assert a.relationships.get(a.owner_id, soul)["messages"] == (total - per_batch) // 2
        assert not a.gateway.list_egress()
        return result


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Use Python with assertions enabled.")
    with TemporaryDirectory(prefix="anima-history-") as tmp:
        print(json.dumps(run(Path(tmp)), indent=2))
