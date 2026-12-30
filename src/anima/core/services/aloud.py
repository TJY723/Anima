"""When a companion speaks in QQ instead of typing.

Whether an answer will be heard is settled before it is written, so that it is written the way people talk.
After writing it is looked at once more: code, links and long explanations stay on the screen. The voice is the
one chosen for this companion, or one that the bot's own program brings along. Sound is never stored.
"""

from __future__ import annotations

import logging
import random
import re
import unicodedata
from dataclasses import dataclass
from datetime import timedelta
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from anima.core.db import Database, utcnow
from anima.core.errors import AnimaError, Conflict, PolicyViolation
from anima.core.services import own_voice
from anima.core.services.feelings import feelings
from anima.core.services.pen import moment
from anima.core.services.speech import SpeechService
from anima.core.services.stickers import _LOSS, _WORK
from anima.core.services.storytelling import permitted

log = logging.getLogger("anima.voice")
HUSH = timedelta(hours=3)
SOON = timedelta(minutes=30)  # An answer that takes longer than this is typed.
MOST_SOUND = 8_000_000

# The most characters that still make a pleasant message, by what brought it about.
LONGEST = {"asked": 240, "back": 160, "some": 100, "always": 160}
CHANCE = {False: (.12, 4), True: (.45, 2)}  # An ordinary moment and a warm one: the chance, and how many typed answers lie between.

_ASKS = re.compile(
    r"(?:发|来|录|回|甩|整)(?:我|给我|个|一个|条|一条|段|一段|点|几条|些|一下|一句|句|你的)*语音"
    r"|用(?:语音|声音|嘴)(?:来|给我|跟我|和我)?(?:说|回|讲|念|读|告诉|陪|哄|聊)"
    r"|听(?:听|一听|一下|到|见)?你的?(?:声音|说话|说|念|讲|读|开口)"
    r"|(?:说|念|读|讲)(?:[^，。！？,.!?]{0,8})给我听"
    r"|(?:开口|出声)(?:说|讲|叫|跟我|和我)", re.I)
_NOT = re.compile(
    r"(?:别|不要|不用|不必|不许|不想|少|没|不)(?:再|老|总|总是|老是|给我|用|想|是)*(?:发|来|录|回|听).{0,4}(?:语音|声音)"
    r"|(?<!给)(?<!让)(?<!叫)我(?:刚|刚刚|刚才|已经|要|想|来|再|就|先|也|在)*(?:给你|跟你|和你)?(?:发|录|回)(?:了|过|给你)*(?:个|条|段|一条|一段|几条)?语音"
    r"|(?:他|她|它|人家|朋友|老板|同事|妈妈?|爸爸?|老师|同学|群里)[^，。！？]{0,6}(?:发|录|回).{0,4}语音"
    r"|怎么(?:发|录|用|关)|语音(?:识别|助手|输入|合成|包|房|通话|电话|转|服务|模型|功能|了(?!吗))|听(?:不|没)?(?:到|见)(?:了)?(?:吗|没|我)", re.I)
_MISSED = re.compile(r"怎么(?:都|还|就)*不(?:给我)?(?:发语音|说话给我听|用语音)")
_HUSH = re.compile(
    r"(?:别|不要|不用|先别|不许)(?:再|给我|用|老|总)*(?:发|来|说|回)?.{0,3}语音|(?:不方便|没法|不能|没办法)听(?!你)|听不了|打字(?:说|吧|就好|就行|给我|回我)|"
    r"(?:没带|没有|没戴|戴不了)耳机|(?:正在|在|要)(?:开会|上课|图书馆|自习)")
_NEVER = re.compile(
    r"(?:以后|今后|往后|从现在起|从今天起|再也|永远|一直)(?:都|就)?(?:别|不要|不用|不许|少)(?:再)?(?:给我)?(?:发|用|来)语音"
    r"|(?:别|不要|不许)(?:再|老|总|总是|老是)(?:给我)?(?:发|用|来)语音")
_WARM = re.compile(
    r"晚安|早安|早上好|睡不着|失眠|想你|想我|抱抱|陪陪我|陪我|哄我|好累|累死|累坏|难过|委屈|想哭|害怕|孤单|孤独|"
    r"(?:我)?(?:回来|到家|下班|放学)[了啦]|生日快乐|新年快乐|节日快乐|爱你|喜欢你|谢谢你")

SPOKEN = ("你接下来写的这段会变成语音发出去，对方是用听的。所以像平时开口说话那样写，三句以内，直接说要说的。"
          "不写动作、括号、表情符号、链接和列表，也不要提「这是语音」或说自己发不了语音。")
SAMPLE = "你回来啦。灯给你留着呢，先坐一会儿，慢慢说。"
CANNOT = "对方想听你的声音，但在这里你发不了语音。老实说现在只能打字，不要假装发了。"
QUIET = "对方现在不方便听语音，打字说就好。"
STOPPED = "对方说以后别老发语音了。你记下了，以后打字说，对方想听的时候再发。"

TROUBLE = {"bot": "AstrBot 里的语音服务没有读出来，请到 AstrBot 的「服务提供商」里看看", "platform": "QQ 没有收下这条语音，已经改成文字发了"}


class AloudIn(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    often: Literal["off", "asked", "some", "always"]
    source: Literal["own", "bot"]
    revision: int = Field(ge=0)


@dataclass(frozen=True)
class Plan:
    """What is told to the one who writes, and whether the answer is meant to be heard."""

    hint: str = ""
    way: str = ""  # '', 'asked' when somebody waits to hear it, otherwise 'free'.


def asks(message: str) -> bool:
    return bool(_MISSED.search(message)) or bool(_ASKS.search(message)) and not _NOT.search(message)


def spoken_words(text: str) -> str:
    """As they are said: no stage directions, links, symbols or small pictures. The page does the same."""
    for pattern, to in ((r"```[\s\S]*?(?:```|$)", "\n"), (r"!?\[([^\]]*)\]\([^)]*\)", r"\1"), (r"https?://\S+", ""), (r"\*\*([^*]+)\*\*", r"\1"),
                        (r"\*[^*\n]{1,40}\*|（[^（）\n]{1,40}）|\([^()\n]{1,40}\)", "")):
        text = re.sub(pattern, to, text)
    text = "".join(c for c in text if c in "°℃℉" or unicodedata.category(c) not in ("So", "Sk", "Cs", "Co", "Cn") and c not in "\u200d\ufe0f\u20e3")
    text = re.sub(r"^[ \t]*(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+", "", text, flags=re.M)
    text = re.sub(r"[ \t]+", " ", re.sub(r"[*_`~#|]", "", text))
    return re.sub(r" *\n\s*", "\n", text).strip()


def suits(reply: str, reason: str) -> str:
    """The words to be said, or nothing when this answer is better read."""
    words = spoken_words(reply)
    heard = sum(c.isalnum() for c in words)
    if not heard or len(words) > LONGEST[reason] or _WORK.search(reply) or len(re.findall(r"^\s*(?:[-*+]|\d+[.、])\s*\S", reply, re.M)) > 1:
        return ""
    return words


def chinese(words: str) -> bool:
    """Whether a voice that only knows Chinese can say this."""
    letters = [c for c in words if c.isalpha()]
    return bool(letters) and not re.search(r"[\u3040-\u30ff\uac00-\ud7af]", words) and sum("\u4e00" <= c <= "\u9fff" for c in letters) * 2 > len(letters)


class Aloud:
    def __init__(self, db: Database, speech: SpeechService, owner_id: str) -> None:
        self.db = db
        self.speech = speech
        self.owner = owner_id
        self.dice = random.Random()

    def _row(self, soul: str) -> dict[str, Any]:
        row = self.db.query_one("SELECT * FROM soul_aloud WHERE soul_id=?", (soul,))
        return dict(row) if row else {"often": "asked", "source": "own", "quiet": 99, "planned_at": None, "planned_as": "", "said_at": None,
                                      "hushed_at": None, "trouble": "", "revision": 0}

    def _set(self, soul: str, **values: Any) -> None:
        with self.db.tx() as c:
            c.execute("INSERT OR IGNORE INTO soul_aloud(soul_id,updated_at) VALUES (?,?)", (soul, utcnow()))
            c.execute(f"UPDATE soul_aloud SET {','.join(k + '=?' for k in values)} WHERE soul_id=?", (*values.values(), soul))

    # ------------------------------------------------------------------ whose voice

    def own(self, soul: str) -> dict[str, Any]:
        """The voice chosen for this companion, as far as a message can carry it."""
        page = self.speech.read(soul)
        if page["engine"] == "off":
            return {"can": False, "engine": "off", "name": "", "note": "TA 的声音选的是「不出声」"}
        if page["engine"] == "cloud":
            if page["ready"]:
                return {"can": True, "engine": "cloud", "name": f"{page['cloud']['name']}（{page['cloud']['model']}）", "note": ""}
            return {"can": False, "engine": "cloud", "name": "",
                    "note": "声音服务换过了，要重新选一次声音" if page["cloud"] else "云端的声音服务已经断开了"}
        voice = own_voice.pick(page["device"])
        if not voice:
            return {"can": False, "engine": "device", "name": "", "note": "运行 Anima 的电脑上没有中文声音，可以接一个云端的，或者用 AstrBot 里的"}
        plain, wanted = own_voice.short(voice["name"]), own_voice.short(page["device"])
        return {"can": True, "engine": "device", "name": plain,
                "note": f"你选的「{wanted}」只能在浏览器里用，发到 QQ 的会换成「{plain}」" if wanted and wanted.lower() != plain.lower() else ""}

    def read(self, soul: str) -> dict[str, Any]:
        own, row = self.own(soul), self._row(soul)
        links = self.db.query("SELECT l.voice,l.mode,l.last_recall_at FROM astrbot_links l JOIN app_tokens t ON t.id=l.token_id"
                              " WHERE t.principal_id=? AND t.revoked_at IS NULL AND l.platform='qq' AND substr(t.token_prefix,1,4)='anb_'", (soul,))
        ears = [x for x in links if x["mode"] != "capture"]
        known = {x["voice"] for x in ears}
        where = ("none" if not links else "capture" if not ears else "host" if known == {"host"} else "ready" if known & {"own", "bot"}
                 else "old" if any(x["last_recall_at"] for x in ears) else "new")
        return {"often": row["often"], "source": row["source"], "revision": row["revision"], "own": own, "bot": "bot" in known, "where": where,
                "trouble": row["trouble"], "said_at": row["said_at"]}

    def save(self, soul: str, body: AloudIn) -> dict[str, Any]:
        with self.db.tx():
            self.own(soul)  # Whether there is such a companion.
            if self._row(soul)["revision"] != body.revision:
                raise Conflict("这里刚在别处改过，请看一眼最新的再改")
            self._set(soul, often=body.often, source=body.source, revision=body.revision + 1, trouble="", hushed_at=None, updated_at=utcnow())
        return self.read(soul)

    # ------------------------------------------------------------------ before the answer is written

    def plan(self, soul: str, message: str, can: str, aloud: bool = False) -> Plan:
        """``can`` is what the other side is able to do, ``aloud`` whether the owner spoke this message instead of typing it."""
        wanted, row = asks(message), self._row(soul)
        if can == "host":
            return Plan()  # Every answer is read aloud over there already.
        able = row["often"] != "off" and (can == "bot" if row["source"] == "bot" else can != "" and self.own(soul)["can"])
        if not able:
            return Plan(CANNOT if wanted else "")
        if _NEVER.search(message) and not wanted:
            if row["often"] in ("some", "always"):
                self._set(soul, often="asked", revision=row["revision"] + 1)
            self._set(soul, hushed_at=None, planned_at=None)
            return Plan(STOPPED)
        if wanted:
            reason = "asked"
        elif _HUSH.search(message):
            self._set(soul, hushed_at=utcnow(), planned_at=None, quiet=row["quiet"] + 1)
            return Plan(QUIET if row["often"] != "asked" or self._lately(row, 10) else "")
        else:
            reason = self._of_itself(soul, message, row, aloud)
        self._set(soul, quiet=row["quiet"] + 1, planned_at=utcnow() if reason else None, planned_as=reason, **({"hushed_at": None} if wanted else {}))
        if reason:
            return Plan(("对方想听你的声音。" if wanted else "") + SPOKEN, "asked" if wanted else "free")
        return Plan("你刚才那句是用语音说的，对方听到的是你的声音。" if self._lately(row, 10) else "")

    @staticmethod
    def _lately(row: dict[str, Any], minutes: int) -> bool:
        return bool(row["said_at"]) and moment(utcnow()) - moment(row["said_at"]) < timedelta(minutes=minutes)

    def _of_itself(self, soul: str, message: str, row: dict[str, Any], aloud: bool) -> str:
        if row["hushed_at"] and moment(utcnow()) - moment(row["hushed_at"]) < HUSH or not permitted(message) or _LOSS.search(message):
            return ""
        if aloud:
            return "back"  # Whoever speaks is answered in the same way.
        if row["often"] == "always":
            return "always"
        if row["often"] != "some" or len(message) > 200 or _WORK.search(message):
            return ""
        chance, apart = CHANCE[bool(_WARM.search(message))]
        if row["quiet"] < apart or self.dice.random() >= chance:
            return ""
        state = feelings(self.db, self.owner, soul)
        return "" if any(t["kind"] == "space" for t in state.get("threads", ())) else "some"

    # ------------------------------------------------------------------ after it is written

    def say(self, soul: str, reply: str) -> dict[str, Any] | None:
        """The recording for the answer that was meant to be heard. Once, and only for that one. Without words it is better read."""
        row = self._row(soul)
        if not row["planned_at"] or moment(utcnow()) - moment(row["planned_at"]) > SOON or row["planned_as"] not in LONGEST:
            return None
        self._set(soul, planned_at=None)
        if row["often"] == "off":
            return None
        words = suits(reply, row["planned_as"]) if permitted(reply) else ""
        if not words:
            return {"words": "", "sound": None}  # Better read than heard.
        if row["source"] == "bot":
            self._set(soul, said_at=utcnow(), quiet=0, trouble="")
            return {"words": words, "sound": None}
        if self.own(soul)["engine"] == "device" and not chinese(words):
            return None
        try:
            sound = self.record(soul, words)
        except AnimaError as error:
            log.info("An answer was typed instead of spoken (%s)", type(error).__name__)
            self._set(soul, trouble=str(error)[:200])
            return None
        self._set(soul, said_at=utcnow(), quiet=0, trouble="")
        return {"words": words, "sound": sound}

    def sample(self, soul: str) -> bytes:
        own = self.own(soul)
        if not own["can"]:
            raise PolicyViolation(own["note"])
        return self.record(soul, SAMPLE)

    def record(self, soul: str, words: str) -> bytes:
        """These words in this companion's own voice."""
        if not words:
            raise PolicyViolation("这句话里没有可以读出来的字")
        data, _ = own_voice.tidy(self.speech.record(soul, words))
        if len(data) > MOST_SOUND:
            raise PolicyViolation("这段声音太长了，没有发出去")
        return data

    def lost(self, soul: str, why: str) -> None:
        """It did not arrive, so the companion must not believe that it did."""
        self._set(soul, said_at=None, trouble=TROUBLE[why])
