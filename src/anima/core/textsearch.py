"""Lexical matching that works for Chinese without a word segmenter.

Baseline only (to be measured by benchmarks/): FTS5 trigram for candidate
generation plus character-bigram overlap for ranking. Two-character Chinese
words cannot hit a trigram index, so short queries fall back to substring search.
"""

from __future__ import annotations

import re
from typing import NamedTuple

_CJK = r"㐀-䶿一-鿿豈-﫿"
_TOKEN = re.compile(rf"[{_CJK}]+|[A-Za-z0-9_]+")


# Narrow a whole question only. Quoted, vague or compound requests keep the
# regular search. A bare "我喜欢什么…" is not always about a named object.
_PERSONAL_QUESTION = re.compile(
    rf"(?:(?:你|您)?还?记得我的|(?:(?:你|您)?还?记得)?我(?:平时|最|更|比较)?(?:喜欢|偏爱|爱)"
    rf"(?P<verb>[喝吃穿戴用养买看听读])?(?P<kind>哪一?[种款类]|什么)(?:样的)?)"
    rf"(?P<subject>[{_CJK}]{{1,4}}?)(?:叫什么|是什么|在哪儿|在哪里)?(?:吗|呢|吧)?[?？!！。]*"
)


class PersonalSubject(NamedTuple):
    word: str
    pattern: re.Pattern[str]


def personal_subject(query: str) -> PersonalSubject | None:
    """A precise local lookup for explicit questions such as 还记得我的茶吗."""
    match = _PERSONAL_QUESTION.fullmatch(query.strip())
    if not match or (match["kind"] == "什么" and not match["verb"]):
        return None
    word = match["subject"]
    if word in ("我", "你", "他", "她", "它", "的", "事", "话", "人", "吗", "呢", "什么", "哪个", "那个"):
        return None
    if len(word) > 1:
        return PersonalSubject(word, re.compile(re.escape(word)))

    # Require a noun boundary on both sides. 茶轴 and 面包 are weak matches
    # for 茶 and 包. A verb from the question can qualify a compound like 喝乌龙茶.
    left = rf"^|[^{_CJK}]|[的我家养喝吃穿戴用买看听读带选]"
    if match["verb"]:
        left += rf"|{match['verb']}[{_CJK}]{{1,3}}"
    right = rf"$|[^{_CJK}]|[叫是在有放住爱要只偏很最常会都得用选]|喜欢|一直"
    return PersonalSubject(word, re.compile(rf"(?:{left}){word}(?={right})"))


def terms(text: str) -> list[str]:
    return [t.lower() for t in _TOKEN.findall(text or "")]


def bigrams(text: str) -> set[str]:
    grams: set[str] = set()
    for term in terms(text):
        if re.match(rf"[{_CJK}]", term):
            if len(term) == 1:
                grams.add(term)
            grams.update(term[i : i + 2] for i in range(len(term) - 1))
        else:
            grams.add(term)
    return grams


def trigram_match_expr(text: str) -> str | None:
    """Use whole Latin terms and overlapping CJK trigrams for FTS5's built-in ranking."""
    grams: list[str] = []
    for term in terms(text):
        if len(term) >= 3:
            if term.isascii():
                grams.append(term[:128])
            else:
                grams.extend(term[i : i + 3] for i in range(min(64, len(term) - 2)))
    if not grams:
        return None
    unique = list(dict.fromkeys(grams))[:64]
    return " OR ".join('"' + g.replace('"', '""') + '"' for g in unique)


def short_matches(query: str, candidates: dict, *, max_terms: int) -> list[tuple[str, ...]]:
    """Search short explicit words even if FTS found many common longer terms.

    Try their intersection first so a pair of common two-letter words can find
    a rare target. Only expand fragments when the trigram pool is sparse.
    """
    explicit = list(dict.fromkeys(t for t in terms(query) if len(t) < 3))[:max_terms]
    groups = [tuple(explicit)] if len(explicit) > 1 else []
    # A strong trigram hit already covers the intent. Avoid rescanning every long
    # conversation once per bigram. Explicit short terms are still considered.
    expand = len(candidates) < 10 and not any(overlap_score(query, row["content"]) >= 0.4
                                              for row in candidates.values())
    extra = sorted(g for g in bigrams(query) if len(g) == 2) if expand else []
    groups.extend((word,) for word in list(dict.fromkeys(explicit + extra))[:max_terms])
    return groups


def overlap_score(query: str, content: str) -> float:
    q = bigrams(query)
    if not q:
        return 0.0
    c = bigrams(content)
    return len(q & c) / len(q)
