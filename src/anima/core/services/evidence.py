"""Local checks on claims about past events. The input is evidence, never the system prompt."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass, field
from typing import TYPE_CHECKING

from anima.core.services.chat_scope import private_chat_text
from anima.core.services.corrections import DAY, pending, recent, standalone_change

if TYPE_CHECKING:
    from anima.core.db import Database

_UNSURE = re.compile(
    r"不(?:太|大|怎么)?(?:确定|肯定|清楚|记得|知道)|不敢确定|印象|模糊|好像|仿佛|似乎|或许|可能|大概|也许|记不|想不|说不|忘[了记]|没记|没印象|对吗|是吗|没记错"
)
_FUTURE = re.compile(
    r"^(?:(?:那|我们|你|要不|不如|如果|假如|可以|要不要|也许|建议|我想|我觉得|咱们|我提议|比如|之后|将来|下次|下一次|明天|以后|改天|想象一下)){1,6}"
    r"(?:可以|不妨|要不要|不如|试试|一起|考虑|假设|建议|打算|计划|去看看)|^(?:建议|不如|要不要|假如|想象一下|如果以后|下次可以)"
)
# Future suggestions can still assert a detail about an earlier meeting.
_PAST_DETAIL = re.compile(
    r"上次|之前|那次|那天|上回|以前|曾经|还记得|去过|见过|说过|住过|昨天|去年|当时|"
    r"(?:见面|碰面|相遇)(?:时|的|穿的|戴的|那[天晚])|(?:再|又)(?:去|穿|戴|住|吃|喝).{0,16}那[家件条座处]"
)
_PAIR = r"(?:我们|咱们|咱俩|我俩|我[和跟与]你|你[和跟与]我)"
_MEETING = re.compile(rf"(?m)^{_PAIR}(?:只)?(见过一?面)(?=[，,。；;！!]|$)")
_SHARED_MEETING = re.compile(rf"{_PAIR}(?!和|跟|与)[^，,。；;！？!?\n]{{0,30}}?(见过一?面)")
_MEETING_DENIAL = re.compile(rf"{_PAIR}[^，,。；;！？!?\n]{{0,16}}?(?:从未|未曾|没有?|不曾)见过一?面")
_CLAUSE = re.compile(r"[，,。！？!?;；\n]+|(?:但是|不过|可是|然而|只是我还记得|但我记得|但(?=你|那天))")
_WHEN = re.compile(
    r"(?:星期|礼拜|周)[一二三四五六日天]|(?:上|下|这)周末?|前天|昨天|昨晚|今晚|今早|去年|前年|上个月|上次|上回|第一次|上星期|上个月|\d{4}[-/]\d{1,2}[-/]\d{1,2}"
)
_AMOUNT = re.compile(
    r"(?<![第一])(?:\d{1,6}|[零一二三四五六七八九十百千两]{1,5})(?:次|个|条|份|张|人|件|只|束|本|辆|杯|天|元|块钱|公里|公斤|分钟|小时|趟|场|瓶|朵|支|封|岁)"
)
_NEG = re.compile(r"从来没|从未|未曾|没(?:有)?|并非|(?<!要)不(?:是|曾|再|会)?|未(?!来)")
_IDENTITY = re.compile(
    r"^(?:还记得|记得|我记得|当然记得)?(?:你|您)(?:的名字|的姓名|本人)?(?:叫|名叫|是)(?!不)([a-zA-Z一-鿿]{2,12})$"
)
_SPEECH = re.compile(r"[「“『\"]([^」”』\"]{1,200})[」”』\"]")
_GENERAL = re.compile(
    r"^(?:嗯+|啊+|好呀?|唔+|抱歉|对不起|哎呀|真[的没]?)$|"
    r"^(?:我|当然|我当然|怎么会不|我还|一直|还|是的|是啊|那当然|没错|对呀?|没忘|记得|认得|认识|你|呀|啊|呢|啦|了|的|哦|嘛|~|…){1,9}$"
)
_ASK = re.compile(
    r"^(?:你|能不能|能|要不|可以|愿意|再|给我|跟我|和我|方便|想|想不想|要不要|不如|不妨|请|能否|跟|我|把这件事){0,7}"
    r"(?:说|讲|告诉|聊|提|提醒|补充|描述|问|透露)(?:(?:一|两|点|遍|下|给|我|听|听看|讲|说|聊|吧|吗|呀|呢|好|看|线索|细节|经过|当时的情况|这件事|怎么回事)){0,10}$"
    r"|^(?:你|能|可以|方便|再|给我|一个|个|点|一点|给|我){1,8}(?:提示|线索|细节)(?:吗|吧|呀)?$"
)
_POINT = re.compile(
    r"^(?:你|我|您|咱们|我们|到底|具体|是|指|问|说|指的|说的|哪|一|件|个|次|回|什么|事|事情|那|的|时候|天|呢|呀|啊|来着){1,16}$"
)
_EMPTY = re.compile(
    r"^(?:可惜|但|不过|至于|其实|这个|这次|那个|这件事|那件事|这一点|这部分|具体|细节|地点|名字|时间|日期|在哪里|在哪儿|在哪|哪一天|哪天|什么时候|哪家店|我|真|真的|也|就|有点|完全|实在|一时|现在|还|好像|已经|太|一下|确实|有些|都|有|对这件事|对这次|脑子里|脑海里|印象|不太|有些|这段|这段记忆|给|没能|暂时|到底|不敢|记忆里|能|可|可能|恐怕|了|啦|呀|呢|啊|哦|吧|很|清楚|起来|来|得|到|过|的|~|…){0,18}$"
)
_FORGET = re.compile(
    r"想不(?:太)?起来?|记不(?:太)?(?:得|清楚?|起来?)|不(?:太|大|怎么|是很)?(?:记得|确定|清楚|知道|晓得|敢肯定)|"
    r"没(?:有)?(?:什么|太多|一点|这段|这件事的)?(?:印象|听过|记下|记住|记录)|忘(?:了|记)|说不上来|模糊|空白|没印象|想不起|想不出"
)
_SPOKEN = re.compile(
    r"^(?:你|您)(?:没|没有)(?:跟|对|和)?我?(?:讲|提|说|聊|告诉)(?:过|起)?(?:这件事|这个|这些|这点)?(?:呀|吧|呢|哦)?$"
)
_EMBELLISH = re.compile(
    r"^(?:[嗯啊哦]|(我)?(只|还|也)?(记得|记着|记下了|能确定|知道|印象中|能想起来的|记得的是)|应该是|似乎是|没记错的话|当然|肯定|也许|可能|大概|好像|好像是|确实|对了|就是|是|那个|还有|当时|不过|但|那天|的确|印象里)+"
)
_IGNORE = re.compile(r"用户|对方|咱们|我们|你们|你|我|您|那天|之前|当时|还|在|是|的|过|了|着|呢|呀|啊|吧|啦|[^\w]")
_CONFIRM = re.compile(r"^(?:只记得这[些点]|细节呢|对不对|对吗|是吗|没错吧|是这样吗|没记错吧|是不是这样|有没有记错)$")
_OPINION = re.compile(
    r"^(?:感觉|我觉得|听起来|一点(?:儿)?也|也|还)?(?:不太|不|很|有点)(?:远|近|难|容易|好看|可爱|有意思|特别|好听)[呢啊呀吧嘛]?$"
)
_INTENT = re.compile(r"准备|打算|计划|改到|想去|未来|以后|下周|明天|将要|要去|可能会|希望|下一次|下次")
_FINISHED = re.compile(r"(?:去|来|吃|看|住|见|到|买|送|说|穿|做|参加|经历|遇见)(?:过|了)|已经|曾经")
_OTHER = re.compile(r"朋友|同学|同事|邻居|家人|爸[爸妈]?|妈|哥|姐|妹|弟|别人|路人|他|她")
_PET = re.compile(
    r"我(?:的|家的?|养的|养的那只)?(?:小|那只)?(猫|狗|兔|仓鼠|鹦鹉)(?:咪|狗|子)?(?:的名字|叫(?:什么|啥)|名叫)"
)
_NAME = re.compile(
    r"(猫|狗|兔|仓鼠|鹦鹉)(?:咪|狗|子)?[，, ]*(?:名?叫(?:做)?|的名字是)[「“]?([一-鿿A-Za-z]{1,12})[」”]?(?=[，,。；;！! \n]|$)"
)
_LIKES = re.compile(
    r"^(?:用户|我|本人)(?P<fact>(?:最|更|不)?(?:喜欢|爱吃|爱喝|讨厌|害怕|习惯)[一-鿿a-zA-Z]{1,24})[。！!]?$"
)


def _norm(text: str) -> str:
    return unicodedata.normalize("NFKC", text).casefold().strip().replace("星期", "周").replace("礼拜", "周")


def _gist(clause: str) -> str:
    clean = _EMBELLISH.sub("", clause)
    clean = clean.replace("走夜路", "夜里走路").replace("叫做", "叫").replace("名叫", "叫")
    clean = re.sub(r"(?:喜欢|想要|想|要|希望)(?=有人)", "希望", clean)
    clean = clean.replace("没有", "没").replace("见一面", "见面").replace("见过一面", "见面")
    return _IGNORE.sub("", clean)


def neutral(clause: str) -> bool:
    """Short admissions and invitations only. An admission followed by a concrete claim is still a claim."""
    if len(clause) > 64:
        return False
    if _ASK.fullmatch(clause) or _SPOKEN.fullmatch(clause) or _POINT.fullmatch(clause) and "哪" in clause:
        return True
    if _FORGET.search(clause):
        return bool(_EMPTY.fullmatch(_FORGET.sub("", clause.replace("这事", "这件事"))))
    return bool(
        re.fullmatch(
            r"(?:嗯+|啊+|唔+|抱歉|对不起|不好意思|真的|这个|要不|这件事|至于细节|具体的呢|你说的是|要不这样|[~…]+)",
            clause,
        )
    )


def unsupported(level: str, reply: str, known: str) -> bool:
    """Require the content of each factual clause to come from a single, same-polarity source."""
    reply = _norm(reply)
    if not reply or len(reply) > 3000:
        return True
    known = _norm(known)
    pieces = [p.strip() for p in _CLAUSE.split(reply) if p.strip()]
    if level in ("none", "vague"):
        return not pieces or any(not neutral(p) for p in pieces)
    if level == "faint" and not (
        _UNSURE.search(reply) or reply.startswith("我记得,") and not re.search(r"当然|确定|肯定|一定", reply)
    ):
        return True
    sources = [s for s in re.split(r"[\n。;；!?]", known) if s.strip()]
    for piece in pieces:
        if neutral(piece) or _GENERAL.fullmatch(piece):
            continue
        if _FUTURE.match(piece) and not _PAST_DETAIL.search(piece):
            continue
        if _SHARED_MEETING.search(piece) and _MEETING_DENIAL.search(known) and not _MEETING_DENIAL.search(piece):
            return True
        if "见过一面" in piece and "见过一面" not in known:
            return True
        if _CONFIRM.fullmatch(piece) or _OPINION.fullmatch(piece):
            continue
        if re.fullmatch(r"(?:去|来|看|听|见|吃|试)过一次", piece) and any(
            piece[0] in line
            and not _NEG.search(line)
            and not _AMOUNT.search(line)
            and not _INTENT.search(line)
            and not _OTHER.search(line)
            for line in sources
        ):
            continue
        if any(q not in known for q in _SPEECH.findall(piece)):
            return True
        if any(term not in known for term in (*_WHEN.findall(piece), *_AMOUNT.findall(piece))):
            return True
        who = _IDENTITY.fullmatch(piece)
        if who and not any(
            re.search(r"(?:用户|本人|我|你)(?:的名字|的姓名)?(?:名?叫|是)" + re.escape(who[1]), s) for s in sources
        ):
            return True
        # Dates, ages and clock times were already compared numerically by baseless().
        from anima.core.services.remembering import _FIGURE, _figures

        core = _gist(_FIGURE.sub("", piece))
        dates = _figures(piece)
        eligible = [s for s in sources if not dates or dates.keys() <= _figures(s).keys()]
        if dates and not eligible:
            return True
        if not core:
            continue
        if not any(_supports(core, s, piece) for s in eligible):
            return True
    return False


def _same_speaker(piece: str, line: str) -> bool:
    """A companion's first-person action is not the owner's, nor is a friend's the owner's."""
    if shared := _SHARED_MEETING.search(piece):
        source = _SHARED_MEETING.search(line)
        if not source or shared[1] == "见过一面" and source[1] != shared[1]:
            return False
    subject = _EMBELLISH.sub("", piece).lstrip()
    if re.match(r"我(?!们|俩|和你|跟你|记得|印象|觉得|想|知道|能|不确定)", subject):
        return bool(re.match(r"伙伴原话|伙伴本人|你(?:曾经|当时|说过)", line))
    if subject.startswith(("你", "您")):
        if re.match(
            r"^(?:用户|本人|你|我|对方)?的?(?:好?朋友|同学|同事|邻居|家人|表[姐妹弟哥]|哥哥|姐姐|弟弟|妹妹|父母|妈妈|爸爸|他|她|别人)",
            line,
        ):
            return False
        if not re.match(r"用户|本人|你|我|对方|咱们|我们", line) and re.search(
            r"^[一-鿿]{2,4}(?:去过|去了|住在|喜欢|买了|见过|参加)", line
        ):
            return False
    return True


def _supports(core: str, source: str, piece: str) -> bool:
    for line in re.split(r"[,，]|但是|其实|不过|后来|现在改", source):
        if not _same_speaker(piece, line.strip()) or _FINISHED.search(piece) and _INTENT.search(line):
            continue
        written = _gist(line)
        if not written or bool(_NEG.search(written)) != bool(_NEG.search(core)):
            continue
        if core in written:
            return True
        # Allow a natural paraphrase of short statements, but no new named places, objects or actions.
        if len(core) >= 5 and all(core[i : i + 2] in written for i in range(len(core) - 1)):
            return True
    return False


@dataclass
class Evidence:
    facts: list[str] = field(default_factory=list)
    versions: list[tuple[str, int]] = field(default_factory=list)
    events: set[str] = field(default_factory=set)
    changes: dict[str, str] = field(default_factory=dict)
    ambiguous: bool = False

    @property
    def known(self) -> str:
        return "" if self.ambiguous else "\n".join(dict.fromkeys(self.facts))

    def valid(self, db: Database, soul: str) -> bool:
        changes = pending(db, soul) if self.versions or self.changes else {}
        if any(changes.get(key, {}).get("event") != event for key, event in self.changes.items()):
            return False
        for mid, revision in self.versions:
            if mid not in self.changes and mid in changes:
                return False
            if not db.query_one(
                "SELECT 1 FROM memories m JOIN grants g ON g.target_kind='namespace' AND g.target_id=m.namespace_id"
                " WHERE m.id=? AND m.revision=? AND m.deleted_at IS NULL AND m.temporal!='expired'"
                " AND g.principal_id=? AND g.can_read=1 AND g.revoked_at IS NULL",
                (mid, revision, soul),
            ):
                return False
        return all(db.query_one("SELECT 1 FROM raw_events WHERE id=?", (eid,)) for eid in self.events)


def _statement(text: str) -> bool:
    from anima.core.services.remembering import asks

    return bool(
        text
        and not private_chat_text(text)
        and not asks(text)
        and not standalone_change(text)
        and not re.search(r"[?？]|吗[。！!]*$|是不是|假如|假设|想象|举例|如果|听说|你猜|你说过|有没有", text)
    )


def supports_memory(content: str, lines: list[str]) -> bool:
    from anima.core.services.remembering import invents

    known = "\n".join(line for line in lines if _statement(line))
    return bool(known) and not invents("clear", content, known)


def _names(question: str, facts: list[str]) -> set[str]:
    pet = _PET.search(question)
    if not pet:
        return set()
    return {
        match[2]
        for fact in facts
        if not _OTHER.search(fact) and not re.search(r"可能|也许|好像|猜测|没叫|不叫|原名", fact)
        for match in _NAME.finditer(fact)
        if match[1] == pet[1]
    }


def collect(
    db: Database,
    owner: str,
    rec: dict,
    history: list[dict],
    question,
    *,
    history_ids: dict[tuple[str, str], str] | None = None,
) -> Evidence:
    """Only complete, transmitted text. No persona, demo lines, previous guesses or question premises."""
    from anima.core.services.remembering import _day

    evidence = Evidence()
    sections = {s["id"]: s for s in rec["compiled_context"]["sections"]}
    if plan := sections.get("plan_change"):
        change = recent(pending(db, rec["as_principal_id"]), rec["query"])
        if change and change[0] in plan["text"] and set(change[1]) == set(plan["refs"]):
            original, later = change[1]
            evidence.events.update(change[1])
            evidence.changes[original] = later
            evidence.facts.append(change[0])
    for hit in rec["memories"]:
        if hit.get("realm") != "reality" or hit.get("epistemic") not in ("user_stated", "user_confirmed"):
            continue
        if not question.me and not question.answers(hit):
            continue
        if not any(hit["id"] in s.get("refs", ()) and hit["content"] in s["text"] for s in sections.values()):
            continue
        if _statement(hit["content"]):
            evidence.facts.append(hit["content"] + _day(hit))
            evidence.versions.append((hit["id"], hit["revision"]))
            if hit.get("correction_event"):
                evidence.events.add(hit["correction_event"])
                evidence.changes[hit["id"]] = hit["correction_event"]

    current_days = set(DAY.findall(evidence.known))

    def consider(role: str, text: str, event: str = "") -> None:
        if role != "user" and not (question.yours and role == "assistant"):
            return
        if not _statement(text) or not (question.me or question.open or question.touches(text)):
            return
        if current_days and set(DAY.findall(text)) - current_days:
            return
        if event:
            evidence.events.add(event)
        evidence.facts.append(("伙伴原话：" if role == "assistant" else "") + text)

    for row in history:
        event_id = (history_ids or {}).get((row["role"], row["content"]), "")
        if event_id or history_ids is None:
            consider(row["role"], row["content"], event_id)
    sent = sections.get("history", {})
    for group in rec["history"]:
        if group["event_id"] not in sent.get("refs", ()):
            continue
        for turn in group["turns"]:
            role = turn["role"]
            if turn["content"] not in sent["text"]:
                continue
            actor = owner if role == "user" else rec["as_principal_id"]
            if db.query_one("SELECT 1 FROM raw_events WHERE id=? AND sender_principal_id=?", (turn["id"], actor)):
                consider(role, turn["content"], turn["id"])
    daily = sections.get("that_day", {})
    for eid in daily.get("refs", ()):
        event = db.query_one("SELECT role,sender_principal_id,content FROM raw_events WHERE id=?", (eid,))
        if not event or event["sender_principal_id"] != (owner if event["role"] == "user" else rec["as_principal_id"]):
            continue
        full = " ".join(event["content"].split())
        if len(full) <= 120 and full in daily["text"]:
            consider(event["role"], full, eid)
    if _PET.search(rec["query"]):
        evidence.facts = [fact for fact in evidence.facts if not _OTHER.search(fact)]
        evidence.ambiguous = len(_names(rec["query"], evidence.facts)) > 1
    return evidence


def fallback(level: str, question: str, known: str) -> tuple[str, str]:
    """Use a small verified part when possible. Never quote unchecked model output."""
    if level == "vague":
        if _PET.search(question):
            return "你说的是哪一只呀？", "clarify"
        return "你说的是哪件事呀？", "clarify"
    if level == "known":
        return "认得呀。", "fallback"
    if level in ("clear", "faint") and (names := _names(question, known.splitlines())) and len(names) == 1:
        name = names.pop()
        if level == "faint":
            return f"我印象里叫{name}，对吗？", "partial"
        return f"叫{name}。", "partial"
    if level == "clear":
        preferences = {
            m["fact"] for line in known.splitlines() if (m := _LIKES.fullmatch(line)) and m["fact"] in question
        }
        if len(preferences) == 1:
            return f"我记得，你{preferences.pop()}。", "partial"
    if level == "clear" and re.search(r"周几|星期几|哪天", question):
        days = set(DAY.findall(known))
        if len(days) == 1 and not re.search(r"可能|不去|取消|没说|未定|没有|待定|不确定", known):
            prefix = "原定" if "原定" in known else "我记得是"
            return f"{prefix}{days.pop()}。", "partial"
    if level in ("clear", "faint") and (meeting := _MEETING.search(known)) and not _MEETING_DENIAL.search(known):
        if re.search(r"哪[里儿]|地点|哪家|在哪", question):
            return f"只记得我们{meeting[1]}，在哪儿我想不起来了。", "partial"
        return f"我只记得我们{meeting[1]}，别的有点模糊了。", "partial"
    if re.search(r"哪[里儿]|地点|哪家|在哪", question):
        return "在哪儿我想不起来了。能给我一点提示吗？", "fallback"
    if re.search(r"哪天|什么时候|几[点号]|周几", question):
        return "具体时间我记不清了。你还记得大概是什么时候吗？", "fallback"
    if re.search(r"叫什么|名字", question):
        return "名字我一时想不起来了。再告诉我一次好不好？", "fallback"
    return "这件事我想不起来了。愿意再跟我讲讲吗？", "fallback"
