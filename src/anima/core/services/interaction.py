"""Private cues. Ambiguous mentions are ordinary speech. Only committed web turns may extend a cue."""

from __future__ import annotations

import re
import time
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass
from typing import TYPE_CHECKING

from anima.core.db import Database

if TYPE_CHECKING:
    from anima.core.services.manner import Sign

IDLE = 15 * 60
_QUOTES = {"“": "”", "‘": "’", "「": "」", "『": "』", "《": "》", '"': '"', "'": "'", "\x60": "\x60"}
_STOP = re.compile(
    r"(?:^|[,。!、\s])(?:先|请|好了[, ]*|我们|今天|现在){0,3}(?:停(?:下|一下|止)?|退出|结束|暂停|别闹了|正常说话|说正事|不玩了|算了|恢复日常|回到日常|切回日常)(?:吧|啦|了)?(?:[。,! ]|$)"
    r"|(?:退出|结束|停止|暂停|关掉|关闭|取消|别再|不要再|不用再|切回|恢复)(?:.{0,12})(?:模式|扮演|称呼|叫|这样说|这样聊|正常|日常)"
    r"|(?:模式|扮演|称呼)(?:先|就此|到此)?(?:结束|关闭|停止|暂停|退出|取消|到此为止)|(?:别|不要|不用|不许)(?:再|继续)?(?:当|叫|喊|说|演|这样|开启|进入|用)"
)
_WORK = re.compile(
    r"代码|程序报错|修复|排查|调试|工作任务|说正事|工作模式|回到工作|开始工作|认真点|严肃点|开会|接口设计|"
    r"(?:检查|写|改|审|核对|准备)(?:一下|一份|一篇|个)?(?:需求|报告|程序|论文|作业|ppt|文档|邮件)|\b(?:bug|debug|sql|python)\b",
    re.I,
)
_DISCUSS = re.compile(
    r"举例|例子|示例|例句|规则|暗号|触发|意思|这个词|这句话|这句|这几个字|怎么写|怎么回|怎么翻译|引用|转述|难道|莫非|怎么可能|是不是|什么意思|假如|如果|测试一下|"
    r"指的是|提到|提及|这个称呼|书名|歌词里|(?:他|她|别人|有人|朋友|同学)(?:对我)?(?:说|叫|喊|问)"
)
_DENY = re.compile(r"(?<!特)别|不要|不用|不许|不再|不想(?!我)|并非|不是|禁止|拒绝|不准|不当")
_NO_ADDRESS = re.compile(
    r"(?:别|不要|不许|不准|不用|不想让你|停止|禁止)(?:再|继续|这样|这么|那么){0,2}(?:(?:叫|喊|称呼|称)我|用.{0,12}称呼)"
)
_VOCATIVE = re.compile(r"^(?:喂|嘿|嗨|诶|哎|那个|亲爱的)?[ ,!~]*$")
_CALL = re.compile(r"^[啊呀哇呢啦哦噢嘛~]*(?:[ ,。!?、~:…]|$)")
# A short, unpunctuated address. Bound it on both sides so an observation or the
# beginning of a longer sentence (e.g. a book title or a pet anecdote) stays ordinary speech.
_GREETING = re.compile(
    r"(?:[ ,!~]*你)?(?:真乖|好乖|真听话|真可爱|乖乖?|在不在|在干嘛|早安|晚安|"
    r"过来(?:一下)?|来一下|在吗|听我说|陪我(?:聊聊|说话|一下|一会儿?)?|抱抱我?|"
    r"(?:有没有|想不)?想我了?(?:没有|没)?)"
    r"[啊呀哇呢啦哦噢嘛吗吧诶~。!?… ]*"
)
_ENTER = re.compile(
    r"^(?:请|你|就|现在|从现在起|从现在开始|今天|我想让你|你来|给我|切换到|先|我们|[ ,])*(?:当|做|扮演|变成|切换到|切到|开启|打开|进入|启动|用)(?:一下|我的|一个|一只)?\s*$"
)
_TAIL = re.compile(r"^(?:的)?(?:模式|身份|语气|方式)?(?:跟我聊天|陪我|说话|回答|回应)?(?:吧|啦|哦|呀)?[ 。!,~]*$")


def _outside(message: str) -> str:
    text = unicodedata.normalize("NFKC", message).casefold()
    stack: list[str] = []
    out = []
    for ch in text:
        if stack and stack[-1] == ch:
            stack.pop()
        elif ch in _QUOTES:
            if not stack:
                out.append(" ")
            stack.append(_QUOTES[ch])
        elif not stack:
            out.append(ch)
    return "".join(out).strip()


def declines_address(message: str) -> bool:
    """A refusal takes effect now, without silently rewriting the saved form of address."""
    return bool(_NO_ADDRESS.search(_outside(message)))


def match_sign(signs: list[Sign], message: str, *, serious: bool = False, active: Sign | None = None) -> Sign | None:
    if not signs or len(message) > 2048:
        return None
    text = _outside(message)
    original = unicodedata.normalize("NFKC", message).casefold().strip()
    if not text or _STOP.search(text) or _WORK.search(text):
        return None
    mentioned = False
    for sign in sorted(signs, key=lambda s: -len(s.you)):
        name = unicodedata.normalize("NFKC", sign.you).casefold()
        before, found, after = text.partition(name)
        if not name or not found:
            continue
        mentioned = True
        if _DENY.search(before) or _DENY.search(after) or re.search(r"(?:模式)?(?:结束|退出|停下|暂停|取消|关闭)", after):
            return None
        if serious and sign.until_exit:
            return None
        # Removing an adjacent quote must not turn a fragment into an exact cue.
        if original == name:
            return sign
        if sign.match == "exact" or text == name:
            continue
        if _DISCUSS.search(before + after.split("。", 1)[0]) or re.search(
            r"^(?:模式)?(?:是什么|是指|是|不是|怎么|吗[?。]?$)", after
        ):
            continue
        if sign.match == "contains":
            return sign
        if _VOCATIVE.fullmatch(before) and (_CALL.match(after) or not serious and _GREETING.fullmatch(after)):
            return sign
        if _ENTER.fullmatch(before) and _TAIL.fullmatch(after):
            return sign
    if mentioned or serious or text != original or _DISCUSS.search(text) or _DENY.search(text):
        return None
    return active if active in signs else None


@dataclass(frozen=True)
class Session:
    sign: Sign
    first: tuple[str, str]
    latest: tuple[str, str]
    until: float


@dataclass(frozen=True)
class Decision:
    sign: Sign | None
    previous: Session | None


class Interactions:
    """There is one saved DM thread per companion on an instance. Other hosts only get match_sign."""

    def __init__(self, db: Database):
        self.db = db
        self.now = time.monotonic
        self._live: OrderedDict[str, Session] = OrderedDict()
        self._pending: OrderedDict[str, Decision] = OrderedDict()

    def reset(self, soul: str) -> None:
        with self.db.tx():
            self._live.pop(soul, None)
            self._pending.pop(soul, None)

    def _valid(self, state: Session) -> bool:
        return self.now() < state.until and all(
            self.db.query_one("SELECT 1 FROM raw_events WHERE id=?", (key,)) for key in set(state.first + state.latest)
        )

    def sweep(self) -> None:
        with self.db.tx():
            for soul, state in list(self._live.items()):
                if not self._valid(state):
                    self._live.pop(soul, None)

    def plan(self, soul: str, signs: list[Sign], message: str, serious: bool) -> Decision:
        with self.db.tx():
            # An intervening request (especially an exit) supersedes an earlier call still at the model.
            self._pending.pop(soul, None)
            current = self._live.get(soul)
            if current and (current.sign not in signs or not self._valid(current)):
                self._live.pop(soul)
                current = None
            sign = match_sign(signs, message, serious=serious, active=current.sign if current else None)
            if current and sign is None:
                text = _outside(message)
                if (
                    len(message) <= 2048
                    and not serious
                    and not _WORK.search(text)
                    and not _STOP.search(text)
                    and not _DENY.search(text)
                    and (not text or _DISCUSS.search(text) or text != unicodedata.normalize("NFKC", message).casefold().strip())
                ):
                    return Decision(None, current)  # No prompt and no change to the previous deadline.
                self._live.pop(soul)
                current = None
            decision = Decision(sign, current)
            self._pending[soul] = decision
            if len(self._pending) > 128:
                self._pending.popitem(last=False)
            return decision

    def commit(self, soul: str, decision: Decision, events: tuple[str, str]) -> None:
        with self.db.tx():
            if self._pending.get(soul) is not decision:
                return
            self._pending.pop(soul)
            current = self._live.get(soul)
            if current is not decision.previous or current and not self._valid(current):
                return
            self._live.pop(soul, None)
            if decision.sign and decision.sign.until_exit and all(events):
                start = current.first if current and current.sign == decision.sign else events
                self._live[soul] = Session(decision.sign, start, events, self.now() + IDLE)
                if len(self._live) > 128:
                    self._live.popitem(last=False)
