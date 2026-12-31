"""When somebody asks about the past: what they ask about, and whether anything kept here really answers it.

A model with nothing to go on likes to make something up. So it is told plainly whether nothing was found, the
memory has faded, or only the written part counts. What it is told is fixed text. The question and the memories
are never repeated in it.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date, datetime
from typing import Any, Literal

Level = Literal["none", "vague", "faint", "clear", "known"]

_SENTENCE = re.compile(r"[^。！!?；;\n]+[。！!?；;]*")
_QUESTION = re.compile(r"[?]|有没有|是不是|吗|嘛|呢|么$|什么|啥|哪|谁|几|多少|怎么|记不记得|忘没忘|(?:没有?|不)[。！!?]*$")
_WHEN = (
    r"大前天|前天|昨天|昨晚|昨儿|今早|前几天|前两天|前阵子|前段时间|上上周|上周|上个?(?:星期|礼拜|月)|去年|前年|上次|上回|那次|那回|"
    r"那天|那晚|那时候?|当时|之前|以前|从前|早先|曾经|第一次|刚认识|刚开始|最开始|一开始|最早|小时候"
)
# Asked of the companion. 我还记得, 别忘了 and 你会记得 are something else.
_REMEMBER = re.compile(
    r"(?<![我他她们会能要得定别还都没])(?:还|都|真的|是不是|到底)*(?:记(?:不记)?得|有(?:没有?)?(?:什么|点)?印象|想(?:不想)?得起来?|忘(?:没忘|了|记))"
)
_ERRAND = re.compile(r"(?:好吗|好不好|行吗|行不行|可以吗|知道吗|知道了吗|听到没有?)[?。！!]*$|(?:要|得|请|麻烦)(?:你)?记得")
_SAID = re.compile(r"(?:我|你|咱).{0,12}?(?<!听)(?:说|讲|提|聊|告诉|答应|约|推荐|介绍)(?:到|起)?过")
_PAST = re.compile(rf"(?:{_WHEN}|今天).*(?:(?<!为)什么|啥|哪|谁|几[点号个次]|多少|怎么(?!没|不|办|回事|写|做|改|用))(?!都|也)")
_PLAN = re.compile(r"(?:原定|原来|本来|最初|原先|改到|改成|现在|约好|说好|定在|约的).{0,12}(?:周几|星期几|哪天|几号|几点)|"
                   r"^(?:那|所以|对了)?(?:我们|我|咱们)(?:周几|星期几|哪天|几号)(?:去|来|到|出发|看|参加|要去|走|见面)"
                   r"(?!.*(?:合适|比较好|最好|更好|建议|推荐|怎么样|可以|方便|你觉得))|"
                   r"(?:上次|那天|那次|第一次).{0,12}(?:见面|碰面|遇到|约会).{0,6}(?:在哪|哪里|哪儿|什么时候|几点)")
# A question about a shared meeting can omit both “记得” and an explicit date.
_MEETING = re.compile(
    r"^(?!.*(?:比较好|更好|更合适|比较合适|好不好|方便吗))"
    r"(?:(?:我们|咱们|咱俩|我俩|我和你|你和我)(?:(?:以前|之前|是不是|真的|有没有)?(?:见过(?:一|几|多少)?(?:次)?面|碰过面)"
    r"|(?:那次|第一次)?(?:见面|碰面|相遇)(?:时|的时候|那[天晚]))|(?:见面|碰面)(?:的?那[天晚]))"
)
_FACT = re.compile(
    r"我(?:的|家的?)?[一-鿿]{0,8}?(?:叫(?:什么|啥)|生日|多大|几岁|住(?:在)?哪|(?:是)?(?:在)?哪(?:里|儿)?(?:工作|上班|上学|读书|长大|出生))|"
    r"我(?:平时|一直|一般|从小)?(?:最|更|比较|特别)?(?:喜欢|讨厌|爱|怕|不吃|不喝|不爱|不喜欢)[^，,]{0,12}?(?:(?<!为)什么|啥|哪|谁)|我对(?:什么|啥|哪)[^，,]{0,4}过敏"
)
_AHEAD = re.compile(r"该|打算|准备|能不能|可不可以|要不要|推荐一?[下个些]|[多说讲问提](?:过|了)?(?:多少|好?几|八百)[次遍回]")
_WORKS = re.compile(r"《|诗|歌词|歌曲|课文|电影|小说|公式|定理|单词|历史|朝代|皇帝|剧情|静夜思|李白|杜甫|典故|成语|语法")
_WORK = re.compile(r"代码|报错|编译|接口|函数|服务器|单元测试|\b(?:bug|error|debug|code|api)\b", re.I)

# Words that ask, point or glue. What stays between them is what the question is about.
_GLUE = re.compile(
    "|".join([
        _WHEN, r"记不记得|记得|忘没忘|忘了|忘记|印象|想不想得起来?|想得起来?|想起来?",
        r"(?:说|讲|提|聊|告诉|答应|约|推荐|介绍|问)(?:到|起|好|定)?(?:过|了)?|约定|说好",
        r"什么时候|什么样|为什么|什么|啥|怎么样|怎么|哪[里儿天家个种些次一位年月]?|谁|多少|多大|几[点号个次岁月年]?",
        r"是不是|有没有?|来着|到底|真的|其实|应该|可能|大概|现在|今天|今早|平时|一直|一般|特别|比较|曾经",
        r"我们|咱们|咱俩|你们|他们|她们|自己|[我你您咱他她它]|\bta\b",
        r"一次|一下|一起|一[个件些种]|[那这][个件些种句]?|事情|事儿|故事|东西|[事话]",
        r"[还都就也又和跟同与给在把让是有没不的了着叫去最很更吗么嘛呢吧啊呀哦诶喂哈里时想]",
        r"过(?!敏|程|年|节|生日|夜)|对(?!象)|被(?!子)|得(?!到|奖)|到(?!期)|上(?!海|班|学|课|司)|下(?!雨|雪|班|棋|厨)|会(?!议)|能(?!力|量)|要(?!求)|好(?!友|朋)",
        r"[^一-鿿A-Za-z0-9]+",
    ]),
    re.I,
)
_WEAK = {"喜欢", "讨厌", "名字", "地方", "时间", "开心", "爱", "怕", "吃", "喝", "看", "玩", "买", "做", "听", "穿", "住", "次", "句", "天"}
_FAR = {"大前天": 3, "前天": 2, "昨天": 1, "昨晚": 1, "昨儿": 1, "今天": 0, "今早": 0}

FAINT = "很久没提，印象有点模糊"
GUESS = "这是你自己的推测"


@dataclass
class Asked:
    """One question about the past, and what was found for it on the way."""

    units: tuple[str, ...] = ()
    open: bool = False  # 昨天聊了什么 names no subject and is still a real question.
    day: int | None = None  # So many days ago, when the question names one.
    yours: bool = False  # 你推荐过什么书 is answered by the companion's own words.
    me: bool = False  # 你还记得我吗 asks for nothing in particular, only to be known. "I forgot you" would be cruel.
    found: list[bool] = field(default_factory=list)  # For every memory that answers it: is it a faint one?

    def touches(self, text: str) -> bool:
        if not self.units:
            return False
        low = text.casefold()
        if sum(u in low for u in self.units) / len(self.units) >= 0.25:
            return True
        letters = {c for u in self.units if not u.isascii() for c in u}
        return len(letters) > 1 and sum(c in low for c in letters) / len(letters) >= 0.6

    def told_by(self, lines: Iterable[dict[str, Any]]) -> bool:
        """Whether old lines of a chat answer it. Having asked before is no answer, and neither is what TA then made up."""
        return any((x["role"] == "user" or self.yours) and self.touches(x["content"]) and not asks(x["content"]) for x in lines)

    def answers(self, hit: dict[str, Any]) -> bool:
        return hit.get("cue") not in (None, "", "*") or self.touches(hit["content"]) or (hit.get("semantic_score") or 0) >= 0.6

    def note(self, hit: dict[str, Any]) -> str:
        """Remember whether this memory answers the question. Returns what to write behind it."""
        old = bool(hit.get("woken_from_dormant")) or hit.get("clarity_state") == "dormant"
        guess = hit.get("epistemic") in ("ai_inferred", "speculative")
        if self.answers(hit):
            self.found.append(old or guess)
        extra = [_day(hit), FAINT if old else "", GUESS if guess else ""]
        return "（" + "，".join(filter(None, extra)) + "）" if any(extra) else ""

    def level(self, others: Iterable[str] = ()) -> Level:
        if self.me:
            return "known"
        if self.found:
            return "faint" if all(self.found) else "clear"
        if any(self.touches(t) for t in others):
            return "clear"
        return "none" if self.units or self.open else "vague"


def _day(hit: dict[str, Any]) -> str:
    """Only when it happened. The day it was written down would be taken for the day of the event."""
    value = str(hit.get("occurred_at") or "")
    try:
        when = date.fromisoformat(value) if len(value) == 10 else datetime.fromisoformat(value).astimezone().date()
    except ValueError:
        return ""
    year = "" if when.year == date.today().year else f"{when.year} 年 "
    return f"{year}{when.month} 月 {when.day} 日的事"


def subject(text: str) -> tuple[str, ...]:
    parts = [p for p in _GLUE.sub(" ", text.casefold()).split() if p]
    parts = [p for p in parts if p not in _WEAK] or parts
    units: list[str] = []
    for part in parts:
        units += [part] if part.isascii() or len(part) == 1 else [part[i:i + 2] for i in range(len(part) - 1)]
    return tuple(dict.fromkeys(units))[:24]


def asks(message: str) -> Asked | None:
    """The first sentence that asks the companion about something from before. None for everything else."""
    text = unicodedata.normalize("NFKC", message)
    if "```" in text or len(text) > 1500:
        return None
    lines = [s.strip() for s in _SENTENCE.findall(text)]
    for i, line in enumerate(lines):
        if len(line) > 120 or not _QUESTION.search(line) or _ERRAND.search(line):
            continue
        remember = _REMEMBER.search(line)
        if not remember and (_AHEAD.search(line) or _WORK.search(line)):
            continue
        said, past = _SAID.search(line), _PAST.search(line) and re.search(r"[我你咱]", line)
        if not (remember or said or past or _FACT.search(line) or _PLAN.search(line) or _MEETING.search(line)):
            continue
        units = subject(line)
        if not units and not past and re.search(r"(?:记得|忘了|忘记|认得)(?:了)?(?:我们|我|咱们)(?:是谁|吗|嘛|了|没有?|呢|[?。！!])*$", line):
            return Asked(me=True)
        # 还记得静夜思吗 is no memory of the two of them.
        if remember and _WORKS.search(line) and not re.search(rf"我|咱|{_WHEN}|(?:说|讲|推荐)过", line):
            continue
        if not units and remember:
            # 那台相机是谁留下的？还记得吗 names the matter right before the question, sometimes right after.
            units = next((u for u in (subject(near) for near in [*lines[max(0, i - 1):i], *lines[i + 1:i + 2]] if len(near) <= 60) if u), ())
        named = next((n for word, n in _FAR.items() if word in line), None)
        return Asked(units, open=bool(past) or bool(said and re.search(r"什么|啥|哪|谁", line)), day=named,
                     yours=bool(re.search(r"你.{0,8}(?:说|讲|提|答应|推荐|介绍|告诉)", line)))
    return None


def looked_up(query: str) -> Asked | None:
    """An application looked something up. Whatever the words, that is a question about what is kept here."""
    units = subject(unicodedata.normalize("NFKC", query)[:200])
    return asks(query) or (Asked(units) if units else None)


_TOLD: dict[Level, str] = {
    "none": "对方在问以前的事，记忆翻过了，没有这一件。除非上面的参考或这次对话里正好写着，否则这次就直说想不起来了，用你自己的口气，可以请对方讲讲。"
            "不说「记得」，不编时间、地点和经过，不拿别的事顶替。问的要是常识、作品，或者你自己设定里的事，照常回答。",
    "vague": "对方问起以前的事，没说是哪一件。这次对话里看得出来，就接着说。看不出来，就只问一句是哪件事，不说「记得」，不提任何具体的经过。",
    "faint": "对方在问以前的事。相关的记忆已经有点模糊，或者只是你的推测。只说写着的那一点，语气不要太肯定，请对方核对，不要补细节。",
    "clear": "对方在问以前的事。只说上面或这次对话里写着的。对方问到而那里没有写的，比如名字、时间、地点、原话，就直说这一点记不清了，不要猜。",
    "known": "对方想知道你认不认得 TA。你认得。上面写着 TA 喜欢什么、怕什么、在做什么，就挑一两件直接说。没有写，就只回一句认得，不举例，不描述你们见面或相处的场景。",
}
_IN_GROUP = "对方在问以前的事。这里没有找到能在群里说的。这次对话里正好说到过，就照着说。没有，就直说这会儿说不上来，不要编，也不要拿别的事顶替。问的要是常识或作品，照常回答。"
_TO_APP: dict[Level, str] = {
    "none": "没有找到直接写着这件事的记忆。返回的内容最多只是沾边，对不上就直接告诉用户这里没有记录，不要编。",
    "vague": "没有找到。先问清楚用户指的是哪一件，不要装作记得。",
    "faint": "只找到淡忘已久的记忆或推测。说的时候讲明不太确定，请用户核对，不要补细节。",
    "clear": "只有返回内容里写着的才算数。用户问到而那里没有写的，直说没有记录。",
    "known": "只有返回内容里写着的才算数。可以挑一两件说，不要编。",
}
ROOM = max(len(t) for t in (*_TOLD.values(), _IN_GROUP)) + 8


def told(level: Level, audience: str = "dm") -> str:
    return _IN_GROUP if audience != "dm" and level in ("none", "vague") else _TOLD[level]


_ADMITS = re.compile(
    r"想不(?:太)?起|记不|不(?:太|大|怎么|是很)?(?:记得|确定|清楚|知道|晓得)|没(?:有)?.{0,4}(?:印象|听|说过|提过|讲过|记[下住录])|(?<![没会能不])忘(?:了|记)|说不上来|"
    r"模糊|哪(?:一)?[件次个天回]|什么事|空白|不在我")


_NUMBER = r"(?:\d{1,4}|[〇零一二两三四五六七八九十]{1,4})"
_FIGURE = re.compile(rf"{_NUMBER} ?(?:月 ?{_NUMBER} ?[日号]|月份?|[日号岁]|年(?!纪|轻))|{_NUMBER} ?点(?:钟|半|{_NUMBER}分)|(?<=[晨上午晚夜里]){_NUMBER} ?点")
_DIGITS = str.maketrans("〇零一二两三四五六七八九", "001223456789")


def _figures(text: str) -> dict[str, str]:
    """Dates, ages and times as they were written, by a key that is the same for 十二月三日 and 12月3日."""
    def plain(m: re.Match[str]) -> str:
        tens, ten, ones = m[0].partition("十")
        return (tens or "1") + (ones or "0") if ten else m[0]
    out = {}
    for m in _FIGURE.finditer(unicodedata.normalize("NFKC", text)):
        key = re.sub(r"[〇零一二两三四五六七八九]?十[一二三四五六七八九]?", plain, m[0]).translate(_DIGITS)
        out[re.sub(r"\s|号|份", lambda c: "日" if c[0] == "号" else "", key)] = m[0]
    return out


_ONE_DAY = re.compile(r"大前天|前天|昨天|昨晚|昨儿|今早|前几天|前两天|上上周|上周|上个?(?:星期|礼拜|月)|去年|前年|上次|上回|那次|那回|那天|那晚|第一次")


def baseless(level: Level | None, reply: str, known: str) -> list[str]:
    have = _figures(known)
    wrong = [word for key, word in _figures(reply).items() if key not in have]
    # Whoever asks 你还记得我吗 named no day, so a scene set on one was thought up unless it is written somewhere.
    return wrong + ([word for word in dict.fromkeys(_ONE_DAY.findall(reply)) if word not in known] if level == "known" else [])


def invents(level: Level | None, reply: str, known: str = "") -> bool:
    """A disclaimer cannot excuse an unsupported claim in the rest of the answer."""
    from anima.core.services.evidence import unsupported

    if level is None:
        return False
    if level in ("none", "vague") and not _ADMITS.search(reply):
        return True
    return bool(baseless(level, reply, known)) or unsupported(level, reply, known)


_PICK = "从写着的关于对方的事里挑一两件，直接说出来，比如喜欢什么、怕什么、在做什么。不说是哪天，不编在哪里发生过什么。什么都没写，就只说认得。"
_WRITTEN = "\n（旁注，不是对方说的：只说记忆或这次对话里有的。对方问到而那里没有写的，直说这一点记不清，不要猜。）"
_ASIDE = {"none": "\n（旁注，不是对方说的：没有找到这件事的记忆。参考或这次对话里正好写着才算，常识和作品除外。否则用你平时的口气承认这件事想不起来了，再顺着对方问的这件事请 TA 讲给你听。两句以内，不要编经过。）",
          "vague": "\n（旁注，不是对方说的：你不知道指的是哪件事。这次对话里看不出来，就只问是哪一件。）",
          "faint": _WRITTEN, "clear": _WRITTEN,
          "known": f"\n（旁注，不是对方说的：对方想知道你认不认得 TA。{_PICK}两句以内。）"}


_NEW = "\n（旁注，不是对方说的：对方想知道你认不认得 TA。你们才认识，还没记下 TA 的事。用一句话说认得，再问一件你想知道的。不说 TA 喜欢什么、说过什么、做过什么。）"


def aside(level: Level | None, bare: bool = False) -> str:
    """The same once more, right behind the question. Small models hardly heed what stands far above it."""
    return _NEW if bare and level == "known" else _ASIDE.get(level or "", "")


def think_again(level: Level | None, reply: str, known: str) -> str:
    """Behind the question instead of ``aside``. Further up it would be passed over just like the first time."""
    wrong = "、".join(f"「{w}」" for w in baseless(level, reply, known)[:4])
    if level == "known":
        return f"\n（旁注，不是对方说的：你刚才想这样回答「{reply[:200]}」，其中{wrong}发生的事没有写过，是编的。重新回答。{_PICK}两句以内。）"
    if wrong:
        return f"\n（旁注，不是对方说的：你刚才想说{wrong}，但记忆里没有写，这是编的。重新回答，只说真的写着的，再直说日期或时间记不清了。）"
    return (f"\n（旁注，不是对方说的：你刚才想这样回答「{reply[:200]}」，里面的经过在参考和这次对话里都找不到，是编的。"
            "全部去掉，用一两句话老实说想不起来了，或者问清楚是哪件事。确实是常识或作品的话，照原样回答。）")


def for_app(level: Level) -> str:
    return _TO_APP[level]
