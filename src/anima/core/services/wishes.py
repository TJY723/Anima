"""Hearing 「提醒我」 in what the owner says: what they want to be reminded of, and what to do about it.

Read on this computer without a model, so that a reminder is kept whether or not one is connected.
When in doubt nothing is kept: a companion that asks 「几点？」 is better than one that rings by mistake.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field, replace
from datetime import datetime, timedelta
from typing import Literal

from anima.core.services.when import Found, read, tidy

LONGEST = 300
_CALL = r"(?:提醒(?:一?下|一声)?我|(?P<call>叫|喊|催)(?:一?下|一声|醒)?我|(?P<tell>通知|敲)我)"
_ASK = re.compile(_CALL + r"(?!们|了|过|的)")
_AFTER_CALL = re.compile(r"$|[\s,，。.!！?？~\0]|[起去吃出睡做上下开回写看喝一打洗接拿取交买复学练收关跑运健休集抢订签给换喂把准早吧哈啊哦呀]")
_SET = re.compile(r"(?:帮我|给我|帮忙|替我)?(?:设|定|订|加|建|弄|来)(?:置|立)?(?:一?个|上|一下)?(?P<in>[^，。！？,.!?\n]{0,40}?)的?(?:提醒|闹钟)(?!我)")
# Each piece can be read in one way only. 请你 beside 你, or 嗯+ inside a repetition, would take minutes on 请你请你请你….
_POLITE = (r"(?:(?:你|您|到时候?|到点|记得|记着|别忘了?|不要忘了?|千万|麻烦|请|帮我|帮忙|能不能|可不可以|可以|能|会|要|得|再|就|来|给我|一定|务必|顺便"
           r"|然后|那|对了|晚点儿?|待会儿?|等会儿?|过会儿?|等?一会儿?|稍后|回头|随时|都|也)[，,\s]*)*")
_PLAIN = re.compile(r"(?:^|[，。！？,.!?;；\s])(?:[^，。！？,.!?\n]{1,10}(?:的时候|时|以后|之后|之前|后|前))?" + _POLITE + _CALL)
_TAIL = r"(?:一下|一声|下)?(?:[吧啊哈哦呀呢嘛吗啦呗噢喔~]|好吗|好不好|行吗|行不行|可以吗|谢谢你?|拜托了?)*"
_OTHERS = re.compile(
    r"(?:他|她|它|妈妈?|爸爸?|老师|同学|同事|朋友|老板|领导|手机|闹钟|系统|软件|有人|别人|大家|医生|客服|短信|日历|公司|学校|那边|人家"
    r"|单位|群里|导师|教练|房东|客户|物业|快递员?|总是|老是|一直|经常)们?[^，。！？,.!?\n]{0,8}?(?:提醒|叫|喊|催|通知|敲)(?:一?下|一声)?我")
_TOLD = re.compile(r"(?:昨天|昨晚|前天|上次|上周|上个月|刚才|刚刚|以前|之前|曾经|那天|谢谢|多谢|感谢|幸好|还好|幸亏|多亏|亏得|怎么|为什么|[没不](?:会|再|来|去)?)"
                   r"[^，。！？,.!?\n]{0,10}?(?:提醒|叫|喊|催|通知|敲)(?:一?下|一声)?我")
_LONG_GONE = re.compile(r"昨天|昨晚|昨日|前天|上周|上个?(?:星期|礼拜|月)|去年")
_STOP = re.compile(
    r"(?:不用|不要|不必|别|甭|无需|用不着)(?:再|继续|来)*(?:提醒|叫|喊|催)|(?:取消|删掉|删除|删了|撤销|关掉|去掉|停掉)[^，。！？,.!?\n]{0,20}(?:提醒|闹钟)"
    r"|(?:提醒|闹钟)[^，。！？,.!?\n]{0,10}(?:取消|删掉|删除|删了|撤销|关掉|去掉|停掉|不用了|不要了|算了)")
_ALL = re.compile(r"全部|所有|都|全")
_LIST = re.compile(
    r"(?:有|记了|记着|设了|定了|记下)[^，。！？,.!?\n]{0,8}(?:提醒|闹钟)(?:吗|没有?|么|呢|[?？]|$)|(?:提醒|闹钟)[^，。！？,.!?\n]{0,6}(?:有哪些|有什么|列表|都有|有几|多少)"
    r"|(?:哪些|什么|几个|几条)[^，。！？,.!?\n]{0,4}(?:提醒|闹钟)|(?:提醒|闹钟)(?:列表|清单)")
_MOVE = re.compile(r"改成|改到|改为|改一?下|换成|换到|推迟到|提前到|挪到|延到|不对|不是|错了|说错|应该是|我说的是")
_SHIFT = re.compile(r"(?:推迟|延后|延迟|往后[推挪延]?|晚)(?=\s*[\d一二两三四五六七八九十半])")
_AGAIN = re.compile(r"(?:再|过|等|晚|待|一会|稍后|回头)[^，。！？,.!?\n]{0,12}(?:提醒|叫|喊|说|催)|^(?:再|等我?|再等我?|再过|过)[^，。！？,.!?\n]{0,10}$")
_SOON = re.compile(r"等?一?会儿?|待会儿?|过会儿?|等一?下")
_LATER = re.compile(r"晚点儿?|稍后|回头|晚些|再等等")
_NEVER_MIND = re.compile(r"^(?:算了|不用了?|不要了?|没事了?|不必了?|取消)[吧啊哈了，,。.!！~\s]*$")

_HELLO = re.compile(r"^(?:亲爱的|宝贝|宝宝|老婆|老公|亲|嗨|喂|hi|hello|哎|诶|欸|那个|对了|对|好[的了吧]?|[嗯哦啊]|行|ok|话说|就是|麻烦|拜托|请)+$", re.I)
_LEAD = re.compile(
    r"^(?:[\s,，。.!！?？、:：;；~\-—\"“”「」]|我们?(?!的)|咱们?|得(?!到)|需要|想要|要(?!是)|会(?!议|场)|还(?=有|要|得)|应该|打算|准备要|就(?=要|得|是)|是(?=要|得)|记得|别忘了?|到时候?|那时候?|那会儿?|的时候|时候"
    r"|之前|以前|大概|左右|前后|(?:到|在|等)(?=\s|$)|的(?!士)|你|请|帮我|麻烦|说(?=一?声|一?下))+")
_TRAIL = re.compile(
    r"(?:[\s,，。.!！?？、:：;；~\"“”「」]|的时候|的话|之前|[呢吧啊哈哦呀哟喔啦呗嘛吗噢]|好吗|好不好|行吗|行不行|可以吗|谢谢你?|拜托了?|别忘了?|不要忘了?|千万别忘了?|记得|记住|一下(?=$)"
    r"|到时候|然后|(?:^|\s)(?:等?到|在|等)$)+$")


@dataclass(frozen=True)
class Wish:
    """One thing to be reminded of. No time means it still has to be asked for."""

    what: str
    found: Found | None

    @property
    def ready(self) -> bool:
        return bool(self.found and self.found.at and not self.found.past)


@dataclass(frozen=True)
class Heard:
    kind: Literal["set", "ability", "stop", "list", "move", "again", "never_mind", "time"]
    wishes: list[Wish] = field(default_factory=list)
    found: Found | None = None
    shift: timedelta | None = None
    everything: bool = False
    what: str = ""


def clean(text: str) -> str:
    text = re.sub(r"\s+", " ", text.replace("\0", ""))
    previous = None
    while text != previous:
        previous = text
        text = _TRAIL.sub("", _LEAD.sub("", text))
    return "" if _HELLO.match(text) else text[:120]


def _what(rest: str, name: str) -> str:
    """What is left once the time and the asking are taken out. Words after the asking come first."""
    ask = _ASK.search(rest)
    if ask:
        before, after = rest[:ask.start()], rest[ask.end():]
    elif made := _SET.search(rest):
        before, after = rest[:made.start()], made["in"] + "，" + rest[made.end():]
    else:
        before, after = rest, ""
    after = re.sub(r"^\0*" + _TAIL, "", after)
    after = re.split(r"[。！？!?;；\n]", after)[0]
    said = [c for c in re.split(r"[，,]", after) if clean(c)]
    if said:
        return clean("，".join(said))
    calls = {name, name[-2:]} if len(name) > 1 else {name}
    for part in reversed(re.split(r"[，,。！？!?;；\n]", before)):
        if (text := clean(part)) and text not in calls and not re.fullmatch(_POLITE, text):
            return text
    return ""


def _groups(text: str) -> list[str]:
    """「三点提醒我开会，五点提醒我接孩子」 are two wishes, 「明天三点有个会，记得提醒我」 is one."""
    groups, now = [""], datetime(2026, 1, 1, 12)
    for clause in re.findall(r"[^，,。！？!?;；\n]+[，,。！？!?;；\n]*", text):
        current = groups[-1]
        if _asks(current) and read(current, now) and read(clause, now):
            groups.append(clause)
        else:
            groups[-1] += clause
    return [g for g in groups if _asks(g)]


def _asks(text: str) -> bool:
    return bool(_ASK.search(text) or _SET.search(text))


def _one(text: str, now: datetime, name: str, day: str) -> Wish | None:
    ask = _ASK.search(text)
    if _OTHERS.search(text) or _TOLD.search(text) and not re.search(r"能不|可不|是不|要不", text):
        return None
    called = bool(ask and (ask["call"] or ask["tell"]))
    found = read(text, now, wake=called)
    if found and day and found.bare and not found.repeat:
        found = replace(read(day + text, now, wake=called) or found, rest=found.rest)
    if called:
        # 「叫我小雨」 is about a name, 「公司叫我三点去」 tells a story. The time comes first in a wish.
        if not found or not read(text[:ask.start()], now, wake=True) or not _AFTER_CALL.match(re.sub(r"^\0", "", text[ask.end():])):
            return None
    if not found and not _SET.search(text) and not _PLAIN.search(text):
        return None
    return Wish(_what(found.rest if found else text, name), found)


def listen(message: str, now: datetime, name: str = "") -> Heard | None:
    """What the owner wants with reminders in this message, if anything. ``now`` is their wall clock."""
    text = tidy(message).strip()
    if not text or len(text) > LONGEST:
        return None
    if _NEVER_MIND.match(text):
        return Heard("never_mind")
    stop = _STOP.search(text)
    if stop and "忘" not in text[max(0, stop.start() - 2):stop.end()] and not (_MOVE.search(text) and read(text, now)):
        found = read(text, now)
        named = found.rest if found else text
        named = re.sub(r"取消|删掉|删除|删了|撤销|关掉|去掉|停掉|提醒|闹钟|叫|喊|催|那个|这个|那条|这条|全部|所有|不用|不要|不必|无需|用不着|算了|继续"
                       r"|(?<=\0)的|[把别甭再都我了的]", "", named)
        return Heard("stop", found=found, everything=bool(_ALL.search(text)), what=clean(named))
    if _LIST.search(text) and not read(text, now):
        return Heard("list")
    if _MOVE.search(text) and not _ASK.search(text):
        if found := read(text, now):
            return Heard("move", found=found)
    if (m := _SHIFT.search(text)) and len(text) <= 30 and not _ASK.search(text):
        sharp = now.replace(second=0, microsecond=0)  # Half an hour is thirty minutes, whatever the second hand says.
        if (found := read("过" + text[m.end():], sharp)) and found.at:
            return Heard("move", shift=found.at[0] - sharp)
    if len(text) <= 24 and _AGAIN.search(text) and not re.search(r"提醒我.{2,}[^吧啊哈哦呀呢嘛吗啦]$", text):
        found = read(text, now)
        soon = 10 if _SOON.search(text) else 30 if _LATER.search(text) else 0
        if found and found.at and not found.repeat:
            return Heard("again", found=found, wishes=wishes_in(text, now, name))
        if soon:
            return Heard("again", shift=timedelta(minutes=soon), wishes=wishes_in(text, now, name))
    if wishes := wishes_in(text, now, name):
        first = wishes[0]
        if not first.found and not first.what and re.search(r"[吗么?？]\s*$", text):
            return Heard("ability")
        return Heard("set", wishes=wishes)
    if len(text) <= 40 and (found := read(text, now)):
        return Heard("time", found=found, what=clean(found.rest))
    return None


def wishes_in(text: str, now: datetime, name: str) -> list[Wish]:
    found: list[Wish] = []
    day = ""
    for group in _groups(text)[:5]:
        if _LONG_GONE.search(group) and not re.search(r"下|明|后天", group):
            continue
        if wish := _one(group, now, name, day):
            found.append(wish)
            if wish.found and wish.found.at and not wish.found.bare and not wish.found.repeat:
                day = f"{wish.found.at[0].month}月{wish.found.at[0].day}日"
    return found


def wants(message: str) -> bool:
    """Whether someone asks to be reminded, for places where a companion cannot do it."""
    heard = listen(message, datetime(2026, 1, 1, 12))
    return bool(heard and heard.kind in ("set", "ability"))


def about_reminders(lines: list[tuple[str, str]]) -> list[int]:
    """Which of these (role, text) lines are about nothing but a reminder, together with the answers to them."""
    found, on = [], False
    for i, (role, text) in enumerate(lines):
        if role == "user":
            heard = listen(text, datetime(2026, 1, 1, 12))
            # 「明天三点」 on its own only answers TA's question while a reminder is being talked about.
            on = bool(heard and (on if heard.kind in ("time", "never_mind") and not heard.what else _nothing_else(text)))
        if on:
            found.append(i)
    return found


def _nothing_else(text: str) -> bool:
    """「下周三妈妈生日，提醒我买礼物」 says something worth keeping besides the wish."""
    now = datetime(2026, 1, 1, 12)
    for clause in re.split(r"[，,。！？!?;；\n]+", tidy(text)):
        if _asks(clause) or any(p.search(clause) for p in (_STOP, _LIST, _MOVE, _SHIFT, _AGAIN)):
            continue
        found = read(clause, now)
        if clean(found.rest if found else clause):
            return False
    return True
