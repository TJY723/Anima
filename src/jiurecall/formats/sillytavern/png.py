"""Minimal PNG chunk I/O for character cards (stdlib only).

Matches SillyTavern 1.19 `src/character-card-parser.js`:
  * card JSON lives in `tEXt` chunks, base64-encoded UTF-8;
  * keywords `chara` (V2) and `ccv3` (V3); readers prefer `ccv3`;
  * writers remove both old chunks and insert new ones before IEND.
"""

from __future__ import annotations

import base64
import struct
import zlib

SIGNATURE = b"\x89PNG\r\n\x1a\n"


class PngError(ValueError):
    pass


def read_chunks(data: bytes) -> list[tuple[bytes, bytes]]:
    if not data.startswith(SIGNATURE):
        raise PngError("不是 PNG 文件")
    pos, chunks = len(SIGNATURE), []
    while pos < len(data):
        if pos + 8 > len(data):
            raise PngError("PNG 数据被截断")
        (length,) = struct.unpack(">I", data[pos:pos + 4])
        ctype = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        if len(body) != length:
            raise PngError("PNG 块长度错误")
        chunks.append((ctype, body))
        pos += 12 + length
        if ctype == b"IEND":
            break
    return chunks


def write_chunks(chunks: list[tuple[bytes, bytes]]) -> bytes:
    out = [SIGNATURE]
    for ctype, body in chunks:
        out.append(struct.pack(">I", len(body)))
        out.append(ctype)
        out.append(body)
        out.append(struct.pack(">I", zlib.crc32(ctype + body) & 0xFFFFFFFF))
    return b"".join(out)


def _decode_text(body: bytes) -> tuple[str, str]:
    keyword, _, text = body.partition(b"\x00")
    return keyword.decode("latin-1"), text.decode("latin-1")


def read_card_text(data: bytes) -> str:
    """Return the card JSON string; `ccv3` wins over `chara`, like SillyTavern."""
    texts = {}
    for ctype, body in read_chunks(data):
        if ctype == b"tEXt":
            key, text = _decode_text(body)
            texts.setdefault(key.lower(), text)
    for key in ("ccv3", "chara"):
        if key in texts:
            return base64.b64decode(texts[key]).decode("utf-8")
    raise PngError("PNG 中没有角色卡数据（缺少 chara / ccv3 块）")


def embed_card(image: bytes, card_v2_json: str, card_v3_json: str | None) -> bytes:
    """Write `chara` (V2) and optionally `ccv3` (V3) text chunks before IEND."""
    kept = []
    for ctype, body in read_chunks(image):
        if ctype == b"tEXt" and _decode_text(body)[0].lower() in ("chara", "ccv3"):
            continue
        kept.append((ctype, body))
    if not kept or kept[-1][0] != b"IEND":
        raise PngError("PNG 缺少 IEND 块")
    new = [(b"tEXt", b"chara\x00" + base64.b64encode(card_v2_json.encode("utf-8")))]
    if card_v3_json is not None:
        new.append((b"tEXt", b"ccv3\x00" + base64.b64encode(card_v3_json.encode("utf-8"))))
    return write_chunks(kept[:-1] + new + kept[-1:])


def solid_png(width: int = 400, height: int = 600, rgb: tuple[int, int, int] = (196, 214, 230)) -> bytes:
    """A plain placeholder avatar (silver-blue) for characters without an image."""
    row = b"\x00" + bytes(rgb) * width
    raw = row * height
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return write_chunks([(b"IHDR", ihdr), (b"IDAT", zlib.compress(raw, 9)), (b"IEND", b"")])
