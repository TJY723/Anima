"""The voices Windows brings along, turned into a recording. Offline, free, and nothing is written to the disk.

On the page the browser speaks with them. A message in QQ needs the sound itself, so Windows is asked for it
directly. Other systems have none of these: there a cloud voice or the bot's own one is used.
"""

from __future__ import annotations

import ctypes
import logging
import math
import re
import struct
import sys
import threading
import uuid
from ctypes import wintypes
from typing import Any

from anima.core.errors import ModelGatewayError, PolicyViolation

log = logging.getLogger("anima.voice")
RATE = 24_000  # QQ takes this one as it is, without converting it first.
_PLACES = (r"SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens", r"SOFTWARE\Microsoft\Speech\Voices\Tokens")
_CHINESE = {"804": 0, "1004": 1, "404": 2, "c04": 3, "1404": 3}  # Mainland Mandarin first.
_ONE = threading.Lock()


def short(name: str) -> str:
    """「Microsoft Yaoyao - Chinese (Simplified, PRC)」 and 「Microsoft Yaoyao Desktop」 are both Yaoyao."""
    return re.sub(r"^Microsoft\s+|\s+(?:Desktop|Online|\().*$|\s+-\s+.*$", "", name, flags=re.I).strip()


def _known_as(name: str) -> str:
    return short(name).lower()


def voices() -> list[dict[str, str]]:
    """The Chinese voices of this computer, the plainest Mandarin first."""
    if sys.platform != "win32":
        return []
    import winreg

    found: list[tuple[int, int, dict[str, str]]] = []
    for place in _PLACES:
        try:
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, place) as shelf:
                for n in range(winreg.QueryInfoKey(shelf)[0]):
                    key = winreg.EnumKey(shelf, n)
                    try:
                        with winreg.OpenKey(shelf, key) as token, winreg.OpenKey(token, "Attributes") as about:
                            name = str(winreg.QueryValueEx(token, "")[0])
                            language = str(winreg.QueryValueEx(about, "Language")[0]).lower().split(";")[0]
                    except OSError:
                        continue
                    if language in _CHINESE and _known_as(name) not in {_known_as(x["name"]) for *_, x in found}:
                        found.append((_CHINESE[language], len(found), {"id": rf"HKEY_LOCAL_MACHINE\{place}\{key}", "name": name}))
        except OSError:
            continue
    return [x for *_, x in sorted(found, key=lambda f: f[:2])]


def pick(chosen: str) -> dict[str, str] | None:
    """The one picked on the page, or the first. A voice that only the browser can reach is not among them."""
    found = voices()
    return next((v for v in found if chosen and _known_as(v["name"]) == _known_as(chosen)), found[0] if found else None)


# ---------------------------------------------------------------------- Windows' own interface, without another package

class _Format(ctypes.Structure):
    _pack_ = 1
    _fields_ = [("tag", wintypes.WORD), ("channels", wintypes.WORD), ("rate", wintypes.DWORD), ("bytes", wintypes.DWORD),
                ("block", wintypes.WORD), ("bits", wintypes.WORD), ("more", wintypes.WORD)]


def _guid(text: str) -> Any:
    return (ctypes.c_byte * 16).from_buffer_copy(uuid.UUID(text).bytes_le)


_VOICE = "96749377-3391-11D2-9EE3-00C04F797396", "6C44DF74-72B9-4992-A1EC-EF996E0422D4"
_TOKEN = "EF411752-3736-4CB4-9C8C-8EF4CCB58EFE", "14056589-E16C-11D2-BB90-00C04F8EE6C0"
_STREAM = "715D9C59-4442-11D2-9605-00C04F8EE628", "12E3CCA9-7518-44C5-A5E7-BA5A79CB929E"
_WAVE = "C31ADBAE-527F-4FF5-A230-F62BB61FF70C"
_NOT_XML = 16


def _call(thing: Any, place: int, *args: Any) -> None:
    """One method of a COM object, by its place in the published table."""
    table = ctypes.cast(thing, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
    kinds = [type(a) if isinstance(a, ctypes._SimpleCData) else ctypes.c_void_p for a in args]
    status = ctypes.WINFUNCTYPE(ctypes.c_long, ctypes.c_void_p, *kinds)(table[place])(thing, *args)
    if status < 0:
        raise OSError(f"0x{status & 0xFFFFFFFF:08X}")


def _speak(text: str, token_id: str, rate: int) -> bytes:
    ole = ctypes.OleDLL("ole32")
    started = _start(ole)
    made: list[Any] = []

    def make(ids: tuple[str, str]) -> Any:
        thing = ctypes.c_void_p()
        ole.CoCreateInstance(_guid(ids[0]), None, 1 | 4, _guid(ids[1]), ctypes.byref(thing))
        made.append(thing)
        return thing

    try:
        voice, token, stream = make(_VOICE), make(_TOKEN), make(_STREAM)
        memory = ctypes.c_void_p()
        ole.CreateStreamOnHGlobal(None, True, ctypes.byref(memory))
        made.append(memory)
        _call(token, 15, None, ctypes.c_wchar_p(token_id), wintypes.BOOL(False))
        kind = _Format(1, 1, RATE, RATE * 2, 2, 16, 0)
        _call(stream, 15, memory, ctypes.cast(_guid(_WAVE), ctypes.c_void_p), ctypes.cast(ctypes.byref(kind), ctypes.c_void_p))
        _call(voice, 18, token)
        _call(voice, 13, stream, wintypes.BOOL(True))
        _call(voice, 28, ctypes.c_long(rate))
        _call(voice, 20, ctypes.c_wchar_p(text), wintypes.DWORD(_NOT_XML), None)
        end = ctypes.c_ulonglong()
        _call(memory, 5, ctypes.c_longlong(0), wintypes.DWORD(2), ctypes.cast(ctypes.byref(end), ctypes.c_void_p))
        _call(memory, 5, ctypes.c_longlong(0), wintypes.DWORD(0), None)
        sound, got = ctypes.create_string_buffer(end.value), wintypes.ULONG()
        _call(memory, 3, ctypes.cast(sound, ctypes.c_void_p), wintypes.ULONG(end.value), ctypes.cast(ctypes.byref(got), ctypes.c_void_p))
        return sound.raw[:got.value]
    finally:
        for thing in reversed(made):
            if thing:
                table = ctypes.cast(thing, ctypes.POINTER(ctypes.POINTER(ctypes.c_void_p))).contents
                ctypes.WINFUNCTYPE(ctypes.c_ulong, ctypes.c_void_p)(table[2])(thing)
        if started:
            ole.CoUninitialize()


def _start(ole: Any) -> bool:
    """A thread that already uses this interface in another way keeps it like that, and is not ended here."""
    try:
        ole.CoInitializeEx(None, 0)
        return True
    except OSError:
        return False


def wave(samples: bytes, rate: int = RATE, channels: int = 1, bits: int = 16) -> bytes:
    block = channels * bits // 8
    return (struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 36 + len(samples), b"WAVE", b"fmt ", 16, 1, channels, rate, rate * block, block,
                        bits, b"data", len(samples)) + samples)


def tidy(sound: bytes) -> tuple[bytes, float]:
    """A plain recording and its length in seconds. Services that stream leave the length out, and QQ stumbles over that."""
    if sound[:4] != b"RIFF" or sound[8:12] != b"WAVE":
        return sound, 0.0
    at, kind = 12, None
    while at + 8 <= len(sound):
        name, size = struct.unpack_from("<4sI", sound, at)
        body = at + 8
        if name == b"fmt " and size >= 16:
            kind = struct.unpack_from("<HHIIHH", sound, body)
        elif name == b"data" and kind:
            tag, channels, rate, _, block, bits = kind
            samples = sound[body:body + size]
            if not block or not rate:
                break
            samples = samples[:len(samples) - len(samples) % block]
            length = len(samples) / (rate * block)
            return (wave(samples, rate, channels, bits) if tag in (1, 0xFFFE) and bits == 16 else sound), length
        at = body + size + size % 2
    return sound, 0.0


def say(text: str, chosen: str = "", speed: float = 1.0) -> bytes:
    voice = pick(chosen)
    if not voice:
        raise PolicyViolation("这台电脑上没有可以录下来的中文声音")
    try:
        with _ONE:
            samples = _speak(text, voice["id"], max(-10, min(10, round(10 * math.log(speed, 3)))))
    except OSError as error:
        log.warning("The computer's own voice failed (%s)", error)
        raise ModelGatewayError("电脑自带的声音这次没有读出来") from None
    if len(samples) < RATE // 5:
        raise ModelGatewayError("电脑自带的声音这次没有读出来")
    return wave(samples)
