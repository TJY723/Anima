"""Pictures in the file vault: named by their content, shared between uses, gone with the last of them."""

from __future__ import annotations

import hashlib
from pathlib import Path

from anima.core.db import Database, utcnow
from anima.core.errors import PolicyViolation
from anima.core.ids import new_id


def picture_kind(data: bytes, what: str = "图片", moving: bool = False) -> str:
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    if data[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if data[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if moving and data[:6] in (b"GIF87a", b"GIF89a"):
        return "image/gif"
    raise PolicyViolation(f"{what}只支持 PNG、JPG{'、GIF' if moving else ''} 或 WebP 图片。")


def keep(db: Database, data_dir: Path, data: bytes, mime: str) -> str:
    digest = hashlib.sha256(data).hexdigest()
    rel = f"files/{digest[:2]}/{digest}"
    full = data_dir / rel
    with db.tx() as c:
        full.parent.mkdir(parents=True, exist_ok=True)
        full.write_bytes(data)
        known = c.execute("SELECT id FROM files WHERE sha256=?", (digest,)).fetchone()
        if known:
            return known["id"]
        fid = new_id("file")
        c.execute("INSERT INTO files(id, sha256, size, mime, stored_path, created_at) VALUES (?,?,?,?,?,?)",
                  (fid, digest, len(data), mime, rel, utcnow()))
        return fid


def read(db: Database, data_dir: Path, file_id: str | None) -> tuple[bytes, str] | None:
    row = db.query_one("SELECT mime, stored_path FROM files WHERE id=?", (file_id,))
    try:
        return ((data_dir / row["stored_path"]).read_bytes(), row["mime"]) if row else None
    except OSError:
        return None


def forget(db: Database, data_dir: Path, file_id: str | None) -> None:
    """Delete a picture for good, unless something else still uses the same file."""
    with db.tx() as c:
        row = c.execute(
            "SELECT stored_path FROM files f WHERE id=?"
            " AND NOT EXISTS (SELECT 1 FROM document_versions v WHERE v.file_id=f.id)"
            " AND NOT EXISTS (SELECT 1 FROM soul_profiles s WHERE s.portrait_file_id=f.id)"
            " AND NOT EXISTS (SELECT 1 FROM pictures p WHERE p.file_id=f.id)"
            " AND NOT EXISTS (SELECT 1 FROM stickers k WHERE k.file_id=f.id)", (file_id,)).fetchone()
        if not row:
            return
        c.execute("DELETE FROM files WHERE id=?", (file_id,))
        # Still inside the write lock: the same picture may be kept again right after, under the same path.
        (data_dir / row["stored_path"]).unlink(missing_ok=True)
