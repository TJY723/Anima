"""A companion's portrait: one picture in the file vault, seen only in the owner's window.

Like the rest of the look it never reaches recall, a model, a connected app or a shared package.
"""

from __future__ import annotations

from pathlib import Path

from anima.core.db import Database
from anima.core.errors import NotFound, PolicyViolation
from anima.core.services import vault
from anima.core.services.souls import SoulService

MAX_BYTES = 4_000_000


class PortraitService:
    def __init__(self, db: Database, data_dir: Path, souls: SoulService):
        self.db = db
        self.data_dir = data_dir
        self.souls = souls

    def _current(self, soul_id: str) -> str | None:
        return self.souls.ensure_profile(soul_id).get("portrait_file_id")

    def read(self, soul_id: str) -> tuple[bytes, str]:
        found = vault.read(self.db, self.data_dir, self._current(soul_id))
        if not found:
            raise NotFound("还没有肖像")
        return found

    def hang(self, soul_id: str, data: bytes) -> dict:
        if len(data) > MAX_BYTES:
            raise PolicyViolation("图片太大了，请换一张小一点的。")
        mime = vault.picture_kind(data, "肖像")
        old = self._current(soul_id)
        with self.db.tx() as c:
            fid = vault.keep(self.db, self.data_dir, data, mime)
            c.execute("UPDATE soul_profiles SET portrait_file_id=? WHERE principal_id=?", (fid, soul_id))
        if old != fid:
            vault.forget(self.db, self.data_dir, old)
        return self.souls.get_soul(soul_id)

    def take_down(self, soul_id: str) -> dict:
        old = self._current(soul_id)
        with self.db.tx() as c:
            c.execute("UPDATE soul_profiles SET portrait_file_id=NULL WHERE principal_id=?", (soul_id,))
        vault.forget(self.db, self.data_dir, old)
        return self.souls.get_soul(soul_id)
