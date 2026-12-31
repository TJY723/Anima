"""Exercise two independently authorized windows on a single temporary Anima service."""

import argparse
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from browser_fixture import WEBUI, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn
from anima.core.services.talk import PLATFORM, line_key, session_key

QUESTION = "想给书柜里的鲸鱼画册做个书签。"
ORIGINAL = "书柜里的画册封面画了一只蓝色的鲸鱼。"
SECOND = "另一位伙伴只见过苔藓图鉴。"
COUNT = 46


def populate(app: Anima, soul: str, count: int) -> None:
    """Put enough actual event pairs in the DM to cross two page boundaries."""
    rows = []
    then = datetime.now(timezone.utc) - timedelta(days=2)
    for n in range(1, count + 1):
        key = f"fixture_{n:03}"
        said = f"图册记录 {n:03}。" if count > 1 else SECOND
        reply = f"归档编号 {n:03}。" if count > 1 else "来画苔藓吧。"
        for i, (actor, role, part, text) in enumerate([
            (app.owner_id, "user", "me", said), (soul, "assistant", "ta", reply),
        ]):
            at = (then + timedelta(seconds=n * 30 + i)).isoformat()
            rows.append(EventIn(role, text, at, sender_principal_id=actor, external_event_id=line_key(soul, key, part)))
    app.log_realtime_events(
        platform=PLATFORM, character_id=soul, audience="dm", external_session_id=session_key(soul, "dm"), events=rows,
    )
    assert len(app.talk.page(soul, "dm", limit=100)["lines"]) == 2 * count


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=args.output, prefix="resume-ui-")).resolve()
    print("Screenshots:", output, flush=True)
    calls = []

    def reply(request):
        assert request.url.host == "mock.invalid" and request.url.path.endswith("/chat/completions")
        calls.append(request.url.path)
        return httpx.Response(200, json={
            "choices": [{"message": {"content": f"本地模拟回答 {len(calls)}。"}, "finish_reason": "stop"}],
            "usage": {"prompt_tokens": 40, "completion_tokens": 20},
        })

    with tempfile.TemporaryDirectory(prefix="resume-db-") as temp, Anima.open(
        Path(temp) / "sample", secret_store=MemorySecretStore(), transport=httpx.MockTransport(reply),
    ) as app:
        soul = app.characters.create("云杉", share_global=False)
        other = app.characters.create("微光", share_global=False)
        populate(app, soul, COUNT)
        populate(app, other, 1)
        provider = app.gateway.create_provider("本地模拟", "openai_compatible", "https://mock.invalid/v1", api_key="fixture")
        for role in ("chat", "vision"):
            app.gateway.set_role(role, provider["id"], "模拟模型")
        namespace = app.characters.get(soul)["character_namespace_id"]
        memory = app.memories.add(app.owner_id, namespace, ORIGINAL, cues="鲸鱼")
        turn = app.simulate_soul_turn(soul, QUESTION, commit_turn=True)
        assert turn["saved"] and memory in {m["id"] for m in turn["receipt"]["memories"]}
        assert len(calls) == 1
        run_browser(app, args.site, "resume-smoke.cjs", {
            "soul": soul, "other": other, "output": str(output), "question": QUESTION, "second": SECOND,
            "original": ORIGINAL, "answer": turn["saved"]["answer"], "memory": memory, "count": COUNT,
        })
        lines = app.talk.page(soul, "dm", limit=100)["lines"]
        assert len(lines) == (COUNT + 3) * 2
        assert len({line["id"] for line in lines}) == len(lines)
        assert all("撤回样本" not in line["content"] for line in lines)
        assert len(app.talk.page(other, "dm")["lines"]) == 2
        assert app.memories.get(app.owner_id, memory)["content"] == ORIGINAL
        assert len(calls) == 4, "Refreshing must not resend a message or upload an unsent attachment"


if __name__ == "__main__":
    main()
