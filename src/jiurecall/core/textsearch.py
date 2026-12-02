"""Lexical matching that works for Chinese without a word segmenter.

Baseline only (to be measured by benchmarks/): FTS5 trigram for candidate
generation plus character-bigram overlap for ranking. Two-character Chinese
words cannot hit a trigram index, so short queries fall back to LIKE.
"""

from __future__ import annotations

import re

_CJK = r"㐀-䶿一-鿿豈-﫿"
_TOKEN = re.compile(rf"[{_CJK}]+|[A-Za-z0-9_]+")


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
    """FTS5 MATCH expression OR-ing every trigram of the query (None if too short)."""
    grams: list[str] = []
    for term in terms(text):
        if len(term) >= 3:
            grams.extend(term[i : i + 3] for i in range(len(term) - 2))
    if not grams:
        return None
    unique = list(dict.fromkeys(grams))[:64]
    return " OR ".join('"' + g.replace('"', '""') + '"' for g in unique)


def overlap_score(query: str, content: str) -> float:
    q = bigrams(query)
    if not q:
        return 0.0
    c = bigrams(content)
    return len(q & c) / len(q)
