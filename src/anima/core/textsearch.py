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
