"""Run the private WebUI handoff against a synthetic, same-device QQ adapter."""

import argparse
import hmac
import json
import tempfile
from pathlib import Path

import httpx
from browser_fixture import WEBUI, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.astrbot import AstrBotLinks, Grant


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(prefix="handoff-ui-", dir=args.output)).resolve()
    print("Screenshots:", output, flush=True)
    heard = []

    def reply(request):
        assert request.url.host == "mock.invalid"
        body = json.loads(request.content)
        prompt = body["messages"][0]["content"]
        question = body["messages"][-1]["content"]
        heard.append(question)
        if "给摄影展想三个构图方案" in question:
            answer = "这句只留在网页。\n1. 平视\n2. 俯拍\n3. 低机位"
        elif "第二个不错" in question:
            assert "本轮倾向" in prompt and "俯拍" in prompt
            answer = "可以试试俯拍，先看看效果再决定。"
        elif "陶艺釉色" in question:
            assert "只有话题名称" in prompt and "未分享的私话" not in prompt
            answer = "聊聊釉色吧，想从哪里开始？"
        else:
            answer = "听到了。"
        if not body.get("stream"):
            return httpx.Response(200, json={"choices": [{"message": {"content": answer}}]})
        lines = [
            {"choices": [{"delta": {"content": answer}, "finish_reason": None}]},
            {"choices": [{"delta": {}, "finish_reason": "stop"}]},
            {"choices": [], "usage": {"prompt_tokens": 80, "completion_tokens": 16}},
        ]
        stream = "".join("data: " + json.dumps(line) + "\n\n" for line in lines) + "data: [DONE]\n\n"
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=stream.encode())

    with tempfile.TemporaryDirectory(prefix="handoff-db-") as temp, Anima.open(
        Path(temp) / "demo", secret_store=MemorySecretStore(), transport=httpx.MockTransport(reply),
    ) as a:
        sid = a.characters.create("潮汐", persona={"personality": "安静，喜欢摄影和听雨。"}, share_global=True)
        other = a.characters.create("晚风")
        provider = a.gateway.create_provider("模拟模型", "openai_compatible", "https://mock.invalid/v1", api_key="fixture")
        a.gateway.set_role("chat", provider["id"], "演示模型")
        who = a.people.link(a.owner_id, "qq", "001234")["id"]
        link = AstrBotLinks(a).create(Grant(soul_id=sid, account_ids=[who], adapter_id="offline", mode="both"))
        token = link["token"]
        tag = hmac.digest(token.encode(), b"qq\noffline\n001234", "sha256").hex()
        a.continuity.configure(link["id"], True, 0)
        run_browser(a, args.site.resolve(), "continuity-smoke.cjs", {
            "sid": sid, "other": other, "token": token, "tag": tag, "out": str(output),
        }, preview=False)
        assert all("未知的课程计划" not in message for message in heard)
        assert not any("未知的课程计划" in row["content"] for row in a.talk.page(sid, "dm")["lines"])
        print("PASS local guidance excluded from prompts and private chat history")


if __name__ == "__main__":
    main()
