"""Small, inspectable response preferences. Never generates or stores an AI reply."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from anima.core.services.relationship_signals import Turn, read_turn

_TONES = {
    "auto": "",
    "gentle": "语气温和，留意对方是否需要一点时间。",
    "frank": "坦率、清楚地说出看法，留出讨论的余地。",
    "calm": "用沉静、克制的方式表达，给对方留白。",
    "playful": "轻松地接话，合适时可以开个小玩笑。",
}
_INITIATIVES = {
    "auto": "",
    "listen": "先听完，等对方希望得到建议时再谈做法。",
    "idea": "有把握且切题时，可以补充一个新点子。",
    "opinion": "保留自己的判断，遇到分歧可以说出理由。",
}
_PHRASE = re.compile(r"[\w\u4e00-\u9fff 、，。！？!?…~～'’\-]{1,16}")


class Voice(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, str_strip_whitespace=True)

    tone: Literal["auto", "gentle", "frank", "calm", "playful"] = "auto"
    initiative: Literal["auto", "listen", "idea", "opinion"] = "auto"
    phrases: list[str] = Field(default_factory=list, max_length=4)
    avoid: list[str] = Field(default_factory=list, max_length=4)

    @model_validator(mode="after")
    def validate_phrases(self) -> Voice:
        entries = [*self.phrases, *self.avoid]
        if any(not _PHRASE.fullmatch(value) for value in entries):
            raise ValueError("每句口头禅应为 1 至 16 个字，不能包含换行、标记或链接")
        if len({value.casefold() for value in entries}) != len(entries):
            raise ValueError("同一句话只能设置一次，请检查口头禅和避开用语")
        return self

    def guidance(self, query: str | Turn, *, turns: int, recent_replies: list[str]) -> str:
        """Vary the expression with the current situation, without randomizing stored preferences."""
        turn = read_turn(query) if isinstance(query, str) else query
        lines = []
        if self.tone != "auto":
            lines.append("这次认真回应，收起玩笑。" if turn.serious and self.tone == "playful" else _TONES[self.tone])
        initiative_cue = {"listen": "listen", "idea": "ideas", "opinion": "independent"}.get(self.initiative)
        if (initiative_cue and not turn.quiet and initiative_cue not in turn.denied
                and not (turn.serious and self.initiative == "idea")
                and not (turn.prefers("independent") or turn.prefers("ideas"))):
            lines.append(_INITIATIVES[self.initiative])
        if self.avoid:
            lines.append("避免这些说法：" + "、".join(f"「{p}」" for p in self.avoid) + "。")
        # A phrase is optional, at most once in several turns. Check actual replies
        # in this conversation before making even that suggestion.
        if self.phrases and not turn.no_phrases and turns % 4 == 0:
            options = [p for p in self.phrases if not any(p.casefold() in r.casefold() for r in recent_replies)]
            if options:
                phrase = options[(turns // 4) % len(options)]
                lines.append(f"如果顺口可以偶尔说「{phrase}」，不必刻意用，也不要照搬对方的口癖。")
        return "".join(lines)
