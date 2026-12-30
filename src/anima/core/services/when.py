"""Reading a time out of an ordinary Chinese sentence, on this computer and without a model.

Everything here works with the owner's wall clock, as plain datetimes without a zone. A time that is
only half said (「明天三点」) is read the way most people mean it, and the companion always says the
result back, so a wrong guess is heard at once.
"""

from __future__ import annotations

import calendar
import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Any

_DIGITS = {c: i for i, c in enumerate("零一二三四五六七八九")} | {"〇": 0, "两": 2, "俩": 2}
_N = r"(?:\d{1,4}|[零〇一二两三四五六七八九十百]{1,5})"
_PART = r"(?:凌晨|清晨|早晨|早上|上午|大早上|中午|正午|午后|下午|傍晚|晚上|夜里|夜晚|半夜|深夜)"
_WEEKDAY = r"(?:周|星期|礼拜)"

_DAY = re.compile(
    r"(?P<rel>大后天|后天|明天|明日|明儿个?|今天|今日|今儿个?|(?=今[早晚夜]|明[早晚])[今明])(?:的)?"
    rf"|(?P<ahead>{_N})\s*(?P<unit>天|周|个?星期|个?礼拜|个?月)(?:之|以)?后"
    r"|(?:(?P<year>\d{4})\s*年\s*)?(?P<month>\d{1,2}|[一二三四五六七八九十]{1,2})\s*月\s*(?P<day>\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]?"
    r"|(?P<nextmonth>下个?月)\s*(?:(?P<nday>\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]|(?P<nend>底))"
    r"|(?:这个?月|本月)?(?:(?P<mday>\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号](?!线|楼|店|馆|门)|(?P<mend>月底))"
    rf"|(?P<weeks>(?:下个?){{0,2}}|这个?|本){_WEEKDAY}(?P<wday>[一二三四五六日天末])"
    r"|(?P<nextweek>下个?(?:周|星期|礼拜))(?![一二三四五六日天末])")
_CLOCK = re.compile(
    rf"(?:(?P<part>{_PART}|(?<=[今明\0])[早晚夜]|(?<![太好最还提])[早晚](?=\s*(?!一点){_N}\s*[点时:]))\s*的?\s*)?"
    rf"(?:(?P<h2>\d{{1,2}})\s*:\s*(?P<m2>[0-5]\d)|(?P<h>{_N})\s*(?:点钟?|时(?![候间不常]))\s*"
    rf"(?:(?P<half>半)|(?P<quarter>[一三])刻|(?P<m>{_N})\s*分?(?!钟)|整)?)(?:左右|前后|多)?")
_ONLY_PART = re.compile(rf"(?P<part>{_PART}|(?<=[今明\0])[早晚夜])")
_SPAN = (rf"(?:(?P<hh>{_N}|\d+\.5)?\s*(?P<hbig>个半|个|半个?)?\s*(?:小时|钟头)(?P<hhalf>半)?)?\s*(?:零|又)?\s*"
         rf"(?:(?P<mm>{_N})\s*(?P<mbig>个半|个)?\s*(?:分钟?|min)|(?P<mk>[一二两三])\s*刻钟)?\s*(?:(?P<ss>{_N})\s*秒钟?)?")
_LATER = re.compile(rf"(?P<lead>(?:再?过|再?等)\s*)?(?=[\d零〇一二两三四五六七八九十百半]){_SPAN}\s*(?P<tail>(?:之|以|过)?后)?")
# 「两点想法」 counts thoughts, not hours.
_POINTS = re.compile(r"\s*(?:小|重要|不同|主要)?的?(?:想法|建议|意见|要求|原因|理由|好处|坏处|问题|看法|疑问|体会|感受|收获|不足|优点|缺点|区别|内容|说明|补充)")
_BEFORE = re.compile(rf"提前\s*(?:(?P<day>[一二两三1-7])\s*天|(?=[\d零〇一二两三四五六七八九十百半]){_SPAN})?(?:一点儿?|一会儿?)?")
_EVERY = re.compile(
    rf"(?P<work>(?:每个?)?工作日(?:的)?)|(?P<wend>每个?周末)"
    rf"|每个?{_WEEKDAY}(?P<days>[一二三四五六日天](?:\s*(?:[、,，和跟与及到至]|{_WEEKDAY})*\s*[一二三四五六日天](?![点个]))*)"
    r"|(?P<monthly>每个?月)\s*(?:(?P<mday>\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]|(?P<mend>底|月底))"
    r"|每年\s*(?P<ymonth>\d{1,2}|[一二三四五六七八九十]{1,2})\s*月\s*(?P<yday>\d{1,2}|[一二三四五六七八九十]{1,3})\s*[日号]"
    rf"|每隔?\s*(?:(?P<n>{_N})\s*个?|(?P<nhalf>半)个?)?\s*(?P<per>小时|钟头|分钟)"
    r"|(?P<daily>每天|每日|天天|(?:每(?=[早晚])))(?:的)?(?P<dpart>(?<=每)[早晚])?")
_JOIN = re.compile(r"\s*(?:[、,，和跟与及]|还有|以及)\s*")

DEFAULT = {"凌晨": 5, "早上": 8, "上午": 10, "中午": 12, "下午": 15, "傍晚": 18, "晚上": 20, "半夜": 24}
_SAME = {"清晨": "早上", "早晨": "早上", "大早上": "早上", "早": "早上", "正午": "中午", "午后": "下午",
         "晚": "晚上", "夜里": "晚上", "夜晚": "晚上", "夜": "晚上", "深夜": "半夜"}
_WAKE = re.compile(r"起床|起来|早起|早班|早课|早操|晨|赶.{0,4}(?:车|飞机)")
WEEK = "一二三四五六日"
SHORTEST = 15  # Minutes between two calls of a reminder that keeps coming back.


@dataclass(frozen=True)
class Found:
    """What was heard: the moments, whether they come back, and what is left of the sentence."""

    at: list[datetime] = field(default_factory=list)
    repeat: list[dict[str, Any]] = field(default_factory=list)
    rest: str = ""
    past: bool = False
    vague: bool = False  # A day without any hour.
    bare: bool = False  # Only an hour, so a correction keeps the day.


def number(text: str) -> int:
    if text.isdigit():
        return int(text)
    total = held = 0
    for c in text:
        if c == "百":
            total, held = total + (held or 1) * 100, 0
        elif c == "十":
            total, held = total + (held or 1) * 10, 0
        else:
            held = _DIGITS[c]
    return total + held


def tidy(text: str) -> str:
    return unicodedata.normalize("NFKC", text)


def _span(m: re.Match[str]) -> timedelta | None:
    """「一个半小时」「半小时」「1.5 小时」「两小时二十分钟」「一刻钟」"""
    g = m.groupdict()
    minutes = 0.0
    if g["hh"] or g["hbig"]:
        minutes += (float(g["hh"]) if g["hh"] and "." in g["hh"] else number(g["hh"]) if g["hh"] else 0) * 60
        if g["hbig"] in ("个半", "半", "半个") or g["hhalf"]:
            minutes += 30
        elif g["hbig"] == "个" and not g["hh"]:
            return None
    if g["mm"]:
        minutes += number(g["mm"])
    if g["mk"]:
        minutes += number(g["mk"]) * 15
    seconds = number(g["ss"]) if g["ss"] else 0
    return timedelta(minutes=minutes, seconds=seconds) if minutes or seconds else None


def _on(year: int, month: int, day: int) -> date | None:
    try:
        return date(year, month, day)
    except ValueError:
        return None


def _month_day(year: int, month: int, day: int) -> date:
    """The 31st of a shorter month is its last day."""
    year, month = year + (month - 1) // 12, (month - 1) % 12 + 1
    return date(year, month, min(day, calendar.monthrange(year, month)[1]))


def _day(m: re.Match[str], today: date) -> tuple[date | None, bool]:
    """The day meant, and whether the same words can also mean the next such day."""
    g = m.groupdict()
    if g["rel"]:
        return today + timedelta(days={"今": 0, "明": 1, "后": 2, "大": 3}[g["rel"][0]]), False
    if g["ahead"]:
        n = number(g["ahead"])
        if g["unit"].endswith("月"):
            return _month_day(today.year, today.month + n, today.day), False
        return today + timedelta(days=n if g["unit"] == "天" else n * 7), False
    if g["month"]:
        month, day = number(g["month"]), number(g["day"])
        if g["year"]:
            return _on(int(g["year"]), month, day), False
        found = _on(today.year, month, day)
        return (found if found and found >= today else _on(today.year + 1, month, day)), False
    if g["nextmonth"]:
        return _month_day(today.year, today.month + 1, 31 if g["nend"] else number(g["nday"])), False
    if g["mend"]:
        return _month_day(today.year, today.month, 31), False
    if g["mday"]:
        day = number(g["mday"])
        if not 1 <= day <= 31:
            return None, False
        found = _month_day(today.year, today.month, day)
        return (found if found >= today else _month_day(today.year, today.month + 1, day)), False
    if g["nextweek"]:
        return today + timedelta(days=7 - today.weekday()), False
    wanted = 5 if g["wday"] == "末" else 6 if g["wday"] == "天" else WEEK.index(g["wday"])
    monday = today - timedelta(days=today.weekday())
    if g["weeks"].startswith("下"):
        return monday + timedelta(days=7 * g["weeks"].count("下") + wanted), False
    if g["weeks"]:
        return monday + timedelta(days=wanted), False
    return today + timedelta(days=(wanted - today.weekday()) % 7), True


def _clock(m: re.Match[str]) -> tuple[str, int, int] | None:
    g = m.groupdict()
    part = _SAME.get(g["part"] or "", g["part"] or "")
    if g["h2"]:
        hour, minute = int(g["h2"]), int(g["m2"])
    else:
        hour = number(g["h"])
        minute = 30 if g["half"] else number(g["quarter"]) * 15 if g["quarter"] else number(g["m"]) if g["m"] else 0
    return (part, hour, minute) if hour <= 24 and minute < 60 else None


def _hour(part: str, hour: int) -> int:
    """The hour counted from midnight of the day meant. Past 24 belongs to the night after it."""
    if hour > 12 or not part:
        return hour
    if part == "下午" or part == "傍晚":
        return hour + 12 if hour < 12 else 12
    if part == "中午":
        return hour + 12 if hour < 5 else hour
    if part == "晚上":
        return 24 if hour == 12 else hour + 12 if hour >= 5 else hour + 24
    if part == "半夜":
        return 24 if hour == 12 else hour + 12 if hour >= 9 else hour + 24
    return 0 if part == "凌晨" and hour == 12 else hour


def _at(day: date, hour: int, minute: int) -> datetime:
    return datetime(day.year, day.month, day.day) + timedelta(hours=hour, minutes=minute)


def _settle(clock: tuple[str, int, int], day: date | None, again: bool, now: datetime, wake: bool, rise: bool) -> datetime:
    part, hour, minute = clock
    today = now.date()
    if part or hour > 12 or hour == 0:
        full = _hour(part, hour)
        if part in ("晚上", "半夜") and full > 24 and now.hour < 5 and (day is None or day == today):
            full -= 24  # Said in the small hours, 「晚上三点」 is the night we are in.
        found = _at(day or today, full, minute)
        if found <= now and (day is None or again):
            found += timedelta(days=7 if again else 1)
        return found
    if day is None or day == today and not again:
        days = [today] if day else [today, today + timedelta(days=1)]
        ahead = [_at(d, h, minute) for d in days for h in ((hour, hour + 12) if hour < 12 else (12, 24))]
        ahead = [x for x in ahead if x > now]
        if rise:  # Getting up is a morning thing, apart from a nap.
            ahead = [x for x in ahead if x.hour < 12 or x - now < timedelta(hours=4)] or ahead
        for x in ahead:
            # Nobody means four in the morning, unless it is already that late or they have to get up.
            if 6 <= x.hour or x.hour == 0 and hour == 12 or now.hour < 5 and x - now < timedelta(hours=5) or wake and x.hour >= 4:
                return x
        return ahead[0] if ahead else _at(today, hour, minute)
    found = _at(day, hour if hour > 6 or wake and hour >= 4 else hour + 12, minute)
    return found + timedelta(days=7) if again and found <= now else found


def _weekly(text: str) -> list[int]:
    marks = re.sub(_WEEKDAY + r"|\s", "", text).replace("天", "日")
    days: set[int] = set()
    for i, c in enumerate(marks):
        if c in WEEK:
            here = WEEK.index(c)
            days.add(here)
            if i > 1 and marks[i - 1] in "到至" and marks[i - 2] in WEEK:
                first = WEEK.index(marks[i - 2])
                days.update(range(first, here + 1) if first <= here else [*range(first, 7), *range(here + 1)])
    return sorted(days)


def next_after(repeat: dict[str, Any], after: datetime, *, quiet: tuple[int, int] = (22, 8)) -> datetime:
    """The next time a repeated reminder is due, strictly later than ``after``."""
    kind = repeat["kind"]
    if kind == "every":
        found = after + timedelta(minutes=repeat["minutes"])
        start, end = quiet
        asleep = (start <= found.hour < end) if start <= end else (found.hour >= start or found.hour < end)
        if asleep:
            morning = found.replace(hour=end, minute=0, second=0, microsecond=0)
            return morning if morning > found else morning + timedelta(days=1)
        return found
    hour, minute = (int(x) for x in repeat["at"].split(":"))
    if kind == "monthly" or kind == "yearly":
        for step in range(3):
            if kind == "monthly":
                day = _month_day(after.year, after.month + step, repeat["day"])
            else:
                day = _month_day(after.year + step, repeat["month"], repeat["day"])
            if (found := _at(day, hour, minute)) > after:
                return found
    days = repeat.get("days") or range(7)
    for step in range(9):
        day = after.date() + timedelta(days=step)
        if day.weekday() in days and (found := _at(day, hour, minute)) > after:
            return found
    raise ValueError("no next time")


def read(text: str, now: datetime, *, wake: bool = False) -> Found | None:
    """Find a time in a sentence. ``now`` is the owner's wall clock."""
    text = tidy(text)
    rise = bool(_WAKE.search(text))
    wake = wake or rise
    cut: list[tuple[int, int]] = []

    def rest(*more: tuple[int, int]) -> str:
        left, last = [], 0
        for a, b in sorted([*cut, *more]):
            left.append(text[last:max(a, last)])
            last = max(b, last)
        return "\0".join([*left, text[last:]])

    early = timedelta()
    if m := _BEFORE.search(text):
        early = timedelta(days=number(m["day"])) if m["day"] else _span(m) or timedelta(minutes=15)
        cut.append(m.span())

    def left() -> str:
        """What was read already is blanked, so that 「周五八点」 is never fifty-eight o'clock."""
        chars = list(text)
        for a, b in cut:
            chars[a:b] = "\0" * (b - a)
        return "".join(chars)

    if not early:
        for m in _LATER.finditer(text):
            if (m["lead"] or m["tail"]) and (span := _span(m)):
                cut.append(m.span())
                return Found([(now + span).replace(microsecond=0)], rest=rest())

    every = _EVERY.search(text)
    if every:
        cut.append(every.span())
        if every["per"]:
            n = 1 if not every["n"] else number(every["n"])
            minutes = 30 if every["nhalf"] else n * (1 if every["per"] == "分钟" else 60)
            repeat = {"kind": "every", "minutes": max(SHORTEST, min(minutes, 24 * 60))}
            return Found([(now + timedelta(minutes=repeat["minutes"])).replace(second=0, microsecond=0)], [repeat], rest())

    day, again = None, False
    if not every:
        for m in _DAY.finditer(left()):
            day, again = _day(m, now.date())
            if day is None:
                return None
            cut.append(m.span())
            break

    clocks: list[tuple[str, int, int]] = []
    end = -1
    for m in _CLOCK.finditer(left()):
        if m["h"] and _POINTS.match(text[m.end():]):
            continue
        if m["h"] == "一" and not (m["part"] or m["half"] or m["quarter"]) and _a_little(text, m, bool(cut)):
            continue
        if clocks and not _JOIN.fullmatch(text[end:m.start()]):
            if re.fullmatch(r"\s*[到至~-]\s*", text[end:m.start()]):
                cut.append((end, m.end()))  # 「三点到五点」 starts at three.
                end = m.end()
            continue
        if clock := _clock(m):
            part = clock[0] or (every["dpart"] and _SAME[every["dpart"]] if every else "") or (clocks[-1][0] if clocks else "")
            clocks.append((part or "", *clock[1:]))
            cut.append((end if len(clocks) > 1 else m.start(), m.end()))
            end = m.end()
    vague = not clocks
    if vague:
        only = _ONLY_PART.search(left())
        part = only["part"] if only else every["dpart"] if every else None
        if only:
            cut.append(only.span())
        if part:
            clocks, vague = [("", DEFAULT[_SAME.get(part, part)], 0)], False
        elif day is None and not every:
            return None
        else:
            clocks = [("", 9, 0)]

    repeats: list[dict[str, Any]] = []
    if every:
        for part, hour, minute in clocks[:4]:
            hour = _hour(part, hour) if part or hour > 12 else hour if hour > 5 or wake and hour >= 4 or hour == 0 else hour + 12
            at = f"{hour % 24:02d}:{minute:02d}"
            if every["work"]:
                repeats.append({"kind": "weekly", "days": [0, 1, 2, 3, 4], "at": at})
            elif every["wend"]:
                repeats.append({"kind": "weekly", "days": [5, 6], "at": at})
            elif every["days"]:
                repeats.append({"kind": "weekly", "days": _weekly(every["days"]), "at": at})
            elif every["monthly"]:
                on = 31 if every["mend"] else number(every["mday"])
                if not 1 <= on <= 31:
                    return None
                repeats.append({"kind": "monthly", "day": on, "at": at})
            elif every["ymonth"]:
                if not _on(2024, number(every["ymonth"]), number(every["yday"])):
                    return None
                repeats.append({"kind": "yearly", "month": number(every["ymonth"]), "day": number(every["yday"]), "at": at})
            else:
                repeats.append({"kind": "daily", "at": at})
        return Found([next_after(r, now) for r in repeats], repeats, rest(), vague=vague)

    if vague and day == now.date():
        return Found(rest=rest(), vague=True)  # 「今天提醒我」 leaves the hour open.
    found = [_settle(c, day, again, now, wake, rise) for c in clocks[:4]]
    at = [x - early for x in found]
    if early and at[0] <= now < found[0]:
        at = found  # Too late to be early, so on the dot.
    return Found(at, rest=rest(), past=at[0] <= now, vague=vague, bare=day is None)


def _a_little(text: str, m: re.Match[str], dated: bool) -> bool:
    """「早一点」「有一点事」 are not one o'clock."""
    before, after = text[:m.start()].rstrip(), text[m.end():].lstrip()
    if re.match(r"\s*(?:整|钟)", after) or m[0].endswith(("整", "钟")):
        return False
    if re.match(r"[儿也都]|(?:事|东西|时间|钱|水|药)", after) or re.search(r"[早晚快慢多少好有差吃喝买带做的了]$", before):
        return True
    return bool(before) and not dated and not re.search(r"[，,。；;！!？?\s\0到在]$", before)


def words(at: datetime, now: datetime) -> str:
    """How a moment is said back: 「明天（12月29日 周二）15:00」."""
    ahead = (at.date() - now.date()).days
    near = {0: "今天", 1: "明天", 2: "后天"}.get(ahead)
    on = ("" if at.year == now.year or ahead < 90 else f"{at.year}年") + f"{at.month}月{at.day}日 周{WEEK[at.weekday()]}"
    return (f"{near} " if ahead == 0 else f"{near}（{on}）" if near else on + " ") + f"{at:%H:%M}"


def repeats(repeat: dict[str, Any]) -> str:
    kind = repeat["kind"]
    if kind == "every":
        minutes = repeat["minutes"]
        return "每小时" if minutes == 60 else f"每 {minutes // 60} 小时" if minutes % 60 == 0 else f"每 {minutes} 分钟"
    if kind == "daily":
        return f"每天 {repeat['at']}"
    if kind == "weekly":
        days = repeat["days"]
        named = {(0, 1, 2, 3, 4): "工作日", (5, 6): "每周末", (0, 1, 2, 3, 4, 5, 6): "每天"}.get(tuple(days))
        return (named or "每" + "、".join("周" + WEEK[d] for d in days)) + f" {repeat['at']}"
    if kind == "monthly":
        return ("每月最后一天" if repeat["day"] == 31 else f"每月 {repeat['day']} 号") + f" {repeat['at']}"
    return f"每年 {repeat['month']} 月 {repeat['day']} 日 {repeat['at']}"
