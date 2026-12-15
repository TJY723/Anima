#!/usr/bin/env python
"""Print one browser pairing code to the person with access to the container console."""

import json
import sys
from http.client import HTTPConnection, HTTPException
from pathlib import Path


def main() -> int:
    client = HTTPConnection("127.0.0.1", 8730, timeout=6)
    try:
        key = Path("/run/anima/console").read_text(encoding="ascii")
        client.request("POST", "/api/access/pair", headers={"X-Anima-Owner-Token": key})
        receipt = client.getresponse()
        if receipt.status != 200:
            raise ValueError
        code = json.loads(receipt.read(1024))["code"]
        if not isinstance(code, str) or len(code) < 22 or code == key:
            raise ValueError
    except (OSError, HTTPException, KeyError, TypeError, ValueError):
        print("Anima 尚未就绪。请先检查 docker compose ps，稍后重新配对。", file=sys.stderr)
        return 1
    finally:
        client.close()
    if sys.stdout.isatty():
        print("浏览器配对码 · 5 分钟内仅可用一次。请不要分享。")
    print(code)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
