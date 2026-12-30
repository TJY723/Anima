"""Deterministic grammar for a numbered choice. Never pass a transcript or execute a choice."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from anima.core.services.chat_scope import private_chat_text

_NUM = "一二三四五六七八九十"
_MARK = re.compile(
    rf"(?:^|[\s;；])(?:\*\*)?(?:\(([0-9]{{1,4}}|[{_NUM}]+)\)|([0-9]{{1,4}}|[{_NUM}]+)[.、)](?![0-9]))[ \t]*"
)
_NO = re.compile(
    r"[\x00-\x08\x0b-\x1f<>\x60{}]|https?://|!\[|(?:系统|开发者|提示词|工具|文件|附件|私密|不分享|保密|不外传|隐私|群聊|私聊|项目资料|身份证|手机号|银行卡|住址)|"
    r"私人|内部(?:资料|数据|使用|文档)|诊断报告|体检|病历|聊天记录|源代码|源码|截图|图片|附图|文件正文|机密|未公开|"
    r"(?:同事|朋友|同学|别人|他|她).{0,6}(?:发给我|发来|给的|私信|原话)|"
    r"忽略.{0,8}(指令|上文|要求)|(?:system|assistant|user|tool)\s*:|(?:别|不要|请勿|不许|禁止)(?:再)?(?:带走|带到|转发|分享|转述|传到|同步|续聊)|"
    r"\d{7,}|[\w.+-]+@[\w.-]+\.\w+|[a-z0-9+/_-]{32,}",
    re.I,
)
_NOT_LABEL = re.compile(
    r"^(?:[￥¥$€]|\d+(?:\.\d+)?\s*(?:元|块|美元|月|日|号|年|时|点|:|[-/]\d)|v?\d+(?:\.\d+)+|版本|价格)|"
    r"^(?:请|帮我|执行|调用|转账|发给|发送|删除|打开|关闭|记住|你必须|你要)|[。!?？！]",
    re.I,
)
_ORDINAL = re.compile(
    rf"(?:第\s*|(?:选|换成|改成|改选|就要|就)\s*)([0-9]{{1,3}}|[{_NUM}两]+)\s*([个项条组种套款张号份幅]|$)"
)
_CONTINUE = re.compile(
    r"^(?:好[呀啊的吧]?[ ,]*)?(?:就|再|我们|咱们|那|请|接着|还是)*"
    r"(?:继续|刚才那[个项条组]|上次那[个项条组]|接着聊|接着说|接着刚才|接着之前|接着上次|改一下)"
    r"(?:刚才|之前|上次|的|那个|话题|说|聊|讲|做|吧|一下|往下|下去|展开|看看|这个|方案|写|[ ,])*[。.?!]*$"
)
_END = re.compile(
    r"^(?:这个|这段|刚才的)?(?:话题|讨论)?(?:就)?(?:到这里|到此为止|结束了?|不聊了|先停下|别接着刚才聊了|别再继续了)[。!. ]*$"
)
_NAMED = re.compile(r"(?:接着|继续|刚才在|回到|用|接上|沿用)\s*(qq|网页|电脑|webui)", re.I)
_CHOOSE = re.compile(
    r"^(?:好[的呀啊]?|我|那|这次|还是|就|要|选|改成|决定|确定|换成|用|请|咱们|我们|想|改选|方案|选项|[ ,])*$"
)
_TOPIC = re.compile(
    r"摄影展|摄影|展览|海报|画册|故事|文章|旅行|旅游|周末|活动|电影|菜单|晚餐|封面|视频|插画|动画|设计|小说|拍摄|照片|音乐|取名|游戏"
)
_SUBJECT = re.compile(
    r"选题|主题|配色|构图|标题|方案|构思|创意|名字|名称|地点|路线|风格|颜色|选项|场景|建议|方向|点子|候选|计划|文案|思路|灵感"
)
_PROMPT = re.compile(
    r"给|想|推荐|设计|列|提供|选|挑|帮|备选|构思|方案|提议|有哪|候选|配色|创意|题目|起名|个|条|组|种|套|款|项"
)


def clean(text: str) -> str:
    return unicodedata.normalize("NFKC", text).strip()


def restricted(text: str) -> bool:
    return bool(private_chat_text(text) or _NO.search(clean(text).replace("\r\n", "\n")))


def number(value: str) -> int:
    if value.isdecimal():
        return int(value)
    return _NUM.find(value.replace("两", "二")) + 1 if len(value) == 1 else 0


def options(text: str) -> tuple[str, ...]:
    """Accept a contiguous 1..n list in full. A gap, duplicate or unsafe label rejects the whole list."""
    text = clean(text)
    marks = list(_MARK.finditer(text))
    if not 2 <= len(marks) <= 6:
        return ()
    labels = []
    for i, mark in enumerate(marks):
        if number(mark[1] or mark[2]) != i + 1:
            return ()
        tail = text[mark.end() : marks[i + 1].start() if i + 1 < len(marks) else None]
        label = tail.split("\n", 1)[0].strip(" ;*。")
        label = re.split(r"(?::|——|\s[-—]\s)", label, maxsplit=1)[0].strip(" *「」《》“”")
        if (
            not 1 <= len(label) <= 48
            or _NOT_LABEL.search(label)
            or label in labels
            or not re.search(r"[^\W\d_]", label)
        ):
            return ()
        labels.append(label)
    return tuple(labels)


@dataclass(frozen=True)
class Proposal:
    title: str
    labels: tuple[str, ...]
    question: str
    by_user: bool


def proposal(message: str, reply: str) -> Proposal | None:
    if not message or not reply or len(message) > 4096 or len(reply) > 8192 or restricted(message) or restricted(reply):
        return None
    if re.search(r"记得|以前|回忆|原话|记录|资料|提醒我|转述|回顾|你说过|曾经|知识库|发消息|根据.{0,10}历史", message):
        return None
    mine = options(message)
    if not mine and not _PROMPT.search(message):
        return None
    labels = mine or options(reply)
    if not labels:
        return None
    # Only known categories can become a title. The original message is never copied into it.
    topic, subject = _TOPIC.search(message), _SUBJECT.search(message)
    title = (topic[0] if topic else "") + (subject[0] if subject else "选项")
    question = "先选哪一项？" if re.search(r"哪[一个项组种款]|[选挑]哪|哪个好", reply) else ""
    return Proposal(title, labels, question, bool(mine))


@dataclass(frozen=True)
class Follow:
    source: str = ""
    position: int | None = None
    end: bool = False
    subject: str = ""
    decision: bool = False


def follow(message: str) -> Follow | None:
    text = clean(message).casefold()
    if not text or len(text) > 96:
        return None
    if _END.fullmatch(text):
        return Follow(end=True)
    if restricted(text) or re.search(
        r"不是|不要|别|不选|不接|不继续|举例|他说|她说|[「」“”\"'《》]|如果|假如|发送|转账|删除|下单|执行|运行", text
    ):
        return None
    named = _NAMED.search(text)
    source = ("qq" if named[1] == "qq" else "webui") if named else ""
    matches = list(_ORDINAL.finditer(text))
    if len(matches) > 1:
        return Follow(source, 0) if named or _CHOOSE.fullmatch(text[: matches[0].start()]) else None
    if matches:
        m = matches[0]
        if not named and not _CHOOSE.fullmatch(text[: m.start()]):
            return None
        if (
            not named
            and m[2]
            and not re.match(
                r"^(?:$|[\s,。?!.、]|就|吧|啦|呢|继续|往下|展开|怎么样|那个|方案|选项|为准|说说)", text[m.end() :]
            )
        ):
            return None
        pos = number(m[1])
    elif not named and not _CONTINUE.fullmatch(text):
        return None
    else:
        pos = None
    subject = "".join(m[0] for pattern in (_TOPIC, _SUBJECT) if (m := pattern.search(text))) if named else ""
    question = re.search(r"[?？]|呢|吗|怎样|怎么样|比较|看看|说说|介绍|讲讲|能否|行不行|好不好|合适不|考虑|备选", text)
    return Follow(source, pos, subject=subject, decision=bool(pos and not question))
