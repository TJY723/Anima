"""Offline, paired handoff latency on equal fresh databases. No account or provider is contacted."""

from __future__ import annotations

import argparse
import hmac
import json
import math
import platform
import statistics
import tempfile
import time
from collections.abc import Iterator
from contextlib import closing
from pathlib import Path

import httpx

from anima.core.instance import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.astrbot import AstrBotLinks, CompletedTurn, Grant, Inquiry
from anima.core.services.live import Live
from anima.core.services.recall import estimate_tokens

WEB = "给摄影展想三个选题"
LIST = "1. 渡轮上的人\n2）雨后橱窗\n三、街角旧书店"
QQ = "给海报选三种配色"
COLORS = "1. 湖蓝\n2. 米白\n3. 暗红"
REPLY = "行，我们来试试。"
WARMUP = 10


def metrics(samples: list[float]) -> dict:
    return {
        "p50": round(statistics.median(samples), 3),
        "p95": round(sorted(samples)[math.ceil(0.95 * len(samples)) - 1], 3),
    }


def trials(root: Path, size: int, enabled: bool) -> Iterator[dict[str, float]]:
    prompts: list[str] = []

    def respond(request: httpx.Request) -> httpx.Response:
        messages = json.loads(request.content)["messages"]
        prompts.append("\n".join(m["content"] for m in messages))
        if messages[-1]["content"] == WEB:
            return httpx.Response(200, json={"choices": [{"message": {"content": LIST}}]})
        frames = [
            {"choices": [{"delta": {"content": REPLY}, "finish_reason": None}]},
            {"choices": [{"delta": {}, "finish_reason": "stop"}]},
        ]
        body = "".join(f"data: {json.dumps(f)}\n\n" for f in frames) + "data: [DONE]\n\n"
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=body.encode())

    with Anima.open(root, secret_store=MemorySecretStore(), transport=httpx.MockTransport(respond)) as a:
        soul = a.characters.create("潮汐")
        ns = a.characters.get(soul)["character_namespace_id"]
        provider = a.gateway.create_provider("本机桩", "openai_compatible", "https://mock.invalid/v1", api_key="dummy")
        a.gateway.set_role("chat", provider["id"], "mock")
        with a.db.tx():
            for i in range(size):
                a.memories.add(a.owner_id, ns, f"虚构展馆藏品的架位编号是 {100000 + i}。", importance=(1 + i % 8) / 10)
        actor = a.people.link(a.owner_id, "qq", "001234")["id"]
        bridge = AstrBotLinks(a)
        link = bridge.create(Grant(soul_id=soul, account_ids=[actor], adapter_id="offline", mode="both"))
        key = link["token"]
        if enabled:
            a.continuity.configure(link["id"], True, 0)
        tag = hmac.digest(key.encode(), b"qq\noffline\n001234", "sha256").hex()
        sender = {"adapter_id": "offline", "platform": "qq", "audience": "dm", "sender_tag": tag}
        a.simulate_soul_turn(soul, WEB, mode="eco", commit_turn=True)
        bridge.capture(
            link["id"],
            key,
            CompletedTurn(**sender, message=QQ, reply=COLORS, message_id="seed", conversation_id="demo"),
        )
        inbound = Inquiry(**sender, message="接着网页的摄影展，选第二个")
        while True:
            before = len(prompts)
            start = time.perf_counter()
            context = bridge.recall(link["id"], key, inbound)["context"]
            elapsed = 1000 * (time.perf_counter() - start)
            assert ("雨后橱窗" in context) == enabled and len(context) <= 3000
            assert len(prompts) == before, "QQ recall made a model call"
            timestamps: list[float] = []
            stream = Live(lambda piece, times=timestamps: times.append(time.perf_counter()))
            start = time.perf_counter()
            turn = a.simulate_soul_turn(soul, "接着 QQ 的配色，选第三个", mode="eco", commit_turn=True, live=stream)
            end = time.perf_counter()
            assert ("暗红" in prompts[-1]) == enabled and bool(turn.get("continuity")) == enabled
            assert turn["reply"] == REPLY and len(prompts) == before + 1
            yield {
                "web_to_qq_ms": elapsed,
                "qq_to_web_ms": 1000 * (end - start),
                "web_first_text_ms": 1000 * ((timestamps[0] if timestamps else end) - start),
                "web_input_tokens_estimate": estimate_tokens(prompts[-1]),
                "qq_context_chars": len(context),
            }


def summary(rows: list[dict[str, float]]) -> dict:
    return {**{k: metrics([r[k] for r in rows]) for k in rows[0]}, "calls_per_pair": {"web": 1, "qq_recall": 0}}


def run(size: int, repeat: int) -> dict:
    if size < 1 or repeat < 1:
        raise ValueError("Size and repeat must be positive")
    base, active = [], []
    with tempfile.TemporaryDirectory(prefix="anima-continuity-") as tmp:
        with closing(trials(Path(tmp) / "off", size, False)) as a, closing(trials(Path(tmp) / "on", size, True)) as b:
            for i in range(WARMUP + repeat):
                if i % 2:
                    left, right = next(a), next(b)
                else:
                    right, left = next(b), next(a)
                if i >= WARMUP:
                    base.append(left)
                    active.append(right)
    off, on = summary(base), summary(active)
    keys = ("web_to_qq_ms", "qq_to_web_ms")
    delta = {k: round(on[k]["p95"] - off[k]["p95"], 3) for k in keys}
    paired = {k: metrics([after[k] - before[k] for before, after in zip(base, active, strict=True)]) for k in keys}
    return {
        "python": platform.python_version(),
        "platform": platform.system(),
        "machine": platform.machine(),
        "memories_per_arm": size,
        "measured_per_arm": repeat,
        "warmups_per_arm": WARMUP,
        "network": "none (httpx.MockTransport)",
        "off": off,
        "on": on,
        "delta_p95_ms": delta,
        "paired_ms": paired,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--size", type=int, default=10_000)
    parser.add_argument("--repeat", type=int, default=100)
    args = parser.parse_args()
    print(json.dumps(run(args.size, args.repeat), ensure_ascii=False, indent=2))
