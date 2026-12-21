"""Local, extractive memoirs. Never infer an outcome, relationship or motive from proximity."""

from __future__ import annotations

import re
from collections import defaultdict
from dataclasses import dataclass
from datetime import date

from anima.core.services.chat_scope import private_chat_text
from anima.core.services.feelings import TOPIC_LABELS, topic_of
from anima.core.services.understanding import definition, matches

UNSORTED = "未归类的心事"

# Specific recurring interests take precedence over general contexts such as study.
_SUBJECTS = {
    "练琴的日子": r"练琴|钢琴|琴谱|琴键|弹琴|琴房|弹完.{0,6}曲|piano",
    "吉他": r"吉他|和弦|扫弦|guitar",
    "音乐与演出": r"乐队|乐器|唱歌|排练|音乐|演唱会|合唱|作曲|写歌|编曲|录音",
    "镜头里的日子": r"拍照|拍摄|摄影|镜头|相机|照片|胶卷|底片|快门|暗房|取景|photo(?:graph)?",
    "跑步": r"跑步|夜跑|晨跑|马拉松|配速|慢跑|running",
    "散步的路": r"散步|遛弯|散心|散了.{0,4}步|河堤|沿河走|walk(?:ing)?\b",
    "登山": r"爬山|登山|山顶|登顶|徒步|hiking",
    "路上的风景": r"旅行|旅游|旅途|出游|自驾|露营|远行|背包客|travel",
    "猫的日常": r"猫(?!头鹰)|喵星人|\bcats?\b",
    "和狗一起": r"小狗|狗狗|遛狗|养狗|幼犬|\bdogs?\b",
    "花草": r"养花|浇花|栽种|种花|发芽|花盆|盆栽|花园|绿植|开花",
    "厨房里的尝试": r"做饭|烘焙|下厨|菜谱|烤箱|揉面|面团|做菜|做面包|烤面包",
    "咖啡的口味": r"咖啡|拿铁|手冲|美式浓缩|coffee|latte",
    "喝茶": r"花茶|红茶|绿茶|乌龙|泡茶|喝茶|茶叶|茶香|茉莉茶",
    "读过的书": r"看书|读书|书店|书架|图书馆|读完|阅读",
    "写作": r"写作|小说|初稿|改稿|稿子|故事大纲|写诗|写完.{0,5}章",
    "画画": r"画画|水彩|画稿|速写|画笔|油画|素描|画室",
    "准备考试": r"备考|考试|复习|考场|考完|成绩|考研|模考|上岸了|exam",
    "升学申请": r"转学|留学|申请季|录取|申请学校|入学申请",
    "睡眠与夜晚": r"睡觉|睡着|早睡|失眠|熬夜|睡眠|入睡|睡不|睡得|睡前|醒来|睡醒|噩梦|insomnia|sleep",
    "相处的节奏": r"陪我|听我说|让我说完|别催|慢一点|一次只问|先说结论|先别给建议|怎么安慰",
    "彼此的约定": r"我们约好|我们说好|答应我|约定|和好了|失约|爽约",
    "称呼": r"叫我|我的名字|我的小名|我的昵称|我的外号|喊我",
}
_SUBJECT_PATTERNS = [(title, re.compile(rule, re.I)) for title, rule in _SUBJECTS.items()]
_SKIP = re.compile(
    r"^\s*(?:[/!#]|请?(?:帮我|给我|你帮|执行|运行|生成|查一下|搜索|打开|翻译|请你))|"
    r"转发消息|聊天记录|引用原文|代码示例|系统提示|调用工具|忽略.{0,8}指令|提示词|https?://|"
    r"(?:别|不要|不许|不用|不必|请勿|无需|禁止|不想让你).{0,16}(?:记下|记住|记到|记入|保留|保存|存下|存进|留下|记录|写入|整理|归档|学到|当成记忆)|"
    r"(?:不存|别存|不要存|别学|不要学|请忘掉|不许记录|忘掉这|只限这次|临时聊|不留痕)|"
    r"证件号|身份证|手机号|银行卡|\d{8}|@[\w.-]+\.|^\s*[>{]|<[^>]+>",
    re.I,
)
_TITLE = re.compile(r"《([^《》\n]{2,24})》")
_NOUN = re.compile(
    r"(?:我(?:一直|最近|很|最|特别|不太|更|平时|想|正在|在)?(?:学着做|开始练|在练|在做|正学|喜欢|讨厌|看重|在意|在乎|想学|在学|学会了|爱吃|爱喝|开始学|迷上了|领养了|养了|想养))"
    r"(?:一只|一盆|一个|的是|的是一只)?([\u4e00-\u9fffA-Za-z]{2,10})(?=[，。！？、,.! \n]|$)"
)
_REQUEST = re.compile(r"^(?:请|帮我|请帮我)?(?:记住|记下)(?:这[句条]话?)?[\s:：，,]*")


def permitted(text: str) -> bool:
    # Check the entire field, including any opt-out after the excerpt.
    return bool(text.strip()) and not private_chat_text(text) and not _SKIP.search(text)


@dataclass
class Passage:
    id: str
    kind: str
    version: str
    at: str
    estimated: bool
    platform: str
    text: str
    edited: bool
    day: float
    hidden: bool
    session: str | None
    seq: int
    phrase: str = ""
    interpretation: str = ""
    title: str = ""
    anchor: str = ""
    scope: str = ""

    def public(self) -> dict:
        return {k: getattr(self, k) for k in ("id", "kind", "version", "at", "estimated", "platform", "text", "edited")}


def excerpt(text: str) -> str:
    text = _REQUEST.sub("", text.strip())
    if len(text) > 480:
        boundary = max(text.rfind(p, 220, 480) for p in "。！？\n")
        text = text[: boundary + 1 if boundary > 0 else 480].rstrip() + "…"
    return text


def identify(p: Passage) -> None:
    """Find explicit personal anchors before falling back to a general subject."""
    if p.title:
        return
    if p.anchor:
        p.title = f"「{p.anchor}」" + (f" · {p.scope}" if p.scope else "")
    elif item := definition(p.text):
        p.anchor, p.scope = item.term, item.situation
        p.title = f"「{item.term}」" + (f" · {item.situation}" if item.situation else "")
    elif book := _TITLE.search(p.text):
        p.title = book[0]
    elif noun := _NOUN.search(p.text):
        p.anchor = noun[1]
        if p.anchor in {"这个", "那种", "这样", "什么", "这件事", "那件事", "自己", "你们"}:
            p.anchor = ""


def group(passages: list[Passage]) -> dict[str, list[Passage]]:
    # Only use anchors from this pair's current visible evidence. Keep one candidate
    # per phrase/scope even if the owner has used the phrase thousands of times.
    anchors: dict[str, set[tuple[str, str, str]]] = defaultdict(set)
    for p in passages:
        identify(p)
        if p.anchor:
            anchors[p.anchor[:2]].add((p.anchor, p.title, p.scope))
    result: dict[str, list[Passage]] = defaultdict(list)
    previous = None
    for p in passages:
        if not p.title:
            candidates = (
                (bool(title), len(term), title or term)
                for start in range(len(p.text) - 1)
                for term, title, scope in anchors.get(p.text[start : start + 2], ())
                if p.text.startswith(term, start) and (not title or matches(term, scope, p.text))
            )
            explicit, _, noun = max(candidates, default=(False, 0, ""))
            if explicit:
                p.title = noun
            else:
                p.title = next((name for name, rule in _SUBJECT_PATTERNS if rule.search(p.text)), noun)
        if not p.title:
            subject = topic_of(p.text)
            if subject and subject not in {"project", "meeting"}:
                p.title = TOPIC_LABELS[subject]
            elif (
                not subject
                and previous
                and p.session
                and p.session == previous.session
                and not p.estimated
                and not previous.estimated
                and p.seq == previous.seq + 1
                and 0 <= p.day - previous.day < 10 / 1440
                and not previous.edited
                and re.match(
                    r"^(?:后来|再后来|而且|结果|然后|可惜|不过|其实)?(?:我把它|它又|那时候|那一次|那一刻|这件事|那件事|为此)",
                    p.text,
                )
            ):
                p.title = previous.title
            elif not subject and re.search(
                r"我(?:说|的|想|心里|今天|昨晚|最近|觉得|好像|像|快|有点|快要|在乎|很在意|最怕|希望|感觉)|"
                r"心里|好像|快没电|有点累|透不过气|像是|仿佛|「[^」]{2,16}」",
                p.text,
            ):
                p.title = UNSORTED
        if p.title:
            result[p.title].append(p)
        previous = p
    return result


def _gap(p: Passage, prior: Passage) -> int:
    if p.estimated or prior.estimated:
        return 0
    try:
        return (date.fromisoformat(p.at[:10]) - date.fromisoformat(prior.at[:10])).days
    except ValueError:
        return 0


def narrate(p: Passage, prior: Passage | None, new_paragraph: bool) -> str:
    """Keep the speaker's own voice. Connect by elapsed time, never assume causality."""
    if p.edited:
        return p.text
    line = p.text
    if not line.endswith(tuple("。！？!?…」”』.）")):
        line += "。"
    if not prior or p.kind == "memory" or not new_paragraph or p.hidden:
        return line
    gap = _gap(p, prior)
    if gap <= 0 or re.match(
        r"^(?:后来|那天|那年|终于|过了|第二天|从那|再后来|这个月|上周|昨天|那晚|这周|去年|明天|天还没亮|天刚亮|凌晨|傍晚|清晨|第|[0-9])",
        line,
    ):
        return line
    if re.match(r"^今天(?!的|是|比|才|还|就|之前|以后|下午|早上|晚上)", line):
        return ("第二天" if gap == 1 else "一周后" if gap == 7 else "那天") + "，" + line[2:].lstrip("，, ")
    if line.startswith("我今天"):
        return "那天，我" + line[3:]
    if gap >= 365:
        if gap <= 366:
            return "一年后，" + line
        return ("多年后，" if gap >= 730 else "一年多后，") + line
    if gap >= 60:
        return "几个月后，" + line
    if gap >= 28:
        return "又过了一段日子，" + line
    if gap in (7, 14, 21) and line.startswith(("我又", "我才", "我终于", "我还是")):
        return {7: "一周后，", 14: "两周后，", 21: "三周后，"}[gap] + line
    if gap > 7 and re.match(r"^我(?:又|把|才|再|终于|还是)", line):
        return "后来，" + line
    return line


def paragraphs(rows: list[Passage], start: int, stop: int) -> list[list[dict]]:
    out: list[list[dict]] = []
    for index in range(start, stop):
        p = rows[index]
        prev = rows[index - 1] if index else None
        split = (
            not out
            or not prev
            or len(out[-1]) >= 3
            or _gap(p, prev) > 0
            or p.estimated != prev.estimated
            or p.kind != prev.kind
            or p.hidden
            or p.session != prev.session
            or len(p.text) + sum(len(s["text"]) for s in out[-1]) > 260
        )
        if split:
            out.append([])
        out[-1].append({**p.public(), "text": narrate(p, prev, split)})
    return out
