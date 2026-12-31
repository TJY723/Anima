"""Exercise local, preview and server modes on isolated loopback instances."""

import argparse
import tempfile
from pathlib import Path

import httpx
from browser_fixture import WEBUI, offline, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI, help="Built WebUI folder")
    parser.add_argument("--output", type=Path, help="Parent folder for new screenshots")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=args.output, prefix="connection-ui-")).resolve()
    print("Screenshots:", output, flush=True)
    for mode in ("server", "preview", "local"):
        with tempfile.TemporaryDirectory(prefix="connection-db-") as tmp, Anima.open(
            Path(tmp) / "synthetic", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline),
        ) as app:
            app.characters.create("微光", share_global=False)
            run_browser(
                app, args.site, "service-connection-smoke.cjs", {"mode": mode, "output": str(output)},
                preview=mode == "preview", remote=mode == "server",
            )
            assert not app.gateway.list_egress()


if __name__ == "__main__":
    main()
