"""Exercise the private photo wall on loopback, using only synthetic events and geometric PNGs."""

import argparse
import struct
import tempfile
import zlib
from pathlib import Path

import httpx
from browser_fixture import WEBUI, offline, run_browser

from anima import Anima
from anima.core.secrets import MemorySecretStore
from anima.core.services.dates import DateIn
from anima.core.services.events import EventIn
from anima.core.services.photo_wall import photos
from anima.core.services.talk import PLATFORM, line_key, session_key


def sample(n: int) -> bytes:
    """Small geometric colour swatches with different aspect ratios for crop/zoom tests."""
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))

    w, h = [(300, 230), (230, 310), (260, 260), (442, 205)][n % 4]
    colours = ["E8C694", "316E85", "8C4651", "25494B", "C9D6DD", "567C66", "DB8461", "E9D4BA", "273956"]
    first, second, third = (bytes.fromhex(colours[(n + i) % len(colours)]) for i in [0, 2, 5])
    cx, cy = int(w * (.34 + .16 * (n % 3))), int(h * .41)
    rows = bytearray()
    for y in range(h):
        rows.append(0)
        for x in range(w):
            inside = (cx - x) ** 2 + (cy - y) ** 2 < (min(w, h) * .24) ** 2
            rows.extend(third if y > h * .57 + (x - w * .5) * (.19 if n % 2 else -.19) else second if inside else first)
    data = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", data) + chunk(b"IDAT", zlib.compress(rows)) + chunk(b"IEND", b"")


def seed(a: Anima, soul: str) -> None:
    shapes = [sample(i) for i in range(12)]
    for i in range(16):
        turn = f"photo_test_{i}"
        platform = "qq" if i == 14 else PLATFORM
        audience = "group" if i == 15 else "dm"
        at = ("2024-02-29" if not i else f"2026-04-{i:02}") + "T05:00:00.000+00:00"
        a.log_realtime_events(
            platform=platform, principal_id=soul, external_session_id=session_key(soul, audience),
            channel_key=platform + ":" + audience, audience=audience,
            events=[EventIn("user", f"把第 {i} 张色卡放在窗边。", at, line_key(soul, turn, "me"), a.owner_id),
                    EventIn("assistant", f"给第 {i} 张色卡画了一幅。", at, line_key(soul, turn, "ta"), soul)],
        )
        for side, maker, index in [("me", "owner", 2 * i), ("ta", "soul", 2 * i + 1)]:
            event = a.db.query_one("SELECT id FROM raw_events WHERE platform=? AND external_event_id=?",
                                   (platform, line_key(soul, turn, side)))[0]
            alt = "仅限其他来源" if i > 13 else ("色卡 " if maker == "owner" else "几何习作 ") + str(i)
            a.pictures._add(soul, shapes[index % len(shapes)], "image/png", maker, event, alt)
    a.pictures.put(soul, shapes[0])
    a.dates.add(soul, DateIn(title="第一次一起画画", month=4, day=2, year=2024))
    with a.db.tx() as c:
        c.execute("INSERT INTO soul_journal(id,soul_id,kind,first_day,last_day,title,body,model,written_at)"
                  " VALUES ('sample-entry',?,'day','2026-04-09','2026-04-09','窗边的色卡','今天试了新的配色。',"
                  "'fixture','2026-04-09T10:00:00+00:00')", (soul,))
    assert len(photos(a, soul, month="2026-04", limit=60)["items"]) == 26


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--site", type=Path, default=WEBUI)
    parser.add_argument("--output", type=Path, help="Parent folder for new screenshots")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(parents=True, exist_ok=True)
    output = Path(tempfile.mkdtemp(dir=args.output, prefix="photo-ui-")).resolve()
    print("Screenshots:", output, flush=True)
    with tempfile.TemporaryDirectory(prefix="photos-db-") as temp, Anima.open(
        Path(temp) / "sample", secret_store=MemorySecretStore(), transport=httpx.MockTransport(offline),
    ) as a:
        soul, other = a.characters.create("青禾"), a.characters.create("远山")
        seed(a, soul)
        run_browser(a, args.site, "photo-smoke.cjs", {"soul": soul, "other": other, "output": str(output)})
        assert not a.gateway.list_egress()


if __name__ == "__main__":
    main()
