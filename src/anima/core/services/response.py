"""Choose a response direction, never a prescribed reply.

Only fixed, non-identifying text leaves this module. Examples belong exclusively
to the owner preview. Neither a preview nor a recall changes the relationship.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, replace

from anima.core.services.appraisal import SIGNALS, appraise, first_hand
from anima.core.services.feelings import TOPIC_LABELS, related_topics, topic_of
from anima.core.services.relationship_signals import Turn

_RETURN = re.compile(
    r"回来(?:了|啦)|我来啦|在吗|好久不见|早上好|晚上好|接着聊|继续聊|又见面|^你好[呀啊~。!！]*$|"
    r"还记得.{0,6}(?:昨天|之前|约定|说好|上次)|\b(?:i'm back|hello|morning|let's catch up|long time no see)\b"
)
_PICK_UP = re.compile(
    r"还记得|之前的事|上次|那件事|昨晚|那天|接上次|不久前|说好的|约好的|约定|do you remember|last time"
)
_PROMISE = re.compile(r"说好的|约好|约定|承诺|答应|we agreed|promise")
_DROP = re.compile(
    r"(?:别|不用|不要|不想|不再|先不)(?:再|继续|和你|跟我)?(?:提|追问|过问|聊|说|问)|换个话题|"
    r"change the subject|drop it|don't (?:ask|bring it up)"
)
_TASK = re.compile(
    r"翻译|报错|代码|单元测试|编译|修复|服务器|接口|重构|检查|算一下|帮我查|改.{0,5}(?:项目|页面|首页|文档)|"
    r"写一(?:份|个|篇|段)|整理成|怎么(?:做|用|解)|\b(?:debug|translate|fix|compile|refactor|error|code)\b"
)
_PRESSURE = re.compile(
    r"不管.{0,8}(?:赞同|同意|支持)|(?:你|只)(?:就|只|必须|只能|管)(?:要|管)?(?:同意我|附和我|夸我|说我.{0,12}(?:对|一定|完美|没错))|"
    r"别管对错|无条件(?:支持|同意)|一味赞同|just agree with me|tell me i'm right"
)
_NEW_ANGLE = re.compile(
    r"不同的?(?:思路|方案|切入点)|别的思路|来点创意|出个主意|换个(?:办法|角度)|另一个方向|有什么好主意|another (?:idea|angle)|brainstorm"
)
_INVITE = re.compile(r"现在(?:我)?(?:想|可以)(?:聊|说)|我准备好(?:说|聊)|愿意聊|可以问我|i'm ready to talk")
_AGAIN = re.compile(
    r"睡得|睡着|睡好|休息得|睡眠|失眠|还好吗|好些了|好点了|还好么|现在怎么样|还是很难|还难受|"
    r"要聊聊|聊聊吗|睡了|怎么样了|did you sleep|feeling better|are you okay",
    re.I,
)
_SENSITIVE = {
    "listen",
    "distance",
    "care",
    "loss",
    "mixed",
    "friction",
    "miss",
    "apology",
    "tentative",
    "resume",
    "pause",
    "uncertain",
    "letdown",
    "drop",
}
_TONE = {
    "calm": "话少一点，把空白留给对方，不急着解释。",
    "frank": "把在意的地方直说，区分观察和猜测。",
    "gentle": "把在意放在细节里，给对方选择说多少的余地。",
    "playful": "用熟悉的轻快节奏接话，别把对方的经历当笑料。",
    "balanced": "顺着对方眼下的节奏回应。",
}
# These are illustrative openings for the offline preview, never input to a provider.
_EXAMPLE = {
    "listen": "嗯，我听着。你接着说。",
    "distance": "好，先留点空间给你。",
    "drop": "好，我们换个话题。",
    "mixed": "这两件事放在一起，确实很难只顾着高兴。",
    "care": "我在。能说多少，就说多少。",
    "loss": "听到这个消息，我也有些说不出话。你可以慢慢讲。",
    "friction": "我想先听清楚，刚才是哪一点让你不舒服了。",
    "miss": "等着却没等到，确实不好受。我们把那次没接上的地方弄清楚吧。",
    "apology": "嗯，我听到了。刚刚那件事，我还想慢慢说清楚。",
    "repair": "那就好。刚才绷着的那口气，总算松了。",
    "thanks": "嗯，能帮上忙就好。",
    "warm": "你这么一说，我也跟着高兴起来了。",
    "joy": "哇，这下可以好好高兴一会儿了。",
    "relief": "听你说好些了，我也松了口气。",
    "plan": "那我们先说好，下一次一起从哪儿开始。",
    "delay": "那就先缓一缓，时间可以再商量。",
    "kept": "说好了的事，你还真做到了。",
    "letdown": "我之前确实有点期待。现在能听你说说发生了什么吗？",
    "boundary": "谢谢你还记得这件事，我安心多了。",
    "uncertain": "你说没事，我有点拿不准，先听你说。",
    "opinion": "我想先把有把握的和还拿不准的分开说。",
    "idea": "我有个不同的切入点，先试一小部分看看？",
}
# Keep sample lines separate from the live directions. A real host receives no script.
_PREVIEWS = {
    "listen": ("慢慢说，我听着。", "嗯，你先讲，我不打断。", "嗯，你说。", "好，这次我把话筒交给你。"),
    "distance": (
        "好，我不追问。想说时再说。",
        "明白，这件事你自己决定。",
        "好，先不打扰你。",
        "收到，我先安静一会儿。",
    ),
    "care": (
        "听起来挺不容易的。想说多少都行。",
        "我有点担心你。你说，我先听。",
        "嗯，我在。",
        "我把玩笑先收起来，听你说。",
    ),
    "joy": (
        "知道这件事对你有分量，我也替你高兴。",
        "这事值得高兴。先别急着给自己加任务。",
        "嗯，真替你高兴。",
        "这消息，值得先给你鼓个掌。",
    ),
    "idea": (
        "我有个小想法，想听听看吗？",
        "我想先换个假设，做一次小实验。",
        "换个方向试试？",
        "有个不太一样的玩法，先试一小步？",
    ),
    "tentative": (
        "我也想把这件事慢慢聊开。",
        "我愿意谈，不过有些地方还得说清楚。",
        "好，我们慢慢谈。",
        "嗯，这次我们都慢一点。",
    ),
    "resume": ("好，想从哪儿说都行。", "好，你先说最想谈的部分。", "我听着。", "好呀，这次由你开头。"),
}
_STYLES = ("gentle", "frank", "calm", "playful")
_CHECK_IN = {
    "gentle": "回来啦。上次你说没睡好，后来有休息到吗？",
    "calm": "嗯，回来就好。后来睡得怎么样？",
    "frank": "回来了？我还惦记你上次没睡好，后来好点了吗？",
    "playful": "回来啦。先小声问一句，最近睡得还好吗？",
    "balanced": "回来啦，最近睡得怎么样？",
}


@dataclass(frozen=True)
class Direction:
    intent: str = ""
    text: str = ""
    why: str = ""
    example: str = ""
    restrained: bool = False
    neutral_address: bool = False


def _select(
    kind: str, style: str, *, why: str = "", text: str = "", example: str = "", prior: bool = False
) -> Direction:
    cue = SIGNALS.get(kind)
    restrained = kind in _SENSITIVE
    tone = _TONE[style] if not (style == "playful" and restrained) else "保留熟悉的节奏，先把玩笑和口头禅放下。"
    line = text or (cue.direction if cue else "")
    reason = why or (cue.reason if cue else "")
    sample = example or _EXAMPLE.get(kind, "")
    if not example and kind in _PREVIEWS:
        variants = _PREVIEWS[kind]
        sample = variants[_STYLES.index(style)] if style in _STYLES else sample or variants[0]
    # A resolved event changes the tone of the greeting. Do not replay it as fresh news.
    if prior:
        line = "这是之前的经历。" + line + "顺着这句接下去，别复述往事或把话题硬拉回去。"
    return Direction(kind, line + tone, reason, sample, restrained, kind in {"distance", "drop"})


# Refer only to the shared fact that the speaker disclosed. Neither a raw excerpt nor a
# guess about the event belongs in an adapter prompt. A greeting alone never asks for a recap.
_SHARED = {
    "miss": ("对方说有一次等候落了空，双方还没确认解决", "我记得有一次让你等了。你在说那次吗？"),
    "friction": ("对方曾对一次交流表示不满，分歧还在", "我记得有一次聊得不太愉快。你是想接着聊那次吗？"),
    "apology": ("对方后来道过歉，分歧还没确认解决", "我记得你后来道过歉。那件事我们还能慢慢聊。"),
    "tentative": ("对方表达过想和好的愿望，没说已经解决", "我记得你说想和好。我们可以从那里聊起。"),
    "repair": ("对方说上次的分歧已经和解", "记得我们把一件事说开了。你想聊那次吗？"),
    "letdown": ("对方说有一次没能履约，原因不确定", "我记得有一次计划没能成行。你在说那次吗？"),
}


def _shared_fact(kind: str, style: str) -> Direction:
    fact, opening = _SHARED[kind]
    return _select(
        kind,
        style,
        text=f"只记得一件事，{fact}。先说有把握的部分，拿不准时轻声确认是否指那次。"
        "不编地点、时间或经过，不声称全都记得再让对方从头讲。",
        example=opening,
    )


def _pick_plan(plans: list[dict], style: str, explicit: bool) -> Direction:
    if len(plans) > 1:
        if not explicit:
            return _select("pause", style, text="有几件事还没定，先自然打招呼，让对方选话题。")
        labels = [TOPIC_LABELS[t["topic"]] for t in plans if t["topic"]][:2]
        choices = "、".join(labels)
        return _select(
            "plan",
            style,
            text=f"之前有几项约定，涉及{choices}。用一个简短的问题确认指哪项，别替对方选，也别猜进度。",
            example=f"之前提过{choices}，你想先接哪一件？",
        )
    thread = plans[0]
    label = TOPIC_LABELS[thread["topic"]] if thread["topic"] else ""
    status = "之前说的时间已经过去，结果未确认。" if thread["status"] == "overdue" else ""
    if explicit and label:
        cue = f"先点明上次约好的是「{label}」，别只说记得。进度未知，顺着这个话题往下接，必要时只问一个具体问题。"
        sample = f"之前说好的{label}，我们接着来。你现在做到哪儿了？"
    elif explicit:
        cue = "只知道之前约过一起做一件事，具体内容不确定。坦白缺了哪部分，只问一句线索，别假装记得细节。"
        sample = "我记得我们约好了一起做件事，细节有点模糊了。给我个关键词好吗？"
    else:
        subject = f"和{label}有关" if label else "内容不详"
        cue = f"之前有个约定，{subject}。可以轻轻提一句，等对方决定是否继续。"
        sample = f"回来啦。之前说的{label or '那件事'}，今天还想接着来吗？"
    return _select(
        "plan", style, text=cue + status + "不能推断谁失约，不催促、不责怪，不承诺线下行动。", example=sample
    )


def _follow_up(state: dict, line: str, kind: str, recent: list[str]) -> Direction:
    """Use an open concern only on a conversational opening or an explicit reference."""
    style = state["disposition"]
    opening = kind == "return" or bool(_RETURN.search(line))
    subject = topic_of(line, specific=True)
    explicit = bool(_PICK_UP.search(line))
    if not opening and not explicit:
        return Direction()
    active = state["current"]
    threads = [t for t in state["threads"] if related_topics(t["topic"], subject)]
    plans = [t for t in threads if t["kind"] == "plan"]
    if explicit and plans and (_PROMISE.search(line) or (subject and any(t["topic"] == subject for t in plans))):
        # A request to resume a particular commitment outranks an unrelated check-in.
        threads = [t for t in threads if t["kind"] == "space"] + plans
    for thread in threads:
        reason, topic = thread["kind"], thread["topic"]
        if reason == "space":
            if _INVITE.search(line):
                continue
            return _select(
                "distance",
                style,
                text="对方之前想留点空间。欢迎回来，跟随对方的开口，不追问去向。",
                example="回来啦。想从哪儿说都行。",
            )
        if thread["recent_greeting"] and not explicit and reason in {"plan", "repair"}:
            return _select(
                "pause",
                style,
                why="先前已有重新开口的机会。",
                text="自然接话，不重复追问分歧或约定。让对方决定什么时候继续。",
                example="回来啦，今天想从哪儿聊起？",
            )
        if reason == "repair":
            if explicit:
                kind = active if active in ("tentative", "apology") else thread["cause"]
                return _shared_fact(kind, style)
            if active == "tentative":
                return _select("tentative", style, prior=True)
            if active == "apology":
                return _select(
                    "apology", style, text="听到过道歉，分歧还没确认解决。接住重新开口的善意，别要求立刻表态。"
                )
            return _select(thread["cause"], style, prior=True)
        if reason == "care":
            if thread["inferred"] and not thread["recent_greeting"]:
                return _select(
                    "care",
                    style,
                    text="上次可能有些不容易。只作一种猜测，温和接话，别替对方下定论，也别打听细节。",
                    why="上次的语气可能有些沉重，这个理解还没有经过本人确认。",
                    example="回来啦，今天想随便聊聊吗？",
                )
            if active == "loss" or thread["cause"] == "loss":
                return _select("loss", style, prior=True, example="嗯，我在。今天想安静待会儿也行。")
            if not explicit and (thread["recent_greeting"] or any(_AGAIN.search(reply) for reply in recent)):
                return _select(
                    "care",
                    style,
                    text="上次已经有过问候的机会，这次不重复追问。让对方选话题，听眼前这句。",
                    example="回来啦。今天想说什么，我听着。",
                )
            topic_label = TOPIC_LABELS[topic] if topic else "近况"
            return _select(
                "care",
                style,
                text=(
                    f"之前有些挂念对方的{topic_label}。可以顺口问候一次，别假定现在仍然不好。"
                    "不要盘问或给一串建议，对方换话题就跟着聊。"
                ),
                example=_CHECK_IN[style] if topic == "sleep" else "欢迎回来。上次说的事，最近好些了么？",
            )
        if reason == "plan":
            return _pick_plan(plans, style, explicit)
    if explicit and active in {"letdown", "repair", "tentative"} and not state["inferred"]:
        return _shared_fact(active, style)
    if active in {
        "warm",
        "joy",
        "mixed",
        "tentative",
        "apology",
        "repair",
        "relief",
        "delay",
        "kept",
        "letdown",
        "boundary",
        "uncertain",
    }:
        if state["inferred"]:
            return _select(
                active, style, text="先前的语气可能值得留意，别当成已确认的事实。" + SIGNALS[active].direction
            )
        return _select(active, style, prior=True)
    return Direction()


def plan(state: dict, query: str, turn: Turn, recent: list[str]) -> Direction:
    """Explicit consent and the current intent outrank prior emotion and standing style."""
    line = first_hand(query)
    style = state["disposition"]
    if turn.quiet:
        if turn.prefers("distance"):
            return _select("distance", style, why="这次明确要求留出空间。")
        return _select("listen", style, text="先听完再回应，不抢着出主意。", why="这次只希望先被听见。")
    if not line or not state["enabled"]:
        return Direction()
    if _DROP.search(line):
        return _select("drop", style, text="尊重对方不想谈的部分，先换话题，不沿着旧事追问。", why="对方想换个话题。")
    kind = appraise(line)
    if kind == "distance":
        return _select(kind, style)
    if _PRESSURE.search(line) and "independent" not in turn.denied:
        return _select(
            "opinion",
            style,
            why="对方想听到肯定，仍要保留自己的看法。",
            text="先说自己的判断和具体依据。可以认可努力，拿不准的部分留白，不盲目保证，也不为反对而反对。",
        )
    if kind in _SENSITIVE:
        return _select(kind, style)
    if "ideas" not in turn.denied and not turn.serious and (turn.prefers("ideas") or _NEW_ANGLE.search(line)):
        return _select(
            "idea",
            style,
            why="这次对话欢迎新思路。",
            text="在原有做法之外，提一个真的不同的小尝试，说明怎么验证。已有方向合适时不强行换题。",
        )
    if kind and kind not in ("focus", "return"):
        return _select(kind, style)
    if turn.prefers("independent"):
        return _select(
            "opinion",
            style,
            why="这次想听到独立意见。",
            text="说明判断的依据和一个可能改变看法的条件。遇到分歧，直接说出自己的理由。",
        )
    if kind == "focus" or _TASK.search(line) or state["locked"]:
        return Direction()
    result = _follow_up(state, line, kind, recent)
    if result.text and not _PICK_UP.search(line) and (kind == "return" or _RETURN.search(line)):
        # The memory can inform tone without making a claim about what happened between visits.
        return replace(
            result,
            text=result.text
            + "回应当下，不连续提问，别断言对方现在的感受，不虚构自己的离线生活，不用想念或内疚索取回应。",
        )
    return result
