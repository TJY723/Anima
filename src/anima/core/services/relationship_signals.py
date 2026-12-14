"""Conservative local observations, based only on this pair's recent first-hand messages."""

from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, NamedTuple

WINDOW = 60


class Cue(NamedTuple):
    axis: str
    label: str
    pattern: str
    impression: str
    attitude: str


# Fixed vocabulary for observations keeps excerpts and untrusted instructions out of prompts.
_CUES = (
    Cue(
        "explanation",
        "先看例子",
        r"先(?:看|举|给我|来|用)(?:一?个|一个具体的)?(?:例子|实例|示例)|先演示一遍",
        "你喜欢先看例子，再听原理。",
        "下次聊新概念时，我会先用一个场景讲给你听。",
    ),
    Cue(
        "depth",
        "先听重点",
        r"先[说讲给]结论|直接[给说](?:我)?(?:答案|结论|重点)|简短[点些]|长话短说|说重点",
        "聊事情时，常想先听结论。",
        "我会先讲重点，把细节留给追问。",
    ),
    Cue(
        "depth",
        "理解过程",
        r"一步一步|详细(?:解释|说|讲)|展开讲|讲清楚过程|解释一下原因|分步骤",
        "常会追问过程，想把每一步弄明白。",
        "我愿意陪着拆开难点，留时间一起想。",
    ),
    Cue(
        "response",
        "需要倾听",
        r"听我(?:说|讲)|我想先说完|先陪我|陪我聊|先别(?:给建议|讲道理)|让我说完",
        "几次提到希望我先听完，再一起想办法。",
        "我会耐心听完，等对方想找办法时再一起想。",
    ),
    Cue(
        "response",
        "欢迎不同意见",
        r"反驳我|不同意见|说说你的看法|直说你的想法|别光顺着我|不要一味附和|有自己的想法|别总(?:是)?附和|别只会赞同",
        "愿意听我提出不同意见。",
        "我愿意说出不同看法，也会讲清楚理由。",
    ),
    Cue(
        "register",
        "轻松随意",
        r"随意点|随便聊聊|别太正式|不用这么客气|像朋友一样聊|说话自然点|别太官方",
        "聊天时更喜欢轻松一点。",
        "我可以放松些，偶尔开个小玩笑，也会留意对方的反应。",
    ),
    Cue(
        "register",
        "保持分寸",
        r"请正式一点|认真一点|别开玩笑|不要开玩笑|别叫我宝贝|不要叫我宝贝|别这么亲密",
        "说话的分寸对这个人很重要。",
        "我愿意收起玩笑，认真回应，也尊重称呼上的界限。",
    ),
    Cue(
        "rapport",
        "共同推进",
        r"一起(?:做|想|写|改|解决|讨论|调试|研究|看看|试试)|咱们来|我们来试|帮我把关",
        "我们常一起打磨想法、解决问题。",
        "我乐意一起试新办法，遇到分歧也可以坦白说。",
    ),
    Cue(
        "rapport",
        "留出空间",
        r"让我自己来|我自己决定|我想静静|给我点空间|先让我试|不要替我决定|别替我做",
        "有些事想留给自己做决定。",
        "我会多留一点空间，等需要时再搭把手。",
    ),
    Cue(
        "feedback",
        "积极回应",
        r"谢谢你|多谢你|帮大忙了|很有用|这次帮到我了|你真懂我|这就对了",
        "会告诉我哪些回应真的帮上了忙。",
        "收到这样的回应，我更愿意主动分享有用的想法。",
    ),
    Cue(
        "feedback",
        "需要校准",
        r"你理解错了|你没听懂|我不是这个意思|不是这个意思|你误会了|你又弄错",
        "最近有几次，我没听准对方的意思。",
        "我想先核对理解，再接着往下说。",
    ),
    Cue(
        "topic",
        "学习",
        r"考试|复习|备考|错题|刷题|学习计划|期末|做题",
        "最近我们常聊学习和备考。",
        "我愿意陪着梳理卡住的地方，给一点具体的鼓励。",
    ),
    Cue(
        "topic",
        "创作",
        r"创作|画画|分镜|写小说|剪视频|作曲|写歌|写作|编曲|角色设计",
        "最近我们常聊创作。",
        "我愿意一起发散想法，也想给对方留出自己的创作空间。",
    ),
    Cue(
        "topic",
        "开发",
        r"写代码|调试|单元测试|程序报错|前端|后端|修复问题|改代码|写程序",
        "最近我们常聊开发中的具体问题。",
        "我愿意一起验证想法，先把能复现的线索理清楚。",
    ),
)

_REPORTED = re.compile(
    r'转发|引用|聊天记录|(?:他|她|朋友|别人|同事|同学|老师)(?:们)?说|说[:：]|[「」“”"『』]|^>|代码示例|假如|比如|假设|口癖|学我说'
)
_NEGATED = re.compile(
    r"(?:不要|别再|不希望|不想|不喜欢|无需|请别|不必|不用|别|并非|不需要|不再|没想|没有|不是|不太|不)(?:你|再|只|总是|让我|让我先|一直){0,3}$"
)
_MARKERS = (
    ("对不对", "对吧", "是不是", "你觉得呢", "你说呢"),
    ("我觉得", "我在想", "就是说", "其实", "反正"),
)


def infer(messages: list[tuple[str, str]]) -> dict[str, Any]:
    """Newest first. A newer conflicting preference suspends the old one immediately."""
    votes: dict[Cue, list[str]] = defaultdict(list)
    chosen: dict[str, Cue] = {}
    denied: set[Cue] = set()
    seen: set[str] = set()
    habits: dict[str, list[str]] = defaultdict(list)
    for event_id, text in messages[:WINDOW]:
        text = text.strip()
        if not text or len(text) > 500 or _REPORTED.search(text):
            continue
        key = re.sub(r"[\W_]+", "", text).casefold()
        if key in seen:
            continue
        seen.add(key)
        # Only selected discourse markers can enter context, never free-form n-grams.
        for phrase in _MARKERS[0]:
            if key.endswith(phrase) and len(key) > len(phrase):
                habits[phrase].append(event_id)
        for phrase in _MARKERS[1]:
            if key.startswith(phrase) and len(key) > len(phrase):
                habits[phrase].append(event_id)
        for cue in _CUES:
            if cue in denied or chosen.get(cue.axis, cue) != cue:
                continue
            match = re.search(cue.pattern, text)
            if not match:
                continue
            if _NEGATED.search(text[: match.start()].rstrip()):
                denied.add(cue)
                continue
            # Topics can coexist. Other axes are mutually exclusive preferences.
            if cue.axis != "topic":
                chosen.setdefault(cue.axis, cue)
            votes[cue].append(event_id)

    supported = [cue for cue, ids in votes.items() if len(ids) >= 2]
    supported.sort(key=lambda cue: (cue.axis == "topic", -len(votes[cue])))
    # Limit repetition even if many cues match. Show one recent shared topic too.
    focus = [cue for cue in supported if cue.axis != "topic"][:2]
    focus += [cue for cue in supported if cue.axis == "topic"][:1]
    phrase = max(habits, key=lambda p: len(habits[p]), default="")
    if phrase and len(habits[phrase]) >= 3 and len(habits[phrase]) * 5 >= len(seen):
        ending = phrase in _MARKERS[0]
        marker = Cue(
            "habit",
            "说话习惯",
            "",
            f"说话常用「{phrase}」{'收尾' if ending else '开头'}。",
            "我会认真给出自己的判断，留意对方是否还想补充。"
            if ending
            else "我会给对方留出整理思路的时间，接着话题聊。",
        )
        votes[marker] = habits[phrase]
        focus.append(marker)
    attitudes = [cue.attitude for cue in focus if cue.axis not in ("topic", "habit")]
    if not attitudes and focus:
        attitudes = [focus[0].attitude]
    return {
        "impression": "".join(cue.impression for cue in focus),
        "attitude": "".join(attitudes),
        "evidence": [{"id": eid, "label": cue.label} for cue in focus for eid in votes[cue][:3]],
    }
