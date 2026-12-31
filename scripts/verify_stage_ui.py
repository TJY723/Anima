"""Exercise the home, private chat and same-service refresh with disposable data."""

import argparse
import tempfile
from pathlib import Path

import httpx
from browser_fixture import WEBUI, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore


def reply(request):
    assert request.url.host == "mock.invalid"
    return httpx.Response(200, json={
        "choices": [{"message": {"content": "蓝色的贝壳。你是想把它画在书签上吗？"}, "finish_reason": "stop"}],
        "usage": {"prompt_tokens": 40, "completion_tokens": 20},
    })


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--model", type=Path, help="Run the private viewer checks with an authorized local export")
    args = parser.parse_args()
    output = Path(tempfile.mkdtemp(prefix="anima-stage-", dir=args.output))
    print("Evidence folder:", output, flush=True)
    with Anima.open(output / "db", secret_store=MemorySecretStore(), transport=httpx.MockTransport(reply)) as a:
        main_soul = a.characters.create("青禾", share_global=False)
        other = a.characters.create("微澜", share_global=False)
        provider = a.gateway.create_provider("本地演练", "openai_compatible", "https://mock.invalid/v1", api_key="fixture")
        a.gateway.set_role("chat", provider["id"], "示例")
        own = a.characters.get(main_soul)["character_namespace_id"]
        original = "书桌上放着一枚蓝色的贝壳。"
        memory = a.memories.add(a.owner_id, own, original)
        saved = a.simulate_soul_turn(main_soul, "想给书桌上的贝壳画张小像。", commit_turn=True)
        assert saved["saved"] and memory in {m["id"] for m in saved["receipt"]["memories"]}
        run_browser(a, args.site.resolve(), "model-smoke.cjs" if args.model else "stage-smoke.cjs", {
            "soul": main_soul, "other": other, "output": str(output), "memory": memory,
            "model": str(args.model.resolve(strict=True)) if args.model else None,
        })
        assert a.memories.get(a.owner_id, memory)["content"] == original


if __name__ == "__main__":
    main()
