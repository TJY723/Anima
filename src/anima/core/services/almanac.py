"""The Chinese calendar, solar terms and holidays. Worked out on this computer, so nobody is asked and nothing is sent.

The months come from the calendar Windows ships, checked against true new moons. Browsers differ from it in a few
years: some begin the year 2027 a day late, because that new moon falls four minutes before midnight in Beijing.
"""

from __future__ import annotations

import math
import re
from bisect import bisect_right
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from functools import lru_cache

WEEK = "一二三四五六日"
_BEGIN = date(2020, 1, 25)  # The first day of the lunar year 2020.
# One number for a year: its months of 30 days as bits, and above them the month that comes twice.
_YEARS = (
    38190, 1366, 2741, 21938, 1746, 52901, 1829, 1611, 44183, 3243, 1370, 27350, 2921, 96082, 2898, 2853,
    55883, 2635, 1195, 42331, 1453, 2922, 23378, 3474, 64805, 3365, 2645, 46253, 1206, 1461, 28074, 3785,
    73362, 3730, 3366, 51798, 2647, 1238, 34517, 1877, 1865, 28307, 1683, 62763, 1323, 2651, 46426, 1386,
    2917, 38730, 2890, 72341, 2709, 1325, 51885, 2741, 1450, 35749, 3493, 3402, 31893, 3222, 63822, 1366,
    2741, 46514, 1746, 3749, 36426, 1611, 68759, 1195, 1371, 51926, 2922, 1874, 38693, 2853, 2699, 21659,
)
_MONTHS = "正二三四五六七八九十冬腊"
_TENS = "一二三四五六七八九十"
TERMS = ("小寒", "大寒", "立春", "雨水", "惊蛰", "春分", "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
         "小暑", "大暑", "立秋", "处暑", "白露", "秋分", "寒露", "霜降", "立冬", "小雪", "大雪", "冬至")
_SOLAR = {(1, 1): "元旦", (2, 14): "情人节", (3, 8): "妇女节", (4, 1): "愚人节", (5, 1): "劳动节", (5, 4): "青年节", (6, 1): "儿童节",
          (9, 10): "教师节", (10, 1): "国庆节", (10, 31): "万圣夜", (12, 24): "平安夜", (12, 25): "圣诞节", (12, 31): "跨年夜"}
_LUNAR = {(1, 1): "春节", (1, 15): "元宵节", (2, 2): "龙抬头", (5, 5): "端午节", (7, 7): "七夕", (7, 15): "中元节", (8, 15): "中秋节",
          (9, 9): "重阳节", (12, 8): "腊八节", (12, 23): "小年"}
QUIET = frozenset({"清明节", "中元节"})  # Nobody is wished a happy one.
GREAT = frozenset({"元旦", "除夕", "春节", "元宵节", "端午节", "中秋节"})  # Worth a word of its own.


@dataclass(frozen=True)
class Lunar:
    year: int
    month: int
    leap: bool
    day: int

    def __str__(self) -> str:
        day = ("初" + _TENS[self.day - 1] if self.day <= 10 else "十" + _TENS[self.day - 11] if self.day < 20 else "二十" if self.day == 20
               else "廿" + _TENS[self.day - 21] if self.day < 30 else "三十")
        return ("闰" if self.leap else "") + _MONTHS[self.month - 1] + "月" + day


@lru_cache(maxsize=1)
def _months() -> tuple[list[date], list[tuple[int, int, bool]], date]:
    starts, names, at = [], [], _BEGIN
    for i, packed in enumerate(_YEARS):
        twice = packed >> 13
        for n in range(13 if twice else 12):
            starts.append(at)
            names.append((_BEGIN.year + i, n + 1 if not twice or n < twice else n, bool(twice) and n == twice))
            at += timedelta(days=30 if packed >> n & 1 else 29)
    return starts, names, at


def lunar(day: date) -> Lunar | None:
    starts, names, end = _months()
    if not _BEGIN <= day < end:
        return None
    i = bisect_right(starts, day) - 1
    return Lunar(*names[i], (day - starts[i]).days + 1)


def _sun(jde: float) -> float:
    """Where the sun stands, in degrees. Good to about two minutes of time."""
    t, old, r = (jde - 2451545) / 36525, (jde - 2415020) / 36525, math.radians
    m = r(357.52911 + 35999.05029 * t - .0001537 * t * t)
    return (280.46646 + 36000.76983 * t + .0003032 * t * t
            + (1.914602 - .004817 * t) * math.sin(m) + (.019993 - .000101 * t) * math.sin(2 * m) + .000289 * math.sin(3 * m)
            + .00134 * math.cos(r(153.23 + 22518.7541 * old)) + .00154 * math.cos(r(216.57 + 45037.5082 * old))
            + .002 * math.cos(r(312.69 + 32964.3577 * old)) + .00179 * math.sin(r(350.74 + 445267.1142 * old))
            + .00178 * math.sin(r(231.19 + 20.2 * old)) - .00569 - .00478 * math.sin(r(125.04 - 1934.136 * t))) % 360


@lru_cache(maxsize=8)
def terms(year: int) -> dict[date, str]:
    """The 24 solar terms of a year, by their day in Beijing."""
    found = {}
    for n, name in enumerate(TERMS):
        want, at = (285 + 15 * n) % 360, 2451550 + 365.2422 * (year - 2000) + 15.2184 * n
        for _ in range(8):
            at += ((want - _sun(at) + 180) % 360 - 180) * 365.2422 / 360
        moment = datetime(2000, 1, 1, 12, tzinfo=timezone.utc) + timedelta(days=at - 2451545, hours=8, seconds=-70)
        found[moment.date()] = name
    return found


def _sunday(year: int, month: int, which: int) -> date:
    first = date(year, month, 1)
    return first + timedelta(days=(6 - first.weekday()) % 7 + 7 * (which - 1))


def feasts(day: date) -> list[str]:
    """What is celebrated on this day, the greatest first."""
    found, moon = [], lunar(day)
    if moon and not moon.leap and (name := _LUNAR.get((moon.month, moon.day))):
        found.append(name)
    if moon and (after := lunar(day + timedelta(days=1))) and (after.month, after.day) == (1, 1):
        found.append("除夕")
    if name := _SOLAR.get((day.month, day.day)):
        found.append(name)
    if terms(day.year).get(day) == "清明":
        found.append("清明节")
    if day == _sunday(day.year, 5, 2):
        found.append("母亲节")
    if day == _sunday(day.year, 6, 3):
        found.append("父亲节")
    return sorted(found, key=lambda f: f not in GREAT)


def season(day: date) -> str:
    """The days around the two long holidays are not ordinary ones either."""
    moon = lunar(day)
    if moon and moon.month == 1 and 2 <= moon.day <= 7:
        return "还在过年"
    return "国庆假期" if day.month == 10 and 2 <= day.day <= 7 else ""


def spoken(day: date) -> str:
    """The day in one line, for a model or a page."""
    moon, today = lunar(day), [*feasts(day), *filter(None, [terms(day.year).get(day)])]
    today = [t for t in today if t != "清明"] or ([season(day)] if season(day) else [])
    return (f"{day.year}年{day.month}月{day.day}日，星期{WEEK[day.weekday()]}" + (f"，农历{moon}" if moon else "")
            + (f"，{'、'.join(today)}" if today else ""))


# ---------------------------------------------------------------------- when is that?

_CALLED = {
    "除夕": r"除夕|大年三十|年三十|年夜饭", "春节": r"春节|过年|大年初一|农历新年|新春", "元宵节": r"元宵", "龙抬头": r"龙抬头", "端午节": r"端午",
    "七夕": r"七夕", "中元节": r"中元节|鬼节", "中秋节": r"中秋|月饼节", "重阳节": r"重阳", "腊八节": r"腊八", "小年": r"小年(?!轻|纪|龄)",
    "元旦": r"元旦", "跨年夜": r"跨年", "情人节": r"情人节", "妇女节": r"妇女节|三八节", "劳动节": r"劳动节|五一(?!五|六|七|八|九|个)", "青年节": r"青年节",
    "儿童节": r"儿童节|六一(?!五|六|七|八|九|个)", "教师节": r"教师节", "国庆节": r"国庆|十一(?:假期|长假|黄金周|放假)", "万圣夜": r"万圣",
    "平安夜": r"平安夜", "圣诞节": r"圣诞", "母亲节": r"母亲节", "父亲节": r"父亲节", "清明节": r"清明(?!上河)",
}
_CALLED = {name: re.compile(words) for name, words in _CALLED.items()}
_WHEN = re.compile(r"哪天|哪一天|几号|几月|什么时候|多久|多少天|几天|节气|是不是今天|到了[吗没]")
_TODAY = re.compile(r"农历|阴历|旧历|黄历|节气|(?:今天|今儿|现在|今日).{0,4}(?:几号|几月|星期几|周几|礼拜几|什么日子|什么节)|"
                    r"(?:几号|几月几[号日]|星期几|周几|礼拜几|什么日子|什么节)(?:了|啊|呀|呢|来着)?[?？]?\s*$")


def asks_today(text: str) -> bool:
    return bool(_TODAY.search(text))


def coming(name: str, today: date) -> date | None:
    """The next time, today included. A holiday returns within about a year and a month."""
    for n in range(400):
        day = today + timedelta(days=n)
        if name in feasts(day) or terms(day.year).get(day) == name:
            return day
    return None


def named(text: str, today: date, limit: int = 3) -> list[tuple[str, date]]:
    """Holidays this line is about. A solar term is also a name or a season, so it only counts when somebody asks for its day."""
    names = [name for name, words in _CALLED.items() if words.search(text)]
    if _WHEN.search(text):
        names += [t for t in TERMS if t in text and t != "清明"]
    return [(name, on) for name in names[:limit] if (on := coming(name, today))]
