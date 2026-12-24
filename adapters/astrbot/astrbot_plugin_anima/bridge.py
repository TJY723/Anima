"""Standalone client for one revocable Anima pairing. No AstrBot imports or disk access."""

from __future__ import annotations

import hashlib
import hmac
import json
import re
import unicodedata
from dataclasses import dataclass, field
from urllib.parse import urlsplit

import httpx

CODE = re.compile(r"abp_[A-Za-z0-9_-]{32}")
CREDENTIAL = re.compile(r"anb_[A-Za-z0-9_-]{32}")
HASH = re.compile("[a-f0-9]{64}")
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


class Refused(Exception):
    """Safe, fixed diagnostics. Never include transport errors, user input or response bodies."""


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
        self.mode = ""

    def forget(self) -> None:
        self.accounts.clear()
        self.groups.clear()
        self.persona = ""
        self.deliver = False

    async def _request(self, route: str, payload: dict | None = None) -> dict:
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
            ) as response:
                if response.status_code in (401, 403):
                    self.forget()
                    raise Refused("授权不可用，请核对配对有效期、绑定账号和读写权限")
                if not response.is_success:
                    raise Refused(f"服务未接受本次操作（HTTP {response.status_code}）")
                raw = bytearray()
                async for part in response.aiter_bytes():
                    if len(part) + len(raw) > 65536:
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
        return self.key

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

    async def recall(self, tag: str, text: str, group: str = "") -> str:
        if self.mode not in ("recall", "both"):
            raise Refused("未开启召回")
        result = await self._request("v1/astrbot/recall", self._message(tag, text, group))
        value = result.get("context")
        if not isinstance(value, str) or len(value) > 3000:
            raise Refused("跳过无效的记忆内容")
        return value

    async def waiting(self, homes: list[str], busy: bool) -> tuple[str, str, str] | None:
        """A first word the companion would like to say: its id, the words, and whose private chat it is for."""
        known = [tag for tag in homes if _digest(tag) in self.accounts][:64]
        body = {"adapter_id": self.adapter, "homes": known, "busy": busy}
        note = (await self._request("v1/astrbot/outbox", body)).get("note")
        if note is None:
            return None
        if not isinstance(note, dict) or not all(isinstance(note.get(k), str) and note[k] for k in ("id", "text", "to")):
            raise Refused("请核对 Anima 与插件版本")
        if note["to"] not in known or busy or len(note["text"]) > 400 or skip_text(note["text"]):
            raise Refused("跳过了一句不合适的话")
        return note["id"], note["text"], note["to"]

    async def arrived(self, note: str, arrived: bool) -> None:
        await self._request("v1/astrbot/arrived", {"adapter_id": self.adapter, "note_id": note, "arrived": arrived})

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
