"""A companion's voice, and an ear for the owner's. Sound passes through and is never stored.

The computer's own voice works without any service. A cloud voice only speaks after the owner
picked it for this companion, and falls silent when the service behind it is changed.
"""

from __future__ import annotations

import json
from time import monotonic
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import Database, utcnow
from anima.core.errors import Conflict, ModelGatewayError, NotFound, PolicyViolation
from anima.core.services import own_voice
from anima.core.services.feelings import feelings
from anima.core.services.gateway import ModelGateway, hear_seconds
from anima.core.services.pen import Here, Pen

# Voices the services themselves document. Anything else, such as a copied voice, is typed in by its name.
_COSY = [("claire", "温柔女声"), ("anna", "沉稳女声"), ("bella", "热情女声"), ("diana", "欢快女声"),
         ("alex", "沉稳男声"), ("benjamin", "低沉男声"), ("charles", "磁性男声"), ("david", "欢快男声")]
_GLM = [("tongtong", "彤彤"), ("chuichui", "锤锤"), ("xiaochen", "小陈"), ("jam", "Jam"), ("kazi", "Kazi"),
        ("douji", "Douji"), ("luodo", "Luodo")]
_OPENAI = [(v, v.capitalize()) for v in ("coral", "sage", "shimmer", "nova", "alloy", "ash", "echo", "onyx")]

# How a mood sounds. Moods without an entry are spoken plainly.
_SOUNDS = {"愉悦": "高兴", "欣慰": "欣慰", "期待": "期待", "温暖": "温柔", "动容": "温柔动容", "感慨": "感慨", "挂念": "关切轻柔",
           "心疼": "心疼", "在意": "关切轻柔", "体谅": "温柔", "低落": "低落", "失落": "低落", "委屈": "委屈", "愧疚": "愧疚",
           "释然": "轻松", "安心": "安心"}


def voices_for(model: str) -> list[dict[str, str]]:
    name = model.lower()
    if "cosyvoice2" in name:
        return [{"id": f"{model}:{key}", "label": label} for key, label in _COSY]
    if name.startswith("glm-tts"):
        return [{"id": key, "label": label} for key, label in _GLM]
    if name.startswith(("tts-1", "gpt-4o-mini-tts")):
        return [{"id": key, "label": label} for key, label in _OPENAI]
    return []


def feels(model: str) -> bool:
    """Whether the model can be told how to say something."""
    name = model.lower()
    return "cosyvoice2" in name or name.startswith("gpt-4o-mini-tts")


class SpeechIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    engine: Literal["off", "device", "cloud"]
    device: str = Field("", max_length=200)
    voice: str = Field("", max_length=200)
    speed: float = Field(1.0, ge=.5, le=2)
    auto: bool = False
    moods: bool = True
    target: str = Field("", max_length=16)  # What the page showed as the receiver of the words.


class SpeechSave(SpeechIn):
    revision: int = Field(ge=0)


class SayIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)
    text: str = Field(min_length=1, max_length=600)
    event_id: str = Field("", max_length=100)
    trial: SpeechIn | None = None  # Settings that are not saved yet.


class SpeechService:
    def __init__(self, db: Database, gateway: ModelGateway, owner_id: str) -> None:
        self.db = db
        self.gateway = gateway
        self.owner = owner_id

    def _row(self, soul: str) -> dict[str, Any] | None:
        if not self.db.query_one("SELECT 1 FROM principals WHERE id=? AND kind IN ('character','agent','app')"
                                 " AND archived_at IS NULL", (soul,)):
            raise NotFound("未找到这位伙伴")
        row = self.db.query_one("SELECT * FROM soul_speech WHERE soul_id=?", (soul,))
        return dict(row) if row else None

    def ear(self) -> dict[str, Any] | None:
        target = self.gateway.writing_target("hearing")
        return {"name": target["provider_name"], "model": target["model"], "url": target["base_url"], "key": Pen.key(target),
                "seconds": hear_seconds(target["base_url"])} if target else None

    def read(self, soul: str) -> dict[str, Any]:
        with self.db.tx():
            row = self._row(soul) or {"engine": "device", "device": "", "voice": "", "speed": 1.0, "auto": 0, "moods": 1,
                                      "target_json": None, "revision": 0}
            target = self.gateway.writing_target("speech")
            cloud = {"name": target["provider_name"], "model": target["model"], "url": target["base_url"], "key": Pen.key(target),
                     "voices": voices_for(target["model"]), "feels": feels(target["model"])} if target else None
            return {"engine": row["engine"], "device": row["device"], "voice": row["voice"], "speed": row["speed"],
                    "auto": bool(row["auto"]), "moods": bool(row["moods"]), "revision": row["revision"], "cloud": cloud,
                    # A changed service has to be looked at once more before it gets any words.
                    "ready": row["engine"] == "device" or bool(
                        row["engine"] == "cloud" and target and json.loads(row["target_json"] or "null") == target),
                    "ear": self.ear()}

    def _approved(self, body: SpeechIn) -> dict[str, str]:
        target = self.gateway.writing_target("speech")
        if not target:
            raise PolicyViolation("还没有接上声音服务，请先到「系统设置」里选一个")
        if body.target != Pen.key(target):
            raise Conflict("声音服务刚刚换过，请核对后再确认一次")
        if not body.voice:
            raise PolicyViolation("请先选一个声音")
        return target

    def save(self, soul: str, body: SpeechSave) -> dict[str, Any]:
        with self.db.tx() as c:
            row = self._row(soul)
            if (row["revision"] if row else 0) != body.revision:
                raise Conflict("声音已在其他窗口改过，请载入最新内容后再保存")
            target = self._approved(body) if body.engine == "cloud" else None
            c.execute("INSERT INTO soul_speech(soul_id,engine,device,voice,speed,auto,moods,target_json,updated_at)"
                      " VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(soul_id) DO UPDATE SET engine=excluded.engine,device=excluded.device,"
                      "voice=excluded.voice,speed=excluded.speed,auto=excluded.auto,moods=excluded.moods,"
                      "target_json=excluded.target_json,revision=revision+1,updated_at=excluded.updated_at",
                      (soul, body.engine, body.device, body.voice, body.speed, body.auto, body.moods,
                       json.dumps(target, ensure_ascii=False) if target else None, utcnow()))
            return self.read(soul)

    def _manner(self, soul: str) -> str:
        state = feelings(self.db, self.owner, soul, now=Here().now)
        return _SOUNDS.get(state["mood"], "") if state["enabled"] and not state["inferred"] else ""

    def say(self, soul: str, body: SayIn, *, wav: bool = False) -> tuple[bytes, str]:
        with self.db.tx():
            row = self._row(soul)
            if body.trial:
                if body.trial.engine != "cloud":
                    raise PolicyViolation("电脑自带的声音直接在这个窗口里播放")
                target, how = self._approved(body.trial), body.trial.model_dump()
            else:
                if not row or row["engine"] != "cloud":
                    raise PolicyViolation("TA 现在没有使用云端的声音")
                target, how = json.loads(row["target_json"] or "null"), row
                if not target or target != self.gateway.writing_target("speech"):
                    raise Conflict("声音服务换过了，请到「说话」里看一眼再打开")
            known = self.db.query_one("SELECT 1 FROM raw_events WHERE id=? AND sender_principal_id=?", (body.event_id, soul))
            manner = self._manner(soul) if how["moods"] and feels(target["model"]) else ""
        return self.gateway.speak(body.text, voice=how["voice"], speed=how["speed"], manner=manner, approved=target,
                                  item_refs=[body.event_id] if known else [], wav=wav)

    def record(self, soul: str, text: str) -> bytes:
        """The same voice as a recording that a chat can carry. A chat takes the plain format without converting it."""
        row = self._row(soul)
        if not row or row["engine"] == "device":
            return own_voice.say(text, row["device"] if row else "", row["speed"] if row else 1.0)
        begun = monotonic()
        try:
            return self.say(soul, SayIn(text=text), wav=True)[0]
        except ModelGatewayError:
            if monotonic() - begun > 4:
                raise
            return self.say(soul, SayIn(text=text))[0]  # Some services only know the usual format.

    def hear(self, data: bytes, target: str) -> str:
        now = self.gateway.writing_target("hearing")
        if not now:
            raise PolicyViolation("还没有接上听写服务，请先到「系统设置」里选一个")
        if target != Pen.key(now):
            raise Conflict("听写服务刚刚换过，这段录音没有发出去。请核对后再说一次")
        return self.gateway.hear(data, approved=now)
