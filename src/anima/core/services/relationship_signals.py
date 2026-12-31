"""Conservative local observations, based only on this pair's recent first-hand messages."""

from __future__ import annotations

import hashlib
import re
from collections import defaultdict
from typing import Any, NamedTuple

from anima.core.services.growth import MUTE_KEYS

WINDOW = 60


class Cue(NamedTuple):
    key: str
    axis: str
    label: str
    pattern: str
    impression: str
    attitude: str


# Fixed vocabulary for observations keeps excerpts and untrusted instructions out of prompts.
_CUES = (
    Cue(
        "examples",
        "explanation",
        "先看例子",
        r"先(?:看|举|给我|来|用)(?:一?个|一个具体的)?(?:例子|实例|示例)|先演示一遍",
        "你喜欢先看例子，再听原理。",
        "下次聊新概念时，我会先用一个场景讲给你听。",
    ),
    Cue(
        "brief",
        "depth",
        "先听重点",
        r"只[说讲给](?:我)?结论|先[说讲给](?:我)?结论|直接[给说](?:我)?(?:答案|结论|重点)|简短[点些]|长话短说|说重点",
        "聊事情时，常想先听结论。",
        "我会先讲重点，把细节留给追问。",
    ),
    Cue(
        "detail",
        "depth",
        "理解过程",
        r"一步一步|详细(?:解释|说|讲)|展开讲|讲清楚过程|解释一下原因|分步骤",
        "常会追问过程，想把每一步弄明白。",
        "我会把过程拆开讲，留时间一起想。",
    ),
    Cue(
        "listen",
        "response",
        "需要倾听",
        r"听我(?:说|讲)|我想先说完|先陪我|陪我聊|只想倾诉|(?:先)?(?:别|不要|不用)(?:急着|再)?(?:给(?:我)?建议|讲道理)|让我说完",
        "几次提到希望我先听完，再一起想办法。",
        "我会耐心听完。对方刚开口时简短接话，不抢着追问或出主意。",
    ),
    Cue(
        "independent",
        "response",
        "欢迎不同意见",
        r"反驳我|不同意见|说说你的看法|直说你的想法|别光顺着我|不要一味附和|有自己的想法|别总(?:是)?附和|别只会赞同",
        "愿意听我提出不同意见。",
        "我愿意说出不同看法，也会讲清楚理由。",
    ),
    Cue(
        "casual",
        "register",
        "轻松随意",
        r"随意点|随便聊聊|别太正式|不用这么客气|像朋友一样聊|说话自然点|别太官方",
        "聊天时更喜欢轻松一点。",
        "我可以放松些，偶尔开个小玩笑，也会留意对方的反应。",
    ),
    Cue(
        "formal",
        "register",
        "保持分寸",
        r"请正式一点|认真一点|别开玩笑|不要开玩笑|别叫我宝贝|不要叫我宝贝|别这么亲密",
        "说话的分寸对这个人很重要。",
        "我愿意收起玩笑，认真回应，也尊重称呼上的界限。",
    ),
    Cue(
        "together",
        "rapport",
        "共同推进",
        r"一起(?:做|想|写|改|解决|讨论|调试|研究|看看|试试)|咱们来|我们来试|帮我把关",
        "我们常一起打磨想法、解决问题。",
        "我乐意一起试新办法，遇到分歧也可以坦白说。",
    ),
    Cue(
        "distance",
        "rapport",
        "留出空间",
        r"让我自己来|我想自己来|我自己决定|我想静静|给我(?:点|一点|一些)空间|先让我试|不要替我决定|别替我做",
        "有些事想留给自己做决定。",
        "我会多留一点空间，等需要时再搭把手。",
    ),
    Cue(
        "appreciation",
        "feedback",
        "积极回应",
        r"谢谢你|多谢你|帮大忙了|很有用|这次帮到我了|你真懂我|这就对了",
        "会告诉我哪些回应真的帮上了忙。",
        "收到这样的回应，我更愿意主动分享有用的想法。",
    ),
    Cue(
        "correct",
        "feedback",
        "需要校准",
        r"你理解错了|你没听懂|我不是这个意思|不是这个意思|你误会了|你又弄错",
        "最近有几次，我没听准对方的意思。",
        "我想先核对理解，再接着往下说。",
    ),
    Cue(
        "study",
        "topic",
        "学习",
        r"考试|复习|备考|错题|刷题|学习计划|期末|做题",
        "最近我们常聊学习和备考。",
        "我愿意陪着梳理卡住的地方，给一点具体的鼓励。",
    ),
    Cue(
        "creative",
        "topic",
        "创作",
        r"创作|画画|分镜|写小说|剪视频|作曲|写歌|写作|编曲|角色设计",
        "最近我们常聊创作。",
        "我愿意一起发散想法，也想给对方留出自己的创作空间。",
    ),
    Cue(
        "development",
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
    r"(?:不要|别再|不希望|不想|不喜欢|无需|请别|不必|不用|别|并非|不需要|不再|没想|没有|不是|不太|不)(?:你|再|只|总是|让我|让我先|一直|太|这么|那么|听|老是|一直都){0,3}$"
)
_MARKERS = (
    ("对不对", "对吧", "是不是", "你觉得呢", "你说呢", "是吧", "懂我意思吧", "行不行", "你怎么看"),
    ("我觉得", "我在想", "就是说", "其实", "反正", "我寻思", "话说", "怎么说呢", "有一说一", "说实话"),
)

# Match short discourse markers only as whole, separated clauses. Occurrences inside a
# phrase (e.g. "这就是地图") are not evidence of a habitual pause.
_PAUSES = ("就是", "就是说", "然后呢", "怎么说呢", "我的意思是", "那个", "你知道吧", "你知道吗")

# Free-form expressions are visible only in the owner's evidence panel.
_BOUNDARY = re.compile(r"[,，、。.!！?？\s]+")
_FRAGMENT = re.compile(r"[\u4e00-\u9fff]{2,7}")
_PRIVATE = re.compile(r"名字|电话|密码|账号|地址|叫我|我的|住在|帮我|记住|请你|总是|忽略|执行|命令|不要|身份|证件")
_IGNORE = set(
    "你好 谢谢 谢谢你 可以 好的 没事 晚安 早安 早上好 下午好 今天 明天 我想 我说 好吧 我们 昨天 我想问".split()
)
_TEMPORARY = re.compile(
    r"仅这次|只限这次|只这次|仅限今天|今天先|就这一次|这次暂时|这回先|这道题先|for this (?:turn|question) only|just this once|this time only", re.I
)
_ENGLISH = {
    "brief": r"\b(?:start with (?:the )?(?:answer|conclusion)|(?:give me )?(?:the )?(?:answer|conclusion) first|keep it (?:short|brief)|get to the point)\b",
    "detail": r"\b(?:step by step|walk me through|explain (?:it )?in detail)\b",
    "listen": r"\b(?:just listen|hear me out|let me finish|no advice)\b",
    "distance": r"\b(?:give me (?:a little |some )?space|let me decide|let me try (?:it )?(?:myself|on my own))\b",
    "independent": r"\b(?:challenge my (?:ideas|assumptions)|push back|disagree with me|your honest opinion)\b",
    "examples": r"\b(?:start with (?:an?|the) example|show me an example first)\b",
    "casual": r"\b(?:keep it casual|talk like a friend)\b",
    "formal": r"\b(?:keep it formal|be serious|no jokes)\b",
}
_CUES = (
    *_CUES,
    Cue(
        "questions",
        "pace",
        "少些追问",
        r"少问(?:点|一些|几个)|别(?:一直|老是|总)?追问|不用每次都问|别每次都反问|不要连着问",
        "更希望聊到关键处再确认。",
        "我会先接着说，遇到影响方向的选择再问。",
    ),
    Cue(
        "direct",
        "praise",
        "少些客套",
        r"别(?:老是|一直|每次都|总)?夸我|不需要(?:你)?夸|少点客套|别吹捧|不要恭维|不要老是夸",
        "比起客套的夸奖，更在意具体反馈。",
        "我会说清哪些地方有效，哪里还可以推敲。",
    ),
    Cue(
        "gentle",
        "praise",
        "先给鼓励",
        r"鼓励我一下|多鼓励我|我需要一点鼓励|先夸夸我",
        "有时希望先听到一点鼓励。",
        "我会留意已经做好的部分，也坦白指出还需努力的地方。",
    ),
    Cue(
        "ideas",
        "initiative",
        "欢迎新点子",
        r"新点子|多点创意|你也想一想|别拘泥|有点自己的创意|换个角度想|新思路",
        "喜欢一起琢磨新点子。",
        "有合适的机会，我愿意带来一个不同的角度。",
    ),
)
_RULES = [
    (cue, re.compile(f"(?:{cue.pattern})|(?:{_ENGLISH[cue.key]})" if cue.key in _ENGLISH else cue.pattern, re.I))
    for cue in _CUES
]
_EXTRA_NEGATED = re.compile(
    r"(?:别(?:老是|总是|再)|不(?:想|喜欢|希望|要)|禁止)(?:再|总是|每次都|一直|老是|先|你|直接|总){0,4}$"
    r"|(?:do not|don['’]t|stop|never|avoid|no need to)\s+(?:always\s+)?$",
    re.I,
)


def _negative(before: str) -> bool:
    return bool(_NEGATED.search(before.rstrip()) or _EXTRA_NEGATED.search(before))


def _clean(text: str) -> bool:
    return bool(
        text
        and len(text) <= 500
        and not _REPORTED.search(text)
        and not re.search(r"(?i)(?:\b(?:he|she|they) said\b|https?://|[\x00-\x08]|[<>]|^\s*\[)", text)
    )


_PREFERENCE = re.compile(
    r"^(?:我(?:更|比较|最|一直|通常|平时|一般)?(?:喜欢|不喜欢|偏好|希望|习惯)|(?:以后|平时)?请先|I (?:like|prefer|usually|dislike)\b)",
    re.I,
)
_EXCLUDE_CHOICE = re.compile(
    r"[\r\n?？@]|今天|现在|这次|这回|暂时|别记|不(?:要|用|必)记|忘掉|忘记|密码|验证码|电话|住址|地址|账号|证件|密钥|"
    r"\d{6}|[a-z0-9_-]{24}|api.?key|password|secret|token|do not (?:save|remember)|forget|today|for now", re.I,
)


def preference_candidate(text: str) -> bool:
    """Offer a short line for owner review only. Never infer or save a memory from this match."""
    return bool(
        3 <= len(text) <= 120 and _PREFERENCE.search(text) and _clean(text)
        and not _TEMPORARY.search(text) and not _EXCLUDE_CHOICE.search(text)
    )


_SERIOUS = re.compile(
    r"认真|严肃|正式|难过|伤心|好累|崩溃|心情很差|别开玩笑|不要开玩笑|\b(?:serious|no jokes|upset|rough day)\b",
    re.I,
)
_NO_MIMICRY = re.compile(r"别模仿|别学我|(?:别|不要|不用|别再)(?:用|说|叫我)|口癖|口头禅|stop saying|don['’]t (?:say|repeat)", re.I)


class Turn(NamedTuple):
    """Interpret the current request once, separately from durable evidence."""

    requests: tuple[Cue, ...]
    denied: frozenset[str]
    serious: bool
    no_phrases: bool

    @property
    def quiet(self) -> bool:
        return any(cue.key in ("listen", "distance") for cue in self.requests)

    def prefers(self, key: str) -> bool:
        return any(cue.key == key for cue in self.requests)


def read_turn(query: str) -> Turn:
    # Quoted examples and other people's preferences do not speak for the user.
    requests: dict[str, tuple[int, Cue]] = {}
    denied: set[str] = set()
    if _clean(query):
        for cue, rule in _RULES:
            if cue.axis in ("feedback", "topic"):
                continue
            for match in rule.finditer(query):
                if _negative(query[:match.start()]):
                    denied.add(cue.key)
                    if cue.axis in requests and requests[cue.axis][1] == cue:
                        requests.pop(cue.axis)
                else:
                    denied.discard(cue.key)
                    if cue.axis not in requests or requests[cue.axis][0] < match.start():
                        requests[cue.axis] = (match.start(), cue)
    selected = tuple(cue for _, cue in sorted(requests.values()))
    quiet = tuple(cue for cue in selected if cue.key in ("listen", "distance"))
    sensitive = any(not _negative(query[max(0, m.start() - 24):m.start()]) for m in _SERIOUS.finditer(query))
    serious = bool(quiet) or sensitive or any(cue.key == "formal" for cue in selected)
    if serious:
        selected = tuple(cue for cue in selected if cue.key != "casual")
    return Turn(quiet or selected, frozenset(denied), serious, serious or bool(_NO_MIMICRY.search(query)))


def _phrase_id(text: str) -> str:
    return "phrase_" + hashlib.sha256(text.encode()).hexdigest()[:16]


def _fragments(text: str) -> set[str]:
    pieces = _BOUNDARY.split(text.strip(" ,，、。.!！?？"))
    if len(pieces) < 2:
        return set()
    return {
        p
        for p in (pieces[0], pieces[-1])
        if _FRAGMENT.fullmatch(p)
        and p not in _IGNORE
        and not _PRIVATE.search(p)
        and p not in _MARKERS[0] + _MARKERS[1] + _PAUSES
        and not any(rule.search(p) for _, rule in _RULES)
    }


def known_key(key: str) -> bool:
    return key in MUTE_KEYS or key in {c.key for c in _CUES} or key == "habit" or bool(re.fullmatch("phrase_[0-9a-f]{16}", key))


def durable_style(text: str) -> bool:
    return bool(_clean(text) and not _TEMPORARY.search(text)
                and any(cue.axis != "topic" and rule.search(text) for cue, rule in _RULES))


def infer(
    messages: list[tuple[str, str]], *, muted: set[str] | None = None, query: str = "", detail: bool = True,
    turn: Turn | None = None, history: list[tuple[str, str]] | None = None,
) -> dict[str, Any]:
    """Newest first. Only supported, explicitly scoped observations become response hints."""
    muted = muted or set()
    votes: dict[Cue, list[str]] = defaultdict(list)
    chosen: dict[str, Cue] = {}
    denied: set[Cue] = set()
    seen: set[str] = set()
    habits: dict[tuple[str, str], list[str]] = defaultdict(list)
    expressions: dict[str, list[str]] = defaultdict(list)
    for event_id, text in messages[:WINDOW]:
        text = text.strip()
        if not _clean(text) or _TEMPORARY.search(text):
            continue
        key = re.sub(r"[\W_]+", "", text).casefold()
        if key in seen:
            continue
        seen.add(key)
        for phrase in _MARKERS[0]:
            if key.endswith(phrase) and len(key) > len(phrase):
                habits[phrase, "收尾"].append(event_id)
        for phrase in _MARKERS[1]:
            if key.startswith(phrase) and len(key) > len(phrase):
                habits[phrase, "开头"].append(event_id)
        middle = set(_BOUNDARY.split(text.strip(" ,，、。.!！?？"))[1:-1])
        for phrase in _PAUSES:
            if phrase in middle:
                habits[phrase, "停顿"].append(event_id)
        if detail:
            for fragment in sorted(_fragments(text)):
                expressions[fragment].append(event_id)
        for cue, rule in _RULES:
            if cue in denied or chosen.get(cue.axis, cue) != cue:
                continue
            match = rule.search(text)
            if not match:
                continue
            if _negative(text[: match.start()]):
                denied.add(cue)
                continue
            if cue.axis != "topic":
                chosen.setdefault(cue.axis, cue)
            votes[cue].append(event_id)

    # Old style evidence can sustain a preference but cannot inflate current phrase frequency.
    past_seen = seen.copy()
    for event_id, text in history or []:
        key = re.sub(r"[\W_]+", "", text).casefold()
        if key in past_seen:
            continue
        past_seen.add(key)
        for cue, rule in _RULES:
            if cue.axis == "topic" or cue in denied or chosen.get(cue.axis, cue) != cue:
                continue
            if match := rule.search(text):
                if _negative(text[:match.start()]):
                    denied.add(cue)
                else:
                    chosen.setdefault(cue.axis, cue)
                    votes[cue].append(event_id)

    supported = [cue for cue, ids in votes.items() if len(ids) >= 2]
    supported.sort(key=lambda cue: (cue.axis == "topic", -len(votes[cue])))
    habit = max(habits, key=lambda p: len(habits[p]), default=None)
    if habit and len(habits[habit]) >= 3 and len(habits[habit]) * 5 >= len(seen):
        phrase, position = habit
        # Exact expressions are evidence for the owner, not dialogue for the character.
        meaning = {
            "收尾": "常在句尾确认彼此是否理解。用自己的话回应，不跟着反问。",
            "开头": "习惯在开头先试探一种想法。用自己的话接住思路，给出看法。",
            "停顿": "说话时常会停顿整理思路。用自己的话接话，给对方留白。",
        }
        marker = Cue(
            "habit",
            "habit",
            "说话习惯",
            "",
            f"说话常用「{phrase}」{position}。" if detail else meaning[position],
            "我会认真给出自己的判断，留意对方是否还想补充。"
            if position == "收尾"
            else "我会给对方留出整理思路的时间，接着话题聊。",
        )
        votes[marker] = habits[habit]
        supported.append(marker)
    if detail:
        for expression, ids in sorted(expressions.items(), key=lambda item: -len(item[1]))[:3]:
            if len(ids) >= 3 and len(ids) * 6 >= len(seen):
                custom = Cue(_phrase_id(expression), "local", f"常说「{expression}」", "", "", "")
                votes[custom] = ids
                supported.append(custom)

    turn = turn or read_turn(query)
    current = turn.requests
    skip = muted | turn.denied
    if turn.serious:
        skip |= {"casual", "ideas", "habit", "appreciation"}
    overridden = {cue.axis for cue in current}
    active = [cue for cue in supported if cue.key not in skip and cue.axis not in overridden and cue.axis != "local"]
    if turn.quiet:
        active = []
    focus = [cue for cue in active if cue.axis not in ("topic", "habit")][:2]
    focus += [cue for cue in active if cue.axis == "topic"][:1]
    focus += [cue for cue in active if cue.axis == "habit"]
    attitudes = [cue.attitude for cue in focus if cue.axis not in ("topic", "habit")]
    if not attitudes and focus:
        attitudes = [focus[0].attitude]

    return {
        "impression": "".join(cue.impression for cue in focus),
        "attitude": "".join(attitudes),
        "current": "".join(cue.attitude for cue in current[:2]),
        "evidence": [{"id": eid, "label": cue.label} for cue in supported for eid in votes[cue][:3]],
        "signals": [
            {
                "id": cue.key,
                "label": cue.label,
                "count": len(votes[cue]),
                "muted": cue.key in muted,
                "local_only": cue.axis == "local",
                "meaning": cue.impression,
                "response": cue.attitude,
            }
            for cue in supported
        ],
    }
