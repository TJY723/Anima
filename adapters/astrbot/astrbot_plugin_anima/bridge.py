"""Standalone client for one revocable Anima pairing. No AstrBot imports or disk access."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import unicodedata
from dataclasses import dataclass, field
from time import monotonic
from urllib.parse import urlsplit

import httpx

CODE = re.compile(r"abp_[A-Za-z0-9_-]{32}")
CREDENTIAL = re.compile(r"anb_[A-Za-z0-9_-]{32}")
HASH = re.compile("[a-f0-9]{64}")
PICTURES = (b"GIF", b"\x89PN", b"RIF", b"\xff\xd8\xff")
SOUNDS = (b"RIFF", b"OggS", b"ID3", b"\xff\xfb", b"\xff\xf3", b"\xff\xf2")
STICKER_LINE = re.compile(r"stl_[A-Za-z0-9]{10,40}")
# Standalone package. Keep in sync with the paired chat policy in Anima.
_PRIVATE = re.compile(
    r"\x00|\x60{3}|~~~|-----BEGIN |(?:access[ _-]?)?(?:token|secret|passwd|authorization|cookie)\s*[:=]|"
    r"(?:^|[\s'\"=:])(?:[a-z]:[\\/]|/(?:home|Users|root)/)|\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{8,}|"
    r"\.env\b|ssh-(?:ed25519|rsa)|密码|验证码|密钥|口令|api[_ -]?key|password|bearer\s+\S+|"
    r"(?:anm_|anb_|abp_|adp_|adh_|sk-)[a-z0-9_-]{12,}|"
    r"(?:别|不要|不用|不必|请勿|禁止|不许)(?:再|给我|把这[句条段](?:话|内容)?)?"
    r"(?:记|留|保存|存下|存档|存储|记录|回忆|同步|(?:存|写|放)(?:进|入|到)(?:长期|你的)?记忆)|"
    r"(?:don't|do not|don’t) (?:remember|save|store|record|log|retain|sync|recall)|"
    r"\b(?:incognito|off the record)\b|临时对话|无痕模式",
    re.I,
)


def create_http_client() -> httpx.AsyncClient:
    # Uvicorn closes idle sockets at five seconds. Retire them earlier so
    # a new turn cannot race that close. Never replay a pairing or a write.
    limits = httpx.Limits(max_connections=100, max_keepalive_connections=20, keepalive_expiry=2.5)
    return httpx.AsyncClient(trust_env=False, follow_redirects=False, timeout=2.5, limits=limits)


class Refused(Exception):
    """Safe, fixed diagnostics. Never include transport errors, user input or response bodies."""


class Declined(Refused):
    """Anima's own words about a step on TA's page. Shown there, never written to a log."""


def _plain(value: object) -> str:
    return " ".join(value.split())[:200] if isinstance(value, str) else ""


def skip_text(text: str) -> bool:
    value = unicodedata.normalize("NFKC", text).lstrip()
    return not value or value.startswith(("/", "!")) or bool(_PRIVATE.search(value))


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def identity_tag(key: str, platform: str, adapter: str, sender: str) -> str:
    return hmac.digest(key.encode(), f"{platform}\n{adapter}\n{sender}".encode(), "sha256").hex()


def group_tag(key: str, platform: str, adapter: str, group: str) -> str:
    return identity_tag(key, platform, adapter, group + "\ngroup")


@dataclass(frozen=True, repr=False)
class Endpoint:
    base: str
    code: str = field(repr=False)
    binding: str

    @classmethod
    def parse(cls, value: str) -> Endpoint:
        bad = Refused("请重新从 Anima 复制完整的专属配对串，远程地址需使用 HTTPS")
        parts = value.split()
        if len(parts) != 3 or parts[0] != "anima1" or not CODE.fullmatch(parts[2]):
            raise bad
        url, code = parts[1:]
        if any(x in url for x in ("@", "#", "?", "\\", "%")) or len(url) > 400:
            raise bad
        try:
            parsed = urlsplit(url)
            host = parsed.hostname
            port = parsed.port
        except ValueError:
            raise bad from None
        if (
            not host
            or parsed.path not in ("", "/")
            or port == 0
            or parsed.netloc.endswith(":")
            or parsed.scheme not in ("http", "https")
        ):
            raise bad
        # Only loopback and the exact service name on an operator-controlled Compose
        # network may use plaintext. Never accept substring or suffix matches.
        if (
            parsed.scheme == "http"
            and host not in ("localhost", "127.0.0.1", "::1")
            and url.rstrip("/") != "http://anima:8730"
        ):
            raise bad
        base = url.removesuffix("/")
        try:
            target = httpx.URL(base)
            if target.host.lower() != host or target.port == 0:
                raise bad
        except (httpx.InvalidURL, ValueError, UnicodeError):
            raise bad from None
        return cls(base, code, _digest(base + "\n" + code))


class Bridge:
    def __init__(self, target: Endpoint, client: httpx.AsyncClient):
        self.target = target
        self.client = client
        self.key = ""
        self.adapter = ""
        self.platform = ""
        self.accounts: set[str] = set()
        self.groups: set[str] = set()
        self.persona = ""
        self.deliver = False
        self.stickers: set[str] = set()
        self.reminders: set[str] = set()
        self.voice: set[str] = set()
        # When Anima next has a reminder for this bot, on the clock of ``monotonic``.
        self.due: float | None = None
        self.room_open = False
        self.name = ""
        self.mode = ""

    def forget(self) -> None:
        self.accounts.clear()
        self.groups.clear()
        self.persona = ""
        self.deliver = False
        self.stickers.clear()
        self.reminders.clear()
        self.voice.clear()
        self.due = None
        self.room_open = False

    async def _request(self, route: str, payload: dict | None = None, *, most: int = 65536, patience: float | None = None) -> dict:
        headers = {"X-Anima-Client": "astrbot"}
        if route == "access/astrbot":
            headers["X-Anima-Pairing"] = self.target.code
        else:
            if not self.key:
                raise Refused("请先完成配对")
            headers["Authorization"] = "Bearer " + self.key
        try:
            async with self.client.stream(
                "POST" if payload is not None else "GET",
                self.target.base + "/api/" + route,
                headers=headers,
                json=payload,
                follow_redirects=False,
                **({"timeout": httpx.Timeout(3, read=patience)} if patience else {}),
            ) as response:
                if response.status_code in (401, 403):
                    self.forget()
                    raise Refused("授权不可用，请核对配对有效期、绑定账号和读写权限")
                if not response.is_success:
                    raise Refused(f"服务未接受本次操作（HTTP {response.status_code}）")
                raw = bytearray()
                async for part in response.aiter_bytes():
                    if len(part) + len(raw) > most:
                        raise Refused("响应过大，已停止")
                    raw.extend(part)
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise Refused("服务返回格式不正确")
            return parsed
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, OSError, RecursionError):
            raise Refused("无法连接 Anima，请检查服务地址、证书或网络") from None

    async def connect(self, saved: str = "") -> str:
        # Preserve the last snapshot during a concurrent refresh. Each turn still
        # rechecks membership after its own status request and on the server.
        if saved and self.key != saved:
            self.forget()
            self.key = saved
        if not self.key:
            self.key = (await self._request("access/astrbot", {})).get("token", "")
        if not isinstance(self.key, str) or not CREDENTIAL.fullmatch(self.key):
            self.key = ""
            raise Refused("配对未完成，请重新生成配对串")
        status = await self._request("v1/astrbot/status")
        accounts = status.get("accounts")
        # Older servers know neither groups nor personas.
        groups, persona = status.get("groups", []), status.get("persona", "")
        platform, adapter, mode = status.get("platform"), status.get("adapter_id"), status.get("mode")
        if (
            not isinstance(accounts, list)
            or len(accounts) > 64
            or not all(isinstance(x, str) and HASH.fullmatch(x) for x in accounts)
            or not isinstance(groups, list)
            or len(groups) > 32
            or not all(isinstance(x, str) and HASH.fullmatch(x) for x in groups)
            or not isinstance(persona, str)
            or len(persona) > 1000
            or platform not in ("qq", "wechat")
            or not isinstance(adapter, str)
            or not adapter
            or mode not in ("both", "recall", "capture")
        ):
            raise Refused("请核对 Anima 与插件版本")
        self.platform, self.adapter, self.mode = platform, adapter, mode
        self.accounts, self.groups, self.persona = set(accounts), set(groups), persona
        self.deliver = status.get("deliver") is True
        theirs = status.get("stickers")
        self.stickers = {x for x in theirs if isinstance(x, str)} & self.accounts if isinstance(theirs, list) else set()
        heard = status.get("voice")
        self.voice = {x for x in heard if isinstance(x, str)} & self.accounts if isinstance(heard, list) else set()
        asked = status.get("reminders") if isinstance(status.get("reminders"), dict) else {}
        who = asked.get("who")
        self.reminders = {x for x in who if isinstance(x, str)} & self.accounts if isinstance(who, list) else set()
        self._next(asked)
        self.room_open = status.get("room") is True
        self.name = _plain(status.get("name"))[:80]
        return self.key

    async def room(self, do: str, data: dict | None = None, tz: int = 0, sender: str = "") -> dict:
        """One step in the companion's room. A model may be writing, so this waits longer than a chat turn."""
        if not self.key:
            raise Refused("请先完成配对")
        body = {"do": do, "tz": tz, "data": data or {}} | ({"sender_tag": sender} if sender else {})
        try:
            async with self.client.stream(
                "POST", self.target.base + "/api/v1/astrbot/room", json=body, follow_redirects=False,
                headers={"X-Anima-Client": "astrbot", "Authorization": "Bearer " + self.key},
                timeout=httpx.Timeout(5, read=150),
            ) as response:
                raw = bytearray()
                async for part in response.aiter_bytes():
                    if len(part) + len(raw) > (12_000_000 if do == "try_aloud" else 3_000_000):
                        raise Refused("响应过大，已停止")
                    raw.extend(part)
                if response.status_code == 404 and b'"http_404"' in raw:
                    raise Declined("Anima 的版本还没有这个页面，请先更新 Anima")
                if response.status_code == 401:
                    raise Declined("授权已经失效，请重新配对")
                if 300 <= response.status_code < 400:
                    raise Refused("服务未接受本次操作")
            parsed = json.loads(raw)
            if not isinstance(parsed, dict):
                raise Refused("服务返回格式不正确")
            if not response.is_success:
                raise Declined(_plain(parsed.get("message")) or "Anima 没有接受这次操作")
            return parsed
        except httpx.ReadTimeout:
            raise Declined("模型写得太久了，这次先停下。可以过一会儿再看") from None
        except (httpx.HTTPError, httpx.InvalidURL, ValueError, OSError, RecursionError):
            raise Refused("无法连接 Anima，请确认它正在运行") from None

    async def owner_home(self, homes: list[str]) -> str:
        known = [tag for tag in homes if _digest(tag) in self.accounts][:64]
        found = (await self._request("v1/astrbot/home", {"adapter_id": self.adapter, "homes": known})).get("to")
        return found if found in known else ""

    def accept(self, platform: str, adapter: str, sender: str) -> str | None:
        if (
            not self.accounts
            or self.platform != platform
            or self.adapter != adapter
            or not sender
            or len(sender) > 160
            or any(c.isspace() for c in sender)
        ):
            return None
        tag = identity_tag(self.key, platform, adapter, sender)
        return tag if _digest(tag) in self.accounts else None

    def accept_group(self, platform: str, adapter: str, group: str) -> str | None:
        if not self.groups or self.platform != platform or self.adapter != adapter or not group.isdigit():
            return None
        tag = group_tag(self.key, platform, adapter, group)
        return tag if _digest(tag) in self.groups else None

    def _message(self, tag: str, text: str, group: str = "") -> dict:
        known = _digest(group) in self.groups if group else _digest(tag) in self.accounts
        if not known or skip_text(text) or len(text) > 4096:
            raise Refused("当前消息不参与记忆")
        body = dict(platform=self.platform, adapter_id=self.adapter, sender_tag=tag, message=text)
        return body | (dict(audience="group", group_tag=group) if group else dict(audience="dm"))

    def _next(self, answer: dict) -> None:
        """Anima counts in whole seconds, so asking a moment later finds the reminder already said."""
        wait = answer.get("next")
        self.due = monotonic() + wait + 1.5 if type(wait) is int and wait >= 0 else None

    def may_remind(self, tag: str) -> bool:
        return _digest(tag) in self.reminders

    def may_speak(self, tag: str) -> bool:
        """A recording goes to the owner's own chat only."""
        return _digest(tag) in self.voice

    async def recall(self, tag: str, text: str, group: str = "", message_id: str = "", voice: str = "", spoken: bool = False) -> tuple[str, str]:
        """What to know for this answer, and whether it is meant to be heard: '', 'asked' or 'free'."""
        if self.mode not in ("recall", "both"):
            raise Refused("未开启召回")
        # Only a server that knows about stickers is told that one can follow.
        more: dict = {"stickers": True} if not group and self.may_send(tag) else {}
        if message_id and not group and self.may_remind(tag):
            more["remind"] = message_id
        if voice and not group and self.may_speak(tag):
            more["voice"] = voice
            if spoken:
                more["spoken"] = True
        result = await self._request("v1/astrbot/recall", self._message(tag, text, group) | more)
        if "remind" in more:
            self._next(result)
        value = result.get("context")
        if not isinstance(value, str) or len(value) > 3000:
            raise Refused("跳过无效的记忆内容")
        way = result.get("voice") if "voice" in more else ""
        return value, way if way in ("asked", "free") else ""

    async def waiting(self, homes: list[str], busy: bool) -> tuple[str, str, str] | None:
        """A first word the companion would like to say: its id, the words, and whose private chat it is for."""
        known = [tag for tag in homes if _digest(tag) in self.accounts][:64]
        body = {"adapter_id": self.adapter, "homes": known, "busy": busy}
        answer = await self._request("v1/astrbot/outbox", body)
        self._next(answer)
        note = answer.get("note")
        if note is None:
            return None
        if not isinstance(note, dict) or not all(isinstance(note.get(k), str) and note[k] for k in ("id", "text", "to")):
            raise Refused("请核对 Anima 与插件版本")
        # The owner asked for a reminder, in these words and for this moment.
        asked = note["id"].startswith("rmc_")
        if note["to"] not in known or len(note["text"]) > 400 or not asked and (busy or skip_text(note["text"])):
            raise Refused("跳过了一句不合适的话")
        return note["id"], note["text"], note["to"]

    async def arrived(self, note: str, arrived: bool) -> None:
        await self._request("v1/astrbot/arrived", {"adapter_id": self.adapter, "note_id": note, "arrived": arrived})

    def may_send(self, tag: str) -> bool:
        """Stickers go to the owner's own chat only, and only when there are some."""
        return _digest(tag) in self.stickers

    async def sticker(self, tag: str, text: str, reply: str, event_id: str, conversation: str) -> tuple[str, str] | None:
        """The picture that fits these two lines and the receipt for it, or None. Most of the time it is None."""
        if not self.may_send(tag) or skip_text(reply) or len(reply) > 8192:
            return None
        body = self._message(tag, text) | dict(reply=reply, message_id=event_id, conversation_id=conversation)
        found = (await self._request("v1/astrbot/sticker", body, most=2_800_000, patience=25)).get("sticker")
        if found is None:
            return None
        try:
            line, data = found["line"], found["data"]
            good = STICKER_LINE.fullmatch(line) and base64.b64decode(data, validate=True)[:3] in PICTURES
        except (TypeError, KeyError, ValueError):
            good = False
        if not good:
            raise Refused("请核对 Anima 与插件版本")
        return line, data

    async def sticker_lost(self, line: str) -> None:
        await self._request("v1/astrbot/sticker/lost", {"adapter_id": self.adapter, "line": line})

    async def speech(self, tag: str, text: str, reply: str, event_id: str, conversation: str) -> tuple[str, str] | None:
        """The words to be heard and their recording. No recording: the bot's own voice says them. No words: this one is better read."""
        if not self.may_speak(tag):
            return None
        if skip_text(reply) or len(reply) > 8192:
            return "", ""
        body = self._message(tag, text) | dict(reply=reply, message_id=event_id, conversation_id=conversation)
        found = (await self._request("v1/astrbot/voice", body, most=12_000_000, patience=25)).get("voice")
        return None if found is None else self.recording(found)

    @staticmethod
    def recording(found: object) -> tuple[str, str]:
        try:
            words, sound = found["words"], found["sound"] or ""
            good = isinstance(words, str) and len(words) <= 600 and bool(words or not sound) and (not sound or base64.b64decode(sound, validate=True).startswith(SOUNDS))
        except (TypeError, KeyError, ValueError):
            good = False
        if not good:
            raise Refused("请核对 Anima 与插件版本")
        return words, sound

    async def speech_lost(self, why: str) -> None:
        await self._request("v1/astrbot/voice/lost", {"adapter_id": self.adapter, "why": why})

    async def capture(
        self, tag: str, text: str, reply: str, event_id: str, conversation: str, group: str = ""
    ) -> None:
        if _digest(tag) not in self.accounts:
            raise Refused("当前账号不参与记录")
        if self.mode not in ("capture", "both") or skip_text(reply) or len(reply) > 8192:
            raise Refused("当前回复不参与记录")
        body = self._message(tag, text, group)
        body.update(reply=reply, message_id=event_id, conversation_id=conversation)
        await self._request("v1/astrbot/capture", body)
