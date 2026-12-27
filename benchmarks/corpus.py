"""The synthetic data of the benchmarks. corpus.mjs makes the same values: change both together."""

from __future__ import annotations


def document(i, size, rev=0):
    """Document `i` at revision `rev`. A later revision has another filler word and one more term."""
    terms = [
        ("common", 1), (f"half{i % 2}", 1 + i % 3), (f"mid{i % 20}", 1 + i % 2), (f"rare{i % min(size, 1000)}", 1),
        (f"w{(i + rev) % 977}", 1), (f"v{i % 389}", 3),
    ]
    if rev > 0:
        terms.append((f"rev{rev % 7}", 1))
    refs = [f"file{i % 200}"]
    if i % 10 == 0:
        refs.append("hub")
    return {"id": f"id{i}", "terms": terms, "refs": refs}


def _random(seed):
    """xorshift32: the same numbers in both runtimes."""
    state = seed

    def next_():
        nonlocal state
        state ^= (state << 13) & 0xFFFFFFFF
        state ^= state >> 17
        state ^= (state << 5) & 0xFFFFFFFF
        return state / 4294967296

    return next_


def _every(rows, start, step):
    """Parts of one row each: every `step`th row from `start`."""
    run = []
    for i in range(start, rows, step):
        run += (i, 1, 1 + i % 3)
    return run


def _share(rows, part, next_):
    run = []
    for i in range(rows):
        if next_() < part:
            run += (i, 1, 1 + int(next_() * 3))
    return run


def shapes(rows):
    """20 posting runs over `rows` rows, one list for each kind of query."""
    next_ = _random(12345)
    return {
        "projection 4% of rows": [_every(rows, g * 7, 500) for g in range(20)],
        "projection 20% of rows": [_every(rows, g * 3, 100) for g in range(20)],
        "projection broad, 20 terms of 5%": [_share(rows, 0.05, next_) for _ in range(20)],
        "projection broad, one run": [_every(rows, g * 3, 100) if g < 19 else [0, rows, 1] for g in range(20)],
        "projection miss": [[] for _ in range(20)],
    }


def _words(count, next_):
    """`count` words as a text has them: few words are very frequent, half of the 16,384 are rare."""
    out = []
    for _ in range(count):
        level = 2 ** int(next_() * 14)
        out.append(f"z{level + int(next_() * level)}")
    return out


def texts(rows):
    """`rows` documents of 60 words, and a query of 300 terms from a text of the same kind."""
    next_ = _random(6789)
    documents = []
    for i in range(rows):
        counts = {}
        for word in _words(60, next_):
            counts[word] = counts.get(word, 0) + 1
        documents.append({"id": f"id{i}", "terms": list(counts.items()), "refs": []})
    return documents, list(dict.fromkeys(_words(1000, next_)))[:300]


def lengths(rows):
    return [5 + i * 7 % 23 for i in range(rows)]
