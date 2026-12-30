"""An answer on its way: shown while it is being written, and stoppable without leaving anything behind.

Some of what a model writes is taken out before the owner sees it. So only words that will stay are
passed on early. Whatever still might change waits for the rest of its sentence.
"""

from __future__ import annotations

import re
from collections import OrderedDict
from collections.abc import Callable
from threading import Lock

from anima.core.services.gateway import Stopped
from anima.core.services.manner import TICS, Manner, grave
from anima.core.services.pictures import unmarked

_THOUGHTS = re.compile(r"^\s*<think>.*?</think>\s*", re.S)
_END = re.compile(r"[。！？!?\n]+[」”\"）)]*")
_LONGEST = 48  # A longer sentence is never taken out, see Manner.tidy.


def without_thoughts(text: str) -> str:
    return _THOUGHTS.sub("", text)


def thinking(text: str) -> bool:
    """Still at the thoughts some models put in front of an answer."""
    head = text.lstrip()
    return bool(head) and head.startswith("<think>"[:len(head)]) and "</think>" not in text


def settled(text: str, manner: Manner, message: str) -> str:
    """The beginning of an unfinished answer that will read the same once it is finished."""
    if thinking(text):
        return ""
    text = without_thoughts(text)
    tidies = manner.mend != "off" and not grave(message)
    if tidies and "service" in manner.plain:
        done = max((m.end() for m in _END.finditer(text)), default=0)
        if len(text) - done <= _LONGEST:
            text = text[:done]
    # Marks that only mean something once they are closed.
    opened = text.rfind("［")
    if opened > text.rfind("］"):
        text = text[:opened]
    if tidies:
        if text.count("**") % 2:
            text = text[:text.rfind("**")]
        text = re.sub(r"(?:\*+|`+|(?:^|\n)[ \t]*(?:#{1,6}|[-•*])?[ \t]*)$", "", text)
    text = unmarked(text)
    if not text:
        return ""
    said = manner.tidy(text, message)
    if tidies and "service" in manner.plain and TICS["service"].found.search(said):
        return ""  # Nothing but such a sentence so far. The next one decides whether it stays.
    return said


class Live:
    """One answer being written. ``tell`` gets every piece that is safe to show."""

    def __init__(self, tell: Callable[[str], None] | None = None) -> None:
        self._tell = tell
        self._shown = ""
        self._stopped = False
        self._lock = Lock()

    @property
    def stopped(self) -> bool:
        return self._stopped

    def stop(self) -> None:
        # Once this returns, the turn has either been saved completely or never will be.
        with self._lock:
            self._stopped = True

    def check(self) -> None:
        if self._stopped:
            raise Stopped

    def ear(self, manner: Manner, message: str, *, shape: Callable[[str], str] | None = None,
            hold: bool = False) -> Callable[[str], None]:
        """What the gateway calls with everything written so far. ``shape`` takes out what is not part of the answer.
        ``hold`` keeps it back until it has been checked."""
        self._shown = ""
        # An answer the model may be asked to rewrite is shown when that is over.
        quiet = hold or self._tell is None or manner.mend == "model" and not grave(message)

        def heard(text: str) -> None:
            self.check()
            if quiet:
                return
            said = settled(shape(text) if shape else text, manner, message)
            if len(said) > len(self._shown) and said.startswith(self._shown):
                piece, self._shown = said[len(self._shown):], said
                self._tell(piece)

        return heard

    def __enter__(self) -> None:
        self._lock.acquire()
        if self._stopped:
            self._lock.release()
            raise Stopped

    def __exit__(self, *_: object) -> None:
        self._lock.release()


class Running:
    """The answers being written right now, by turn."""

    def __init__(self) -> None:
        self._turns: dict[tuple[str, str], Live] = {}
        self._early: OrderedDict[tuple[str, str], None] = OrderedDict()
        self._lock = Lock()

    def begin(self, soul: str, turn: str, live: Live) -> None:
        with self._lock:
            if self._early.pop((soul, turn), 0) is None:
                live.stop()  # The wish to stop came in first.
            self._turns[soul, turn] = live

    def end(self, soul: str, turn: str, live: Live) -> None:
        with self._lock:
            if self._turns.get((soul, turn)) is live:
                del self._turns[soul, turn]

    def stop(self, soul: str, turn: str, *, early: bool) -> None:
        with self._lock:
            live = self._turns.get((soul, turn))
            if not live and early:
                self._early[soul, turn] = None
                while len(self._early) > 50:
                    self._early.popitem(last=False)
        if live:
            live.stop()
