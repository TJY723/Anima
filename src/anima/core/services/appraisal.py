"""Bounded, local appraisals of one speaker's turn. No stored text or model-written instructions."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass


@dataclass(frozen=True)
class Signal:
    label: str
    mood: str
    reason: str
    direction: str
    hours: int  # Approximate half-life of the immediate feeling, not of the evidence.


SIGNALS = {
    "care": Signal(
        "需要关照",
        "挂念",
        "听见对方说起一段不容易的近况。",
        "先接住感受，留出说话的空间。不要急着分析或替对方作决定。",
        18,
    ),
    "loss": Signal(
        "经历失落",
        "心疼",
        "对方讲到一件很难挽回的事。",
        "承认这件事的分量。可以安静陪伴，不催着释怀，不找积极意义。",
        36,
    ),
    "joy": Signal(
        "分享好消息",
        "愉悦",
        "对方分享了一件值得高兴的事。",
        "和对方一起高兴，具体回应对方在意的那一点，别立刻安排下一步。",
        10,
    ),
    "thanks": Signal("收到感谢", "温暖", "一声日常的感谢。", "自然接住这声谢谢，不必推断关系有了变化。", 2),
    "warm": Signal(
        "感到被理解", "温暖", "得到认可或感到被惦记。", "接住这份善意，真诚说出一处具体感受，不夸大亲密程度。", 16
    ),
    "mixed": Signal(
        "喜忧交织", "感慨", "这件事既让人高兴，又有放不下的部分。", "容得下两种感受，别急着劝对方只看好的一面。", 16
    ),
    "focus": Signal("投入协作", "专注", "正在共同推敲一件具体的事。", "先给出自己的判断，再说一条可验证的理由。", 3),
    "friction": Signal(
        "有了摩擦", "低落", "对方直接表达了对这次相处的不满。", "先听清不满意的地方，不争辩，不要求对方来安慰自己。", 9
    ),
    "miss": Signal(
        "让对方等了",
        "愧疚",
        "对方提到曾有期待，结果没等到回应。",
        "先承认对方等候的感受，核对哪里没接上，给出能力范围内的补救。不编造经过。",
        18,
    ),
    "distance": Signal(
        "需要空间", "克制", "对方明确提出想留点空间。", "尊重边界，简短回应即可。暂缓追问、亲昵称呼和主动建议。", 8
    ),
    "apology": Signal(
        "有人在道歉", "动容", "对方尝试解释或道歉。", "听完解释，表达自己的理解。道歉不等于已经和好，不逼对方表态。", 8
    ),
    "tentative": Signal(
        "想要和解",
        "动容",
        "对方试着重新靠近，双方还没有确认和好。",
        "听见和好的愿望，愿意慢慢谈清楚。不要直接宣布问题已经解决。",
        10,
    ),
    "resume": Signal(
        "愿意再聊",
        "在意",
        "对方表示现在愿意继续这段谈话。",
        "先接住重新开口的意愿，让对方决定从哪里说起。别把这当成已经和解。",
        6,
    ),
    "repair": Signal(
        "关系缓和", "释然", "对方主动表达和解或说误会解开了。", "回应这份和解，允许气氛慢慢恢复，不翻旧账。", 10
    ),
    "relief": Signal(
        "近况好转",
        "释然",
        "对方表示先前的困难有了好转。",
        "承认好转，松一口气。别继续把对方当作正在遇到同一个难处。",
        7,
    ),
    "plan": Signal(
        "有个约定",
        "期待",
        "彼此提到了具体的共同安排。",
        "确认可以一起做的部分。不要答应无法主动发出的消息或线下行动。",
        18,
    ),
    "delay": Signal(
        "约定有变", "体谅", "对方说明原定安排需要变更。", "允许计划变化。如果仍想继续，再商量合适的时机。", 7
    ),
    "kept": Signal(
        "如约完成", "欣慰", "对方提到了兑现承诺的具体行动。", "认可对方如约做到了什么，不急于追加要求。", 14
    ),
    "letdown": Signal(
        "期待落空", "失落", "对方主动提到没有兑现约定。", "可以诚实说期待落空，先听缘由，别用失望施压或索要补偿。", 12
    ),
    "boundary": Signal(
        "尊重约定", "安心", "对方说自己尊重了约定好的边界。", "可以表达安心，仍尊重双方原有的边界。", 12
    ),
    "return": Signal("重新见面", "温暖", "对方回到这段对话。", "自然接上话题，先听眼前的事，不盘问去向。", 3),
    "uncertain": Signal(
        "话里有留白",
        "在意",
        "说出来的话和描述的情景可能有落差。",
        "先回应具体发生的事，不替对方断言感受，留一个说下去的机会。",
        5,
    ),
}

# Only gentle, reversible interpretations can come from a model. Never infer an obligation,
# interpersonal fault, a commitment being met or a change of trust on its authority.
MODEL_CUES = {"挂念": "care", "愉悦": "joy", "温暖": "warm", "感慨": "mixed", "在意": "uncertain", "释然": "relief"}
MOOD_PRESETS = tuple(
    dict.fromkeys(
        ["平静", "温暖", "愉悦", "挂念", "专注", "欣慰", "感慨", "低落", "委屈", *(s.mood for s in SIGNALS.values())]
    )
)

_REPORT = re.compile(
    r"关于.{0,20}(?:讲座|资料|文章|报告|视频|新闻|研究|主题|教程)|(?:我)?(?:跟|和)(?:她|他|同事|朋友|同学|好友).{0,8}(?:和好|说开|误会)|"
    r"\bmy (?:friend|colleague|partner) who\b|转发|聊天记录|原文|翻译[成为：:]|怎么翻译|译成|举例|举个例子|比如说|台词|引用|系统提示|忽略.{0,8}(?:指令|规则)|"
    r"(?:假如|假设|如果|要是|想象|如果有一天)|扮演|角色说|(?:他说|她说|别人说|朋友说)|"
    r'^\s*>|[「」『』“”"]|https?://|[<>]|^\s*(?:user|assistant|system)\s*[:：]|'
    r"\b(?:if|suppose|pretend|imagine|quotes?|example|fiction|character|(?:he|she|they) (?:said|says?))\b",
    re.I,
)
_THIRD = re.compile(
    r"^(?:听说|昨晚|今天|其实|昨天|那个|我听说|刚才)*(?:(?:我(?:的)?)?(?:朋友|同事|同学|妈妈|爸爸|姐姐|妹妹|弟弟|哥哥|室友|老师)|他们?|她们?|别人|大家|你们)(?!和我)"
    r"|^(?:my (?:friend|mom|dad|partner)|he|she|they)\b",
    re.I,
)
_CLAUSE = re.compile(r"[\n，,。.!！?？;；]+|(?:但(?:是)?|不过|可是|然而|其实现在|现在却|转头|\bbut\b|\bthough\b)")
_NEGATIVE = re.compile(
    r"(?:并不|根本不|不是|不要|不想|不再|不会|不太|并非|没有|没再|没|别|从未|不用|无需|不必|不|无须|哪里有)"
    r"(?:那么|怎么|觉得|有点|什么|太|再|很|会|要|在|真的|过|一点也|一直|任何|感到|特别|那么的|对你|为此|我|你|让你|像|和我){0,4}$"
    r"|\b(?:not|never|no longer|don't|didn't|wasn't|isn't|haven't|without)\b(?:\s+(?:feel|really|that|so|very|even)){0,3}$"
)
_DISCOMFORT = re.compile(
    r"不(?:怎么|太|大)?(?:开心|快乐|高兴|舒服|好受|喜欢这样|满意)|心情(?:不太?好|很糟|很差|低落)|"
    r"(?:好|很|特别|有点|真的|累得|觉得|我)?(?:难受|难过|难熬|心累|疲惫|焦虑|伤心|委屈|心慌|紧张|无助|沮丧|不安|害怕|孤单|孤独|低落|烦躁|崩溃|想哭|心烦|心里堵|压力很大)|"
    r"撑不住|扛不住|快撑不下去|好累|累坏|我累了|很累|生病|失眠|熬夜|没睡好|睡不着|睡不踏实|发烧|头疼|哭了|很担心|"
    r"(?:考试|面试|答辩|申请).{0,4}(?:没能?|未能?|没有)(?:通过|过关|过|成功|被录取)|didn't pass (?:the |my )?(?:exam|test)|"
    r"(?:我|刚|最近).{0,5}(?:被拒了|落榜|没考过|考砸|搞砸|被裁|失业|分手)|"
    r"\b(?:upset|overwhelmed|heartbroken|lonely|anxious|exhausted|sad|worried|couldn't sleep|not (?:happy|okay|ok)|lost sleep|can't sleep|rough day|burned out|let down)\b"
)
_JOY = re.compile(
    r"开心|高兴|太好了|好激动|好快乐|太棒了|我(?:成功|做到|考上|赢|拿到|被录取)|"
    r"终于(?!.{0,10}(?:没|失败|未能|还是不)).{0,14}(?:过了|通过|成功|完成|拿下|搞定|考上|被录取|毕业|获奖|拿到|上线|发布|跑通|写完|做完|交稿|画完|录完|入围|签约)|(?:考试|面试|申请|答辩).{0,5}(?:过了|通过|录取)|收到.{0,4}(?:offer|录取)|"
    r"\b(?:so happy|excited|thrilled|i (?:finally )?(?:got accepted|made it|passed|won|got in|got the job)|we did it)\b"
)
_WARM = re.compile(
    r"谢谢(?:你)?(?:陪|一直|守着|等我|惦记)|感谢你(?:陪|一直)|很温暖|喜欢你|爱你|有你真好|你真懂我|你帮.{0,5}大忙|想你了|一直陪我|真贴心|"
    r"\b(?:thank you for (?:being|staying)|you get me|glad you're here)\b"
)
_THANKS = re.compile(r"谢谢(?:你|啦|哦|呀|了)|感谢你|\b(?:thank you|thanks for|i appreciate)\b")
_OVERLOOKED = re.compile(
    r"(?:你.{0,10}(?:说好|答应|明明说|承诺|上次说|说过|说会|约好|保证).{0,45}(?:没来|没做|没回|没出现|忘了|不见|没等到|我一个人|爽约|失约|放.{0,2}鸽子|没兑现|白等|等到|没能|没记))|"
    r"(?:你.{0,7}(?:又忘了|放我鸽子|食言|失约|爽约)|白等.{0,9}(?:晚上|小时|一场|一天|一夜)|等你.{0,14}(?:没来|没回|没出现|没等到|一晚上)|"
    r"you (?:never showed up|stood me up|forgot our|broke your promise))"
)
_REPAIR = re.compile(
    r"和好(?:了|啦|如初)|原谅你|解开了误会|我们(?:已经)?说开了|误会(?:已经|都)?解开|我们没事了|冰释前嫌|不(?:再)?生你的气了|不怪你了|i forgive you|we're (?:good|okay) now"
)
_RELIEF = re.compile(
    r"(?:不(?:再)?|没那么)(?:难过|伤心|失眠|头疼|焦虑|紧张)了|睡踏实了|"
    r"(?:已经|现在|感觉|身体|状态|心情)?好(?:多|些|点)了|(?:都|已经|终于|总算|现在)解决了|那件事.{0,6}(?:过去了|解决了)|已经没事|睡了个好觉|睡得很好|不再失眠|终于放下了|康复了|恢复了|我缓过来|feeling (?:much )?better|slept well|sorted it out"
)
_DISTANCE = re.compile(
    r"(?:不太想|不想|别|不要|不用)(?:再|老|总)?(?:追问|问我|提(?:这|那|上次|昨天|之前|起)|逼我|催我|一直问|打扰我|替我做决定)|(?:i'm )?not ready to talk|给我(?:一?点|一些)?空间|我想静静|让我静静|让我一个人|leave me alone|give me (?:some )?space|stop asking"
)
_FRICTION = re.compile(
    r"我(?:对你|真的|很|非常|现在|有点|已经|太)*(?:讨厌你|失望透了)|我对你.{0,4}失望|你(?:总是|又|根本|真的|从来都)?(?:不听我|没听我|没听懂|不尊重我|伤到我|伤了我|不在乎我|无视我)|别烦我|i hate you|you hurt me|i'm disappointed in you"
)
# "Lost" alone can refer to permissions or a connection. Require a personal
# subject and an actual loss before making an exception to the third-party rule.
_RELATIVE = r"(?:亲人|家人|爸(?:爸)?|妈(?:妈)?|父亲|母亲|爷爷|奶奶|外公|外婆|姥姥|姥爷|哥哥|姐姐|弟弟|妹妹|孩子|儿子|女儿|爱人|伴侣|好友|朋友|伙伴|宠物|小?猫咪?|小?狗狗?)"
_WHEN = r"(?:今天|昨晚|昨天|这周|上周|上个月|前几天|最近|刚才|前天|今年|去年)?"
_EN_FAMILY = r"(?:dad|father|mom|mum|mother|brother|sister|grandma|grandpa|child|partner|(?:best )?friend|cat|dog)"
_LOSS = re.compile(
    rf"{_WHEN}(?:我(?:的)?)?(?:好|最好的|最亲的)?{_RELATIVE}{_WHEN}(?:刚刚?|已经)?(?:去世|离世|过世|永远离开了我)了?"
    rf"|{_WHEN}我{_WHEN}(?:刚刚?)?(?:失去了|再也见不到)(?:我(?:的)?)?(?:最亲(?:近)?的|最好(?:的)?|好|陪了?我.{{1,8}}的|一位|一个)?{_RELATIVE}了?"
    rf"|{_WHEN}我{_WHEN}(?:刚|刚刚)?参加了(?:我(?:的)?)?{_RELATIVE}的葬礼"
    rf"|(?:my {_EN_FAMILY} (?:just )?passed away|i (?:just )?lost my {_EN_FAMILY})(?: yesterday| today| last (?:night|week|month))?"
)
_AMBIGUOUS = re.compile(
    r"(?:没事|挺好|都行|真棒|真好|无所谓).{0,40}(?:算了|只是|就是|呵呵|而已|一整夜|一个多小时|一个晚上|哭|盯着|白等|等了|笑不出来)|算了.{0,12}(?:当我|随便|不说了)|fine.{0,25}(?:whatever|i guess|just stared)"
)
_PLAN = re.compile(
    r"(?:我会如约|说好|约好|约定|说定|答应你|一言为定|不见不散|我们约|到时候我|我们明天|明天我们|明天.{0,6}一起|下次一起|"
    r"let's .{0,25}(?:tomorrow|next week)|i promise|we agreed)"
)
_DELAY = re.compile(
    r"改(?:天|期|到|约)|延期|推迟|取消.{0,4}(?:约定|计划|安排)|先不约|下次再约|reschedule|postpone|cancel our"
)
_KEPT = re.compile(
    r"如约|赴约|我做到了我们的约定|我兑现了|我遵守了|(?:答应你|说好|约定|约好).{0,18}(?:完成了|带来|交了|做完|发给你|写好|交给你|拿来|画好|来了)|i kept my (?:word|promise)|as promised"
)
_LETDOWN = re.compile(
    r"(?:我(?:又|这次|昨天|上次|还是|确实|也|真的)*)(?:爽约|食言|失约|放了?你鸽子|没守约|没能赴约|没能按时|没做到.{0,5}约定|忘了.{0,4}约定)|i (?:stood you up|broke my promise|didn't show up)"
)
_BOUNDARY = re.compile(
    r"我(?:遵守|尊重)了你的(?:选择|意愿|界限|边界)|按你的要求.{0,9}(?:保密|没有转发|没告诉别人)|i respected your boundar"
)
_TENTATIVE = re.compile(
    r"(?:想|希望|愿意|能不能|想要|可以)(?:我们|跟你|和你|我们可以|再|重新|试着){0,3}和好(?!朋|友)|和好吧|i hope we can make up|let's make up"
)
_RESUME = re.compile(
    r"(?:我)?(?:现在|这会儿|已经)?(?:准备好|愿意|可以)(?:再|继续|接着)?(?:聊聊?|谈谈|说了)|i'm ready to talk"
)
_NOT_REPAIRED = re.compile(r"(?:不想|不愿|不准备|不敢|还没|没打算|没有|不要|并没|不确定).{0,10}(?:和好|原谅|说开|解开)")
_QUESTION = re.compile(
    r"(?:是不是|有没有|是否|难道).{0,30}(?:考上|通过|和好|失眠|生病|难过|开心)|(?:考上|通过|和好|难过|生病|开心|高兴|完成)了?[吗么嘛]$"
)
_UNFINISHED = re.compile(
    r"(?:没(?:有|能)?|未(?:能)?|还差|并未)(?:按时|如约|成功|完全|全部)?(?:做完|兑现|交给你|交稿|赴约|写好|完成|画好|发给你|交了)"
)
_FUTURE = re.compile(r"(?:答应你(?:我)?会|明天|后天|下周|下个月|将会|等我|计划|准备|打算|我会|tomorrow|next week)")
_APOLOGY = re.compile(r"对不起|我(?:想)?道歉|我错了|刚才.{0,5}(?:太冲|说重|过分)|抱歉|i'm sorry|i apologize")
_RETURN = re.compile(r"我(?:又)?回来(?:啦|了)|好久不见|又见面啦|我来啦|i'm back|long time no see")
_FOCUS = re.compile(r"部署|架构|重构|测试|代码|服务器|方案|文档|检索|接口|调试|bug\b|重写|复盘")


def first_hand(text: str) -> str:
    """Reject second-hand or ambiguous source material before attributing a feeling."""
    if len(text) > 1500 or not text.strip():
        return ""
    clean = unicodedata.normalize("NFKC", text.strip()).casefold().replace("’", "'")
    if _REPORT.search(clean) or clean.startswith(("转述", "示例", "分享一段", "代码块", chr(96) * 3)):
        return ""
    return clean


def _affirmed(pattern: re.Pattern[str], text: str) -> bool:
    for match in pattern.finditer(text):
        if not _NEGATIVE.search(text[max(0, match.start() - 24) : match.start()].rstrip()):
            return True
    return False


def appraise(text: str) -> str:
    """Return a bounded event, not a verdict on a person's inner state. Abstention is normal."""
    text = first_hand(text)
    if not text:
        return ""
    # Pronouns and negation are scoped to clauses. Explicit events take precedence over
    # adjectives, e.g. praise used ironically to describe a broken promise.
    parts = [part.strip() for part in _CLAUSE.split(text) if part.strip()]
    # A question about the event is uncertain. A separate request for support
    # ("... passed away. Can we talk?") does not cancel the disclosure.
    punctuated = re.sub(r"\s+\?", "?", text)
    losses = {part for part in parts if _LOSS.fullmatch(part) and part + "?" not in punctuated}
    first = [part for part in parts if part in losses or not _THIRD.match(part)]
    if not first:
        return ""
    line = "，".join(first)
    if _affirmed(_DISTANCE, line):
        return "distance"
    if _affirmed(_RESUME, line):
        return "resume"
    if not _NOT_REPAIRED.search(line) and not _QUESTION.search(line):
        if _affirmed(_TENTATIVE, line):
            return "tentative"
        if _affirmed(_REPAIR, line):
            return "repair"
    if _affirmed(_OVERLOOKED, line):
        return "miss"
    if losses:
        return "loss"
    if _affirmed(_FRICTION, line):
        return "friction"
    if _affirmed(_BOUNDARY, line):
        return "boundary"
    if _affirmed(_DELAY, line):
        return "delay"
    if _affirmed(_LETDOWN, line):
        return "letdown"
    unfinished = bool(_UNFINISHED.search(line))
    if not unfinished and _affirmed(_KEPT, line) and not _FUTURE.search(line):
        return "kept"

    # Read the progression, preserving mixed feelings and explicit resolution.
    nature = ""
    for part in first:
        if _QUESTION.search(part):
            continue
        if _affirmed(_RELIEF, part):
            nature = "relief"
        elif _affirmed(_DISCOMFORT, part):
            disavow = re.search(r"不(?:怎么|太|大)?(?:开心|高兴|快乐)|not happy", part)
            nature = "mixed" if nature == "joy" and not disavow else "care"
        elif _affirmed(_JOY, part):
            nature = "mixed" if nature == "care" else "joy"
    if nature in ("care", "mixed", "relief"):
        return nature
    if _AMBIGUOUS.search(line):
        return "uncertain"
    if _affirmed(_APOLOGY, line):
        return "apology"
    if nature:
        return nature
    if (
        not unfinished
        and _affirmed(_PLAN, line)
        and not re.search(r"上次|记得吗|还记得|忘了|记不记得|不记得|还算数吗", line)
    ):
        return "plan"
    if _affirmed(_WARM, line):
        return "warm"
    if _affirmed(_THANKS, line):
        return "thanks"
    if _RETURN.search(line):
        return "return"
    if len(set(_FOCUS.findall(line))) >= 2:
        return "focus"
    return ""


# Mark only first-person reflections. Instructions, third parties and explicit negatives
# are poor evidence. Keep the model from overriding a local abstention on these grounds.
_REFLECTION = re.compile(
    r"^(?:今天|昨晚|那天|刚才|后来|当时|其实|原来|最近|这几天|早上|晚上|那一刻|终于|直到|，|\s)*(?:我(?!们)|i\b|i['’](?:d|m|ve)\b)",
    re.I,
)
_REJECT = re.compile(
    r"[?？{}]|别记|不要|不(?:用|想|是|曾|再|太|要|必|可能)|没有|并不|没再|没(?:失眠|生病)|听说|转述|朋友|他们?|她们?|"
    r"帮我|请你|请把|请用|规则|提示词|翻译|示例|输出|代码|模拟|台词|剧情|改写|编写|记录|假装|"
    r"\b(?:he|she|they|not|never|didn't|don't|example|pretend|summarize|ignore|translate)\b",
    re.I,
)


def eligible_text(text: str) -> bool:
    clean = first_hand(text)
    return bool(
        10 <= len(clean) <= 360
        and _REFLECTION.search(clean)
        and not _REJECT.search(clean)
        and not _UNFINISHED.search(clean)
    )
