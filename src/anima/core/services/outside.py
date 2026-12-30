"""The day outside: what is celebrated, and the weather in a city the owner chose.

Dates and holidays are worked out here and are never sent anywhere. The weather comes from Open-Meteo, only
after a city was chosen, and the request holds nothing but that position. The worker fetches it now and then;
a conversation only ever reads what is already here, so it never waits for the network.
"""

from __future__ import annotations

import json
import logging
import re
import threading
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from anima.core.db import Database, utcnow
from anima.core.errors import AnimaError, NotFound
from anima.core.services import almanac, cities
from anima.core.services.pen import Here, moment

log = logging.getLogger("anima.outside")
KEY = "outside.place"
FORECAST = "https://api.open-meteo.com/v1/forecast"
SEARCH = "https://geocoding-api.open-meteo.com/v1/search"
FRESH = timedelta(hours=3)
STALE = timedelta(hours=12)  # Older than this is not known any more.
AGAIN = timedelta(minutes=20)
DAYS = 7
WEEK = almanac.WEEK

# A weather code of the WMO: the word for it, what it looks like, and how much it matters.
_CODES: dict[int, tuple[str, str, int]] = {
    0: ("晴", "clear", 0), 1: ("晴", "clear", 0), 2: ("多云", "cloud", 0), 3: ("阴", "grey", 0), 45: ("雾", "fog", 0), 48: ("雾", "fog", 0),
    51: ("毛毛雨", "rain", 1), 53: ("毛毛雨", "rain", 1), 55: ("小雨", "rain", 2), 56: ("冻毛毛雨", "rain", 4), 57: ("冻毛毛雨", "rain", 4),
    61: ("小雨", "rain", 3), 63: ("中雨", "rain", 5), 65: ("大雨", "rain", 7), 66: ("冻雨", "rain", 7), 67: ("冻雨", "rain", 7),
    71: ("小雪", "snow", 5), 73: ("中雪", "snow", 6), 75: ("大雪", "snow", 8), 77: ("米雪", "snow", 4),
    80: ("阵雨", "rain", 3), 81: ("阵雨", "rain", 5), 82: ("强阵雨", "rain", 8), 85: ("阵雪", "snow", 5), 86: ("强阵雪", "snow", 7),
    95: ("雷雨", "storm", 7), 96: ("雷雨夹冰雹", "storm", 9), 99: ("雷雨夹冰雹", "storm", 9),
}
_PARTS = ((7, 12, "上午"), (12, 18, "下午"), (18, 23, "晚上"))

_SKY = re.compile(
    r"天气|气温|温度|(?:几|多少)度|下[着了过起]?(?:点|场|大|小|暴)?[雨雪]|[雨雪](?:停|天|下得|好大|太大)|(?:大|小|暴|阵|雷)[雨雪]|[带打撑拿没有]伞|雨伞|淋[雨湿]|"
    r"降温|升温|回暖|台风|寒潮|雾霾|大雾|出太阳|大太阳|晴天|阴天|刮风|风[好太很真]大|外面|出门|出去(?:玩|走|逛|吃)|"
    r"(?:今天|明天|后天|周末|外面|这天|最近|那边|这边).{0,3}[好太很真]?(?:冷|热|暖和|凉快|闷)|(?:冷|热)(?:不冷|不热|吗|死)|穿(?:什么|啥|多少|几件|厚|薄|少|多)|秋裤|羽绒服|加衣"
)
_ASKS = re.compile(
    r"天气.{0,6}(?:怎么样|怎样|如何|好不好|好吗|预报|呢|咋样|[?？])|(?:什么|啥)天气|(?:几|多少)度|气温(?:多少|是)|冷不冷|热不热|(?:冷|热|暖和)吗|"
    r"(?:会|要|有没有|有|在|还)?下(?:不下)?[雨雪](?:吗|嘛|么|没|不|[?？])|(?:会不会|要不要|是不是|有没有).{0,3}(?:下[雨雪]|带伞|降温)|带伞(?:吗|么|[?？])|穿(?:什么|啥|多少|几件)"
)
_LATER = re.compile(r"大?后天|周|星期|礼拜|几天|下个?月|假期|过几")
_GREETING = re.compile(r"^\s*(?:早|早安|早上好|早呀|中午好|下午好|晚上好|你好|嗨|哈喽|在吗|起床了|醒了)[呀啊哦呢啦么~～!！。.\s]*")
_SUN = re.compile(r"晒(?!干的|过的|黑)|日光|阳光|看?日落|看?日出|夕阳|晚霞|朝霞|看星星|星空|赏月|看月亮")
_OPEN = re.compile(r"散步|遛弯|野餐|露营|爬山|登山|徒步|骑(?:行|车|单车)|跑步|晨跑|夜跑|慢跑|放风筝|钓鱼|划船|踏青|写生|浇花|逛(?:公园|集市|夜市|早市)|河边|湖边|海边|公园|院子里|露台|天台")
_SHELTER = re.compile(r"伞|雨衣|屋檐|窗|室内|屋里|家里|车站|廊|听雨|看雨|看雪|雪人|踩雪|扫雪|铲雪")
# These days are for some people and not for others. Nobody is told that one is theirs.
_FOR_SOME = frozenset({"情人节", "妇女节", "青年节", "儿童节", "教师节", "母亲节", "父亲节"})

# How a great holiday may look in somebody's day, and the words that show a line is about it.
_KEEPING = {"元旦": ("换上新日历", "元旦|新年|新的一年"), "除夕": ("贴春联、做年夜饭", "除夕|年夜|守岁|新年|过年"), "春节": ("煮饺子、出门拜年", "春节|新年|过年|新春|大年"),
            "元宵节": ("煮一碗元宵", "元宵|汤圆|花灯"), "端午节": ("包粽子、挂艾草", "端午|粽|艾草|龙舟"), "中秋节": ("切一块月饼", "中秋|月饼|月亮|赏月|团圆")}


class WeatherError(AnimaError):
    """The weather service could not be reached, or its answer made no sense."""


class Place(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=40)
    region: str = Field(default="", max_length=60)
    lat: float = Field(ge=-90, le=90, allow_inf_nan=False)
    lon: float = Field(ge=-180, le=180, allow_inf_nan=False)

    @field_validator("name", "region")
    @classmethod
    def plain(cls, value: str) -> str:
        if re.search(r"[\n\r<>{}]", value):
            raise ValueError("地名里有不能用的字符")
        return value

    @field_validator("lat", "lon")
    @classmethod
    def rough(cls, value: float) -> float:
        return round(value, 1) + 0.0  # About ten kilometres. Enough for the weather, and no address. No minus zero.


class YoursIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    place: Place | None


class OutsideIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    mode: Literal["same", "own", "off"]
    place: Place | None = None

    @model_validator(mode="after")
    def whole(self) -> OutsideIn:
        if self.mode == "own" and not self.place:
            raise ValueError("请先选一座 TA 住的城市")
        return self


class CityIn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    q: str = Field(min_length=1, max_length=40)


def spot(place: dict[str, Any]) -> str:
    return f"{place['lat']:.1f},{place['lon']:.1f}"


def _warm(value: float) -> str:
    """Said the way people say it. A minus sign is easily read as a dash, also by a model and by a voice."""
    return f"零下 {-round(value)} 度" if round(value) < 0 else f"{round(value)} 度"


def _told(value: float) -> str:
    """The same after a Chinese word, where only a figure wants a space."""
    return ("" if round(value) < 0 else " ") + _warm(value)


def _degrees(low: float, high: float) -> str:
    if round(low) == round(high):
        return _warm(low)
    return f"{round(low)} 到 {_warm(high)}" if round(low) >= 0 else f"{_warm(low)}到{_told(high)}"


class Sky:
    """One saved forecast. Hours are told by the clock of that city."""

    def __init__(self, saved: dict[str, Any]) -> None:
        self.shift = int(saved["shift"])  # Seconds east of UTC.
        self.days = {d["day"]: d for d in saved["days"]}
        self.hours: dict[str, dict[str, Any]] = {h["at"]: h for h in saved["hours"]}

    def clock(self, at: datetime) -> datetime:
        return at.astimezone(timezone(timedelta(seconds=self.shift)))

    def day_there(self, at: datetime) -> date:
        """Which day it is there. It may still be yesterday in that city."""
        return self.clock(at).date()

    def now(self, at: datetime) -> dict[str, Any] | None:
        hour = self.hours.get(f"{self.clock(at):%Y-%m-%dT%H:00}")
        if not hour:
            return None
        word, look, _ = _CODES.get(hour["code"], ("", "", 0))
        return {"word": word, "look": look, "temp": round(hour["temp"])}

    def _wet(self, hour: dict[str, Any] | None) -> bool:
        return bool(hour) and hour["code"] > 50 and hour["rain"] >= .1

    def _within(self, day: date, start: int = 7, end: int = 23) -> list[tuple[int, dict[str, Any]]]:
        return [(h, found) for h in range(start, end) if (found := self.hours.get(f"{day.isoformat()}T{h:02d}:00"))]

    def day(self, day: date, since: int = 7) -> dict[str, Any] | None:
        """What the waking hours of a day are like. Rain at four in the morning is not a rainy day."""
        whole, hours = self.days.get(day.isoformat()), self._within(day, max(7, since))
        if not whole or not hours and since <= 7:
            return None
        wet = [(h, x) for h, x in hours if self._wet(x)]
        dry = Counter(_CODES.get(x["code"], ("", "", 0))[:2] for h, x in hours if not self._wet(x) and x["code"] <= 50)
        word, look = dry.most_common(1)[0][0] if dry else ("", "")
        rain = sum(x["rain"] for _, x in wet)
        text = word
        if wet:
            worst = max((_CODES.get(x["code"], ("雨", "rain", 3)) for _, x in wet), key=lambda c: c[2])
            when = [name for a, b, name in _PARTS if any(a <= h < b for h, _ in wet)]
            text = (f"{word}，" if word and len(when) < 3 else "") + ("一整天" if len(when) == 3 else "和".join(when)) + "有" + worst[0]
            if worst[1] == "storm" or worst[2] > 1:
                word, look = worst[0], worst[1]
        if whole["wind"] >= 39:
            text += "，风很大"
        return {"day": day, "word": word, "look": look, "min": round(whole["min"]), "max": round(whole["max"]), "wet": bool(wet) and rain >= .3,
                "rain": rain, "hours": len(wet), "text": f"{text}，{_degrees(whole['min'], whole['max'])}".lstrip("，")}

    def unlike_yesterday(self, day: date) -> str:
        """Only a real change is worth a word."""
        today, before = self.days.get(day.isoformat()), self.days.get((day - timedelta(days=1)).isoformat())
        if not today or not before:
            return ""
        change = today["max"] - before["max"]
        if change <= -8 or change >= 10:
            return f"最高气温从{_told(before['max'])}{'降' if change < 0 else '升'}到{_told(today['max'])}"
        if today["max"] >= 37 > before["max"]:
            return f"最高有 {_warm(today['max'])}，很热"
        return ""

    def suits(self, day: date, at: str, doing: str) -> bool:
        """Whether something can be done outside at this hour. Whatever is not known does not stand in the way."""
        hour = int(at[:2])
        near = [h for _, h in self._within(day, max(0, hour - 1), hour + 2)]
        if not near:
            return True
        wet = any(self._wet(h) and _CODES.get(h["code"], ("", "", 3))[2] > 1 for h in near)
        if _SUN.search(doing):  # Not behind a window either.
            return not wet and min(h["code"] for h in near) <= 2
        return not wet or not _OPEN.search(doing) or bool(_SHELTER.search(doing))


class OutsideService:
    def __init__(self, db: Database, *, transport: httpx.BaseTransport | None = None) -> None:
        self.db = db
        self.transport = transport
        self._busy = threading.Lock()
        self._retry: dict[str, datetime] = {}
        self._told: dict[str, date] = {}

    # ------------------------------------------------------------------ where

    def yours(self) -> dict[str, Any] | None:
        row = self.db.query_one("SELECT value_json FROM settings WHERE key=?", (KEY,))
        return json.loads(row["value_json"]) if row else None

    def _own(self, soul: str) -> dict[str, Any]:
        row = self.db.query_one("SELECT mode,place_json FROM soul_outside WHERE soul_id=?", (soul,))
        return {"mode": row["mode"], "place": json.loads(row["place_json"] or "null")} if row else {"mode": "same", "place": None}

    def _places(self, soul: str) -> tuple[dict[str, Any] | None, dict[str, Any] | None]:
        """Where the companion lives, and where the owner does. Both are empty for one that does not look out."""
        own = self._own(soul)
        if own["mode"] == "off":
            return None, None
        yours = self.yours()
        return (own["place"] if own["mode"] == "own" else yours), yours

    def _known(self, soul: str) -> None:
        if not self.db.query_one("SELECT 1 FROM principals WHERE id=? AND kind IN ('character','agent','app') AND archived_at IS NULL", (soul,)):
            raise NotFound("未找到这位伙伴")

    def set_yours(self, body: YoursIn) -> None:
        with self.db.tx() as c:
            if body.place:
                c.execute("INSERT INTO settings(key,value_json,updated_at) VALUES (?,?,?) ON CONFLICT(key)"
                          " DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at",
                          (KEY, json.dumps(body.place.model_dump(), ensure_ascii=False), utcnow()))
            else:
                c.execute("DELETE FROM settings WHERE key=?", (KEY,))
        self._retry.clear()

    def set_own(self, soul: str, body: OutsideIn) -> None:
        self._known(soul)
        # A city chosen earlier stays, so that switching back does not mean looking for it again.
        place = body.place.model_dump() if body.place else self._own(soul)["place"]
        with self.db.tx() as c:
            c.execute("INSERT INTO soul_outside(soul_id,mode,place_json,updated_at) VALUES (?,?,?,?) ON CONFLICT(soul_id) DO UPDATE SET"
                      " mode=excluded.mode,place_json=excluded.place_json,updated_at=excluded.updated_at",
                      (soul, body.mode, json.dumps(place, ensure_ascii=False) if place else None, utcnow()))
        self._retry.clear()

    def search(self, text: str) -> dict[str, Any]:
        """This computer's own list first. Only a name that is not on it is looked up elsewhere."""
        if near := cities.find(text):
            return {"found": near, "asked": False}
        found, seen = [], set()
        for r in self._get(SEARCH, {"name": cities.bare(text, "省市区县"), "count": 20, "language": "zh", "format": "json"}).get("results") or []:
            code, people = str(r.get("feature_code") or ""), r.get("population") or 0
            if not (code in ("PPLC", "PPLA", "PPLA2", "PPLA3") or code.startswith("PPL") and people >= 20_000):
                continue
            country = {"TW": "台湾", "HK": "香港", "MO": "澳门"}.get(r.get("country_code")) or str(r.get("country") or "")
            region = " ".join(dict.fromkeys(filter(None, [country if r.get("country_code") != "CN" else "", str(r.get("admin1") or "")
                                                           if r.get("country_code") not in ("TW", "HK", "MO") else ""])))
            try:
                place = Place(name=str(r.get("name") or "")[:40], region="" if region == r.get("name") else region[:60], lat=r["latitude"], lon=r["longitude"]).model_dump()
            except (KeyError, ValueError):
                continue
            if (place["name"], place["region"]) not in seen:
                seen.add((place["name"], place["region"]))
                found.append(place)
        return {"found": found[:8], "asked": True}

    # ------------------------------------------------------------------ asking for the weather

    def _get(self, url: str, params: dict[str, Any]) -> dict[str, Any]:
        """The request holds a position or a place name. It says nothing about this computer or its owner."""
        try:
            with httpx.Client(transport=self.transport, timeout=12, follow_redirects=False) as client:
                r = client.get(url, params=params, headers={"User-Agent": "Anima", "Accept": "application/json"})
            if r.status_code != 200 or len(r.content) > 400_000 or not isinstance(found := r.json(), dict):
                raise WeatherError("天气服务这会儿没有答复，请稍后再试")
            return found
        except (httpx.HTTPError, ValueError):
            raise WeatherError("连不上天气服务，请检查网络后再试") from None

    def _fetch(self, place: str) -> None:
        lat, lon = place.split(",")
        found = self._get(FORECAST, {
            "latitude": lat, "longitude": lon, "timezone": "auto", "past_days": 1, "forecast_days": DAYS,
            "daily": "temperature_2m_max,temperature_2m_min,wind_speed_10m_max", "hourly": "temperature_2m,weather_code,precipitation"})
        try:
            d, h = found["daily"], found["hourly"]
            sky = {
                "shift": int(found["utc_offset_seconds"]),
                "days": [{"day": date.fromisoformat(day).isoformat(), "max": float(a), "min": float(b), "wind": float(w or 0)} for day, a, b, w in
                         zip(d["time"], d["temperature_2m_max"], d["temperature_2m_min"], d["wind_speed_10m_max"], strict=True)
                         if a is not None and b is not None],
                "hours": [{"at": datetime.fromisoformat(at).strftime("%Y-%m-%dT%H:00"), "temp": float(t), "code": int(code), "rain": float(rain or 0)}
                          for at, t, code, rain in zip(h["time"], h["temperature_2m"], h["weather_code"], h["precipitation"], strict=True)
                          if t is not None and code is not None]}
            if not sky["days"] or not sky["hours"]:
                raise ValueError
        except (KeyError, TypeError, ValueError):
            raise WeatherError("天气服务的答复读不懂，请稍后再试") from None
        with self.db.tx() as c:
            c.execute("INSERT OR REPLACE INTO weather(spot,sky_json,fetched_at) VALUES (?,?,?)",
                      (place, json.dumps(sky, separators=(",", ":")), utcnow()))

    def _wanted(self) -> set[str]:
        souls = self.db.query("SELECT p.id FROM principals p WHERE p.kind IN ('character','agent','app') AND p.archived_at IS NULL")
        return {spot(place) for row in souls for place in self._places(row["id"]) if place}

    def tick(self, cancel: threading.Event | None = None) -> None:
        """Called by the worker. Nobody has to be talking, and no model is involved."""
        now, wanted = moment(utcnow()), self._wanted()
        if not self._busy.acquire(blocking=False):
            return
        try:
            saved = {r["spot"]: moment(r["fetched_at"]) for r in self.db.query("SELECT spot,fetched_at FROM weather")}
            if gone := set(saved) - wanted:
                with self.db.tx() as c:
                    c.executemany("DELETE FROM weather WHERE spot=?", [(s,) for s in gone])
            for place in sorted(wanted):
                if cancel and cancel.is_set():
                    return
                if place in saved and timedelta(0) <= now - saved[place] < FRESH or now < self._retry.get(place, now):
                    continue
                try:
                    self._fetch(place)
                    self._retry.pop(place, None)
                except WeatherError:
                    log.info("The weather could not be read")
                    self._retry[place] = now + AGAIN
        finally:
            self._busy.release()

    def _sky(self, place: dict[str, Any] | None) -> Sky | None:
        row = self.db.query_one("SELECT sky_json,fetched_at FROM weather WHERE spot=?", (spot(place),)) if place else None
        if not row or not timedelta(minutes=-5) <= moment(utcnow()) - moment(row["fetched_at"]) < STALE:
            return None
        return Sky(json.loads(row["sky_json"]))

    # ------------------------------------------------------------------ what the pages show

    def _look(self, place: dict[str, Any], here: Here) -> dict[str, Any] | None:
        sky = self._sky(place)
        now, day = (sky.now(here.now), sky.day(sky.day_there(here.now))) if sky else (None, None)
        if not sky or not now or not day:
            return None
        return {"name": place["name"], "now": now, "text": day["text"], "min": day["min"], "max": day["max"], "wet": day["wet"],
                "away": abs(sky.shift - here.local().utcoffset().total_seconds()) >= 1800, "clock": f"{sky.clock(here.now):%H:%M}"}

    def page(self, soul: str, here: Here) -> dict[str, Any]:
        """For the first page: the day by the other calendar, what it is, and the weather where TA lives."""
        moon, place = almanac.lunar(here.today), self._places(soul)[0]
        return {"lunar": str(moon) if moon else "", "today": [t for t in self._today(here.today) if t != "清明"],
                "weather": self._look(place, here) if place else None}

    def read(self, soul: str, here: Here) -> dict[str, Any]:
        self._known(soul)
        own, yours = self._own(soul), self.yours()
        places = [p for p in dict.fromkeys(map(json.dumps, filter(None, self._places(soul))))]
        looks = [self._look(json.loads(p), here) for p in places]
        return {"yours": yours, **own, "weather": [w for w in looks if w],
                "trouble": "暂时没有取到天气，过一会儿会自己再试" if places and not all(looks) else ""}

    # ------------------------------------------------------------------ for the one who writes a day

    @staticmethod
    def _today(day: date) -> list[str]:
        term = almanac.terms(day.year).get(day)
        return [*almanac.feasts(day), *([term] if term else [])]

    def for_day(self, soul: str, here: Here) -> list[str]:
        """Holidays and weather for an imagined day, as plain facts."""
        today, lines = here.today, ["今天是 " + almanac.spoken(here.today) + "。"]
        if almanac.QUIET & set(self._today(today)):
            lines.append("这是安静的日子，不热闹庆祝。")
        for name in great(today)[:1]:
            lines.append(f"今天过节，安排里放一件过节的事，合你的设定就行，例如{_KEEPING[name][0]}。")
        place = self._places(soul)[0]
        sky = self._sky(place)
        day = sky.day(today) if sky else None
        if day:
            lines.append(f"外面（{place['name']}，你住的城市）：{day['text']}。" + (f"{change}。" if (change := sky.unlike_yesterday(today)) else ""))
        return lines

    def suits(self, soul: str, here: Here) -> Any:
        sky = self._sky(self._places(soul)[0])
        return lambda at, doing: sky.suits(here.today, at, doing) if sky else True

    # ------------------------------------------------------------------ in a private chat with the owner

    def for_turn(self, soul: str, message: str, here: Here) -> str:
        """Only what this message is about, or what makes today special. The caller must ensure a private conversation with the owner."""
        today, greeted = here.today, bool(_GREETING.search(message))
        parts = [self._feasts(soul, message, today, greeted), self._weather(soul, message, here, greeted)]
        return "\n".join(filter(None, parts))

    def _feasts(self, soul: str, message: str, today: date, greeted: bool) -> str:
        lines, special = [], [t for t in self._today(today) if t != "清明"]
        named = almanac.named(message, today)
        asked = almanac.asks_today(message)
        if asked or named:
            lines.append(f"今天是 {almanac.spoken(today)}。")
        elif special and (greeted or self._told.get(soul) != today):
            lines.append(f"今天是{'、'.join(special)}（{today.month}月{today.day}日" + (f"，农历{moon}" if (moon := almanac.lunar(today)) else "") + "）。"
                         "合适时自然提一句，说过就不重复；不要编造和对方一起过节的事。")
        if lines and special:
            self._told[soul] = today
            if almanac.QUIET & set(special):
                lines.append("这是安静的日子，不说「快乐」。")
            if _FOR_SOME & set(special):
                lines.append("这个节不一定和对方有关，别认定。")
        for name, on in named:
            left = (on - today).days
            when = "就是今天" if not left else "就是明天" if left == 1 else f"还有 {left} 天"
            lines.append(f"- {name}：{on.year}年{on.month}月{on.day}日，星期{WEEK[on.weekday()]}，{when}")
        if named and re.search(r"放假|放几天|调休|上班", message):
            lines.append("放几天假、怎么调休以当年的通知为准，你不知道就直说。")
        return "\n".join(lines)

    def _weather(self, soul: str, message: str, here: Here, greeted: bool) -> str:
        about, asks = bool(_SKY.search(message)), bool(_ASKS.search(message))
        if not about and not asks and not greeted:
            return ""
        home, yours = self._places(soul)
        places = [(home, "你和对方都在" if home == yours else "你住在"), *([(yours, "对方在")] if yours and yours != home else [])]
        lines = []
        for place, whose in places:
            sky = self._sky(place)
            day, now = (sky.day(there), sky.now(here.now)) if sky and (there := sky.day_there(here.now)) else (None, None)
            if not day or not now:
                continue
            if not about and not asks:
                change = sky.unlike_yesterday(there)
                if place is home and (day["wet"] or change):
                    lines.append(f"外面（{place['name']}）今天{day['text']}" + (f"；{change}" if change else "") + "。想提就顺口提一句，不用播报。")
                continue
            clock = sky.clock(here.now)
            lines.append(f"{whose}{place['name']}" + (f"（那边现在 {clock:%H:%M}）" if clock.utcoffset() != here.local().utcoffset() else "") + "：")
            lines.append(f"- 现在：{now['word']}，{_warm(now['temp'])}")
            for n in range(DAYS if _LATER.search(message) else 2):
                on = there + timedelta(days=n)
                if found := sky.day(on):
                    name = ("今天", "明天", "后天")[n] if n < 3 else f"{on.month}月{on.day}日"
                    change = sky.unlike_yesterday(on) if n < 2 else ""
                    lines.append(f"- {name}（星期{WEEK[on.weekday()]}）：{found['text']}" + (f"；{change}" if change else ""))
        if about or asks:
            other = next((name for name in sorted(cities.NAMES, key=len, reverse=True)
                          if name in message and not any(p and p["name"] == name for p, _ in places)), "")
            if lines:
                lines.insert(0, "外面的天气（真实的预报）：")
                lines.append("用自己的话说一两句就好，别像播报；这里没有的不要编。" + (f"你不知道{other}的天气。" if other else ""))
            elif asks:
                return "天气：不知道。不要编造温度、下雨这些情况，照实回答，例如「我看不到外面，你那边怎么样？」"
        return "\n".join(lines)

    # ------------------------------------------------------------------ worth a word of its own

    def worth_saying(self, soul: str, here: Here) -> tuple[str, str, date] | None:
        """Rain that starts today or a sudden change, in the owner's own city. Told as (what kind, words, until which day)."""
        yours = self._places(soul)[1]
        sky = self._sky(yours)
        if not sky:
            return None
        today, hour, where = here.today, here.local().hour, yours["name"]
        ahead, before = sky.day(today, since=hour + 1), sky.day(today - timedelta(days=1))
        if ahead and ahead["hours"] >= 2 and hour < 17 and ahead["rain"] >= 1 and not (before and before["wet"]):
            return ("snow" if ahead["look"] == "snow" else "rain"), f"{where}今天{ahead['text']}", today
        if hour < 12 and (change := sky.unlike_yesterday(today)):
            return "change", f"{where}今天{change}", today
        tomorrow = today + timedelta(days=1)
        if hour >= 15 and (change := sky.unlike_yesterday(tomorrow)):
            return "change", f"{where}明天{change}", tomorrow
        return None


def great(day: date) -> list[str]:
    """Holidays that deserve a first word, the greatest first."""
    return [f for f in almanac.feasts(day) if f in almanac.GREAT]


def feast_line(name: str) -> tuple[str, str]:
    """What a first word on this day has to get across, and how to tell that it did."""
    return f"今天是{name}，说一句应景的话。不编造和对方一起过节的事", _KEEPING[name][1]


def sky_line(kind: str) -> tuple[str, str]:
    return {"rain": ("要下雨了，提醒对方出门带伞", "雨|伞|淋"), "snow": ("要下雪了，提醒对方路上当心、穿暖和", "雪|路滑|穿"),
            "change": ("气温变得快，提醒对方按冷热加减衣服", "冷|热|凉|暖|温|度|穿|衣")}[kind]
