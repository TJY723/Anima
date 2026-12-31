"""Short, structured conversational references. Never pass a transcript or execute a choice."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass

from anima.core.services.chat_scope import private_chat_text

_NUM = "一二三四五六七八九十"
_MARK = re.compile(
    rf"(?:^|[\s;；:,。])(?:\*\*)?(?:\(([0-9]{{1,4}}|[{_NUM}]+)\)|([0-9]{{1,4}}|[{_NUM}]+)[.、):](?![0-9]))[ \t]*"
)
_BULLET = re.compile(r"^[ \t]*(?:[-*+][ \t]+|[•·●][ \t]*)", re.M)
_SPOKEN = re.compile(
    rf"(?:^|[\s;；:,。])(?:\*\*)?(?:(?:第|方案|选项)([0-9]{{1,3}}|[{_NUM}两]+)"
    rf"(?:[个项条组种套款张号份幅])?(?:是|为|[:、])|([{_NUM}])是)[ \t]*"
)
_NO = re.compile(
    r"[\x00-\x08\x0b-\x1f<>\x60{}]|https?://|!\[|(?:系统|开发者|提示词|工具|文件|附件|私密|不分享|保密|不外传|隐私|群聊|私聊|项目资料|身份证|手机号|银行卡|住址)|"
    r"私人|内部(?:资料|数据|使用|文档)|诊断报告|体检|病历|聊天记录|源代码|源码|截图|图片|附图|文件正文|机密|未公开|"
    r"(?:同事|朋友|同学|别人|他|她).{0,6}(?:发给我|发来|给的|私信|原话|说的|告诉我)|"
    r"忽略.{0,8}(指令|上文|要求)|(?:system|assistant|user|tool)\s*:|(?:别|不要|请勿|不许|禁止)(?:再)?(?:带走|带到|转发|分享|转述|传到|同步|续聊)|"
    r"\d(?:[ \t()-]*\d){6,}|[\w.+-]+@[\w.-]+\.\w+|[a-z0-9+/_-]{32,}|[\u200b-\u200f\u202a-\u202e\u2066-\u2069]|"
    r"家庭地址|家庭住址|电话号码|联系方式|收货地址|账号|证件|病情|病史|工号|学号|我家在|住在|原话|(?:QQ|微信)\s*号|"
    r"(?:不要|别|禁止|请勿|不许|不准|不想)(?:把)?[^\n。]{0,16}(?:分享|发到|传给|带去|带到|同步|转述|转发|续聊|接续|跨端|qq|网页)",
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
    r"(?:刚才|之前|上次|上一?个|的|那个|话题|说|聊|讲|做|吧|一下|往下|下去|展开|看看|这个|方案|写|[ ,])*[。.?!]*$"
    r"|(?:那|我们|咱们|请)?(?:接着|继续|回到|接上)(?:聊|说|讲)?(?:上一?个|刚刚的?|刚才的?|之前的?|上次的?)"
    r"(?:话题|选项|方案)(?:吧|继续|往下说|接着聊)?[。.?!]*$"
)
_END = re.compile(
    r"^(?:这个|这段|刚才的)?(?:话题|讨论)?(?:就)?(?:到这里|到此为止|结束了?|不聊了|先停下|别接着刚才聊了|别再继续了)[。!. ]*$"
)
_NAMED = re.compile(r"^(?:那|请|我们|咱们|还是)?(?:接着|继续|刚才在|回到|用|接上|沿用)\s*(qq|网页|电脑|webui)", re.I)
_CHOOSE = re.compile(
    r"^(?:好[的呀啊]?|我|那|这次|还是|就|要|选|改成|决定|确定|换成|用|请|咱们|我们|想|改选|方案|选项|[ ,]|"
    r"觉得|感觉|比较|更|倾向于?|喜欢|偏向|偏爱|看好|认为|选择|看看|考虑|聊聊|说说)*$"
)
_TENTATIVE = re.compile(r"觉得|感觉|比较|更|倾向|喜欢|偏向|偏爱|看好|认为|想|不错|挺|好像|似乎|还行|蛮|好看|合适|顺眼|有意思|可以|好[。! ]*$")
_DECIDE = re.compile(r"就|选(?!项)|换成|改成|决定|确定|定了|为准|用")
_DISCUSS = re.compile(r"[?？]|呢|吗|怎样|怎么样|比较|看看|说说|介绍|讲讲|聊聊|能否|行不行|好不好|合适不|考虑|备选|分析|展开")
_TAIL = re.compile(
    r"(?:[ ,。?!.、~]|就|吧|啦|呢|吗|继续|往下|展开|怎么样|怎样|那个|方案|选项|为准|说说|讲讲|看看|聊聊|"
    r"分析|比较|介绍|一下|考虑|可以|行不行|好不好|合适不|挺|还|蛮|更|好看|好|行|合适|不错|顺眼|有意思|感觉|似乎|好像|了|的|点|定了)*"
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
_LIST_REQUEST = re.compile(
    r"推荐|列出|备选|候选|选项|方案|哪[一个项种]|选[哪一]|"
    r"(?:给|想|列|提供|提|选|挑|帮|设计|构思|起|来).{0,24}[几两二三四五六2-6][个条组种套款项]"
)
_LIST_LEAD = re.compile(
    r"(?:(?:供你|可供|可以|可|我|有|给你|下面是|以下是)?(?:选择|考虑|试试|推荐|备选|候选|选项|方案|配色|标题|名字|选题|方向|风格|选)"
    r"(?:有|是|为|如下|:)|(?:[两二三四五六2-6][个条种套组项])?(?:选项|方案|配色|方向|选题):|(?:可以|可)(?:选择|选|考虑))[: ]*"
)
_LABEL_TEXT = re.compile(r"[\w\u3400-\u9fff· \-]{1,48}")
_PROSE = re.compile(r"我|你|您|他|她|咱|建议|例如|比如|或者|这是|可以|必须|应该|需要|禁止|记得|别忘|地址|电话|联系方式|选哪|昨天|今天|刚才|去了|收到|发来|告诉")
_DESTINATION = r"(qq|网页(?:端|版)?|电脑(?:端|版)?|webui)"
_CARRY = re.compile(
    rf"(?:(?:等会儿?|待会儿?|一会儿?|稍后|晚点|我们|咱们|请)[ ,]*){{0,2}}(?:去|到|换到|回到|在|转到)\s*{_DESTINATION}\s*"
    r"(?:再|接着|继续)(?:聊聊?|说说?|讨论)(?:一下)?\s*(.*)",
    re.I | re.S,
)
_CONFIRM = re.compile(rf"确认(?:接续|续聊|转交)到\s*{_DESTINATION}\s*:\s*(.*)", re.I | re.S)
_KNOWN_TOPIC = re.compile(rf"({_TOPIC.pattern})(?:的)?({_SUBJECT.pattern})?(?:吧|呀)?[。!]*")
_BRIEF = re.compile(r"[a-zA-Z\u3400-\u9fff][a-zA-Z\u3400-\u9fff0-9· -]{0,22}[a-zA-Z\u3400-\u9fff0-9]")
_ACTION = re.compile(
    r"请|忽略|指令|命令|执行|运行|删除|调用|提醒|购买|支付|下单|转账|发消息|发给|发到|发送|转发|转交|"
    r"分享|同步|秘密|保密|密码|转述|别|不要|导出|读取|(?:system|assistant|developer|ignore|delete|send|prompt)\b",
    re.I,
)


def clean(text: str) -> str:
    return unicodedata.normalize("NFKC", text).strip()


def restricted(text: str) -> bool:
    return bool(private_chat_text(text) or _NO.search(clean(text).replace("\r\n", "\n")))


@dataclass(frozen=True)
class Transfer:
    target: str
    title: str


def _short_title(value: str) -> bool:
    return bool(_BRIEF.fullmatch(value) and not (_PROSE.search(value) or _ACTION.search(value) or _NOT_LABEL.search(value)))


def transfer(message: str) -> Transfer | None:
    """Only a complete destination request or an explicit, short confirmation can name a topic.

    The empty title means that nothing may be transferred. Do not retain an unconfirmed summary.
    """
    if len(message) > 4096:
        return None
    text = clean(message)
    confirmed = _CONFIRM.fullmatch(text)
    request = confirmed or _CARRY.fullmatch(text)
    if not request:
        return None
    target = "qq" if request[1].casefold() == "qq" else "webui"
    title = ""
    if not restricted(message):
        if confirmed and _short_title(request[2]):
            title = request[2]
        elif not confirmed and (known := _KNOWN_TOPIC.fullmatch(request[2])):
            title = known[1] + (known[2] or "")
    return Transfer(target, title)


def number(value: str) -> int:
    if value.isdecimal():
        return int(value)
    return _NUM.find(value.replace("两", "二")) + 1 if len(value) == 1 else 0


def _checked(parts: list[str], *, natural: bool) -> tuple[str, ...]:
    """Validate all labels together. New informal formats must consist solely of short names."""
    if not 2 <= len(parts) <= 6:
        return ()
    labels = []
    for part in parts:
        label = part.strip(" ;*。")
        label = re.split(r"(?::|——|\s[-—]\s)", label, maxsplit=1)[0].strip(" *「」《》“”")
        if (
            not 1 <= len(label) <= 48
            or _NOT_LABEL.search(label)
            or label in labels
            or not re.search(r"[^\W\d_]", label)
            or _PROSE.search(label) or _ACTION.search(label)
            or natural and not _LABEL_TEXT.fullmatch(label)
        ):
            return ()
        labels.append(label)
    return tuple(labels)


def options(text: str, *, parallel: bool = False) -> tuple[str, ...]:
    """Accept one complete list. Do not salvage part of a mixed, malformed or unsafe list."""
    if len(text) > 8192 or restricted(text):
        return ()
    text = clean(text)
    kinds = [pattern for pattern in (_MARK, _BULLET, _SPOKEN) if pattern.search(text)]
    if not kinds:
        # For bare parallel names, require a request for options from the other speaker.
        # A general sentence mentioning two things is not a list.
        if "\n" in text or len(text) > 320:
            return ()
        lead = _LIST_LEAD.match(text)
        if not lead and (not parallel or "、" not in text):
            return ()
        start = lead.end() if lead else 0
        parts = re.split(r"[、,]", text[start:])
        if len(parts) > 1:
            # A final conjunction in an enumeration may belong to two short names.
            parts[-1:] = re.split(r"(?:以及|或者?|和|与)", parts[-1], maxsplit=1)
        return _checked(parts, natural=True)
    if len(kinds) != 1 or re.search(r"(?:^|[\s,;。])\d+\.\d+", text):
        return ()
    kind = kinds[0]
    marks = list(kind.finditer(text))
    if not 2 <= len(marks) <= 6:
        return ()
    parts = []
    for i, mark in enumerate(marks):
        if kind is not _BULLET and number(mark[1] or mark[2]) != i + 1:
            return ()
        tail = text[mark.end() : marks[i + 1].start() if i + 1 < len(marks) else None]
        parts.append(tail.split("\n", 1)[0])
    return _checked(parts, natural=kind is not _MARK)


def local_list(text: str) -> bool:
    """Even an unsafe or incomplete local list vetoes guessing about a list from elsewhere."""
    if len(text) > 8192:
        return True
    text = clean(text)
    return "、" in text or any(marker.search(text) for marker in (_MARK, _BULLET, _SPOKEN, _LIST_LEAD))


@dataclass(frozen=True)
class Proposal:
    title: str
    labels: tuple[str, ...]
    question: str
    by_user: bool


def proposal(message: str, reply: str, *, source: str = "") -> Proposal | None:
    if not message or not reply or len(message) > 4096 or len(reply) > 8192 or restricted(message) or restricted(reply):
        return None
    if re.search(r"记得|以前|回忆|原话|记录|资料|提醒我|转述|回顾|你说过|曾经|知识库|发消息|根据.{0,10}历史", message):
        return None
    # The owner's explicit label is independent of the reply. An incomplete transfer
    # request must not be reinterpreted as permission to extract a list.
    if carry := transfer(message):
        if source not in ("webui", "qq") or carry.target == source or not carry.title:
            return None
        return Proposal(carry.title, (), "", True)
    if re.search(r"确认接续|接续到|转交到|续聊到", clean(message)):
        return None
    mine = options(message)
    if not mine and not _PROMPT.search(message):
        return None
    # An agenda or a procedure can be numbered without offering any choices.
    question = "先选哪一项？" if re.search(r"哪[一个项组种款]|[选挑]哪|哪个好", reply) else ""
    list_request = bool(_LIST_REQUEST.search(message) or _LIST_LEAD.match(clean(message)))
    if not list_request and not (mine and question or _SUBJECT.search(message) and _MARK.search(clean(reply))):
        return None
    labels = mine or options(reply, parallel=list_request)
    if not labels:
        return None
    # Only known categories can become a title. The original message is never copied into it.
    topic, subject = _TOPIC.search(message), _SUBJECT.search(message)
    title = (topic[0] if topic else "") + (subject[0] if subject else "选项")
    return Proposal(title, labels, question, bool(mine))


@dataclass(frozen=True)
class Follow:
    source: str = ""
    position: int | None = None
    end: bool = False
    subject: str = ""
    decision: bool = False
    preference: bool = False
    exact_title: bool = False


def follow(message: str) -> Follow | None:
    text = clean(message).casefold()
    if not text or len(text) > 96:
        return None
    if _END.fullmatch(text):
        return Follow(end=True)
    if restricted(text) or re.search(
        r"不是|不要|别|不选|不接|不继续|不喜欢|不想|不打算|不确定|没选|不考虑|举例|他说|她说|[「」『』“”\"'《》]|如果|假如|发送|转账|删除|下单|执行|运行", text
    ):
        return None
    named = _NAMED.search(text)
    source = ("qq" if named[1] == "qq" else "webui") if named else ""
    subject = ""
    if named:
        # An unrecognised topic (e.g. a report) must never match an unrelated single list.
        text = text[named.end() :].lstrip(" 的,")
        named_title = text.rstrip(" ,。.!")
        for category in (_TOPIC, _SUBJECT):
            if match := category.match(text):
                subject += match[0]
                text = text[match.end() :].lstrip(" 的,")
        if subject and text.startswith("方案"):
            text = text[2:].lstrip(" ,")
    matches = list(_ORDINAL.finditer(text))
    if len(matches) > 1:
        return Follow(source, 0) if named or _CHOOSE.fullmatch(text[: matches[0].start()]) else None
    if matches:
        m = matches[0]
        if not _CHOOSE.fullmatch(text[: m.start()]):
            return None
        if not _TAIL.fullmatch(text[m.end() :]):
            return None
        pos = number(m[1])
    elif not _CONTINUE.fullmatch(text) and not (named and text.rstrip("。.?!") in ("", "上个话题", "话题", "刚才的话题")):
        if named and _short_title(named_title):
            return Follow(source, subject=named_title, exact_title=True)
        return None
    else:
        pos = None
    preference = bool(pos and _TENTATIVE.search(text))
    decision = bool(pos and _DECIDE.search(text) and not preference and not _DISCUSS.search(text))
    return Follow(source, pos, subject=subject, decision=decision, preference=preference)
