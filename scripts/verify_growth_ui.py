"""Check growth controls against an isolated, authenticated loopback server and synthetic private conversations."""

import argparse
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

import httpx
from browser_fixture import WEBUI, offline, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.events import EventIn


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI, help="Directory containing a built Anima WebUI")
    parser.add_argument("--output", type=Path, help="Parent folder for a new set of screenshots")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=args.output, prefix="growth-ui-")).resolve()
    print("Screenshots:", output, flush=True)
    with tempfile.TemporaryDirectory(prefix="growth-db-") as temp, Anima.open(
        Path(temp) / "sample", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline),
    ) as a:
        soul = a.characters.create("青禾", persona={"personality": "沉静"}, share_global=False)
        other = a.characters.create("浅溪", share_global=False)
        at = datetime.now(timezone.utc) - timedelta(minutes=5)
        lines = ("谢谢你陪我整理了书架。", "有你真好，窗台的花开了。", "谢谢你一直陪我画这本图册。")
        for n, text in enumerate(lines):
            when = (at - timedelta(days=(2 - n) * 3)).isoformat()
            a.log_realtime_events(
                platform="qa", character_id=soul, external_session_id="sample-private", audience="dm",
                events=[EventIn("user", text, when, sender_principal_id=a.owner_id)],
            )
        first = a.bond.read(soul)
        assert first["growth"][0]["days"] == 3
        run_browser(a, args.site, "growth-smoke.cjs", {"soul": soul, "other": other, "output": str(output)})
        final = a.bond.read(soul)
        assert final["growth"] == first["growth"] and not final["paused"]
        assert not a.bond.read(other)["growth"]
        assert not a.gateway.list_egress()


if __name__ == "__main__":
    main()
