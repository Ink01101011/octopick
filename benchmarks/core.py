"""python core.py --proto <parent of octo_proto> --size <documents> --rows <group,...> [--n <samples>]

One JSON line for each row and arm, as core.mjs does it: base, base2 (the same again: A/A), new and proto.
"""

from __future__ import annotations

import argparse
import datetime
import json
import math
import platform
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "python" / "src")]
sys.dont_write_bytecode = True

import corpus
import octopick

parser = argparse.ArgumentParser()
parser.add_argument("--proto", required=True)
parser.add_argument("--size", type=int, required=True)
parser.add_argument("--rows", required=True)
parser.add_argument("--n", type=int)
options = parser.parse_args()
sys.path.append(str(Path(options.proto).resolve()))

import octo_proto
from octo_proto import _crabpot_runtime as runtime

SIZE = options.size
WANTED = options.rows.split(",")
DATE = datetime.date.today().isoformat()


class Arm:
    """A sample is one call of `run`, divided by `per` operations; `answer` gives what must equal base."""

    def __init__(self, name, per, prepare, run, answer):
        self.name, self.per, self.prepare, self.run, self.answer = name, per, prepare, run, answer


def row(name, issue, samples, arms):
    """Arms take turns at going first."""
    n = options.n or samples
    warm = math.ceil(n / 3)
    times = [[] for _ in arms]
    for k in range(warm + n):
        answers = [None] * len(arms)
        for j in range(len(arms)):
            a = (k + j) % len(arms)
            arm = arms[a]
            given = arm.prepare(k)
            start = time.perf_counter()
            output = arm.run(given)
            spent = (time.perf_counter() - start) * 1000
            answers[a] = arm.answer(output)
            if k >= warm:
                times[a].append(spent / arm.per)
        for a in range(1, len(arms)):
            assert answers[a] == answers[0], f"{name}: {arms[a].name}"
    for arm, taken in zip(arms, times):
        taken.sort()
        at = lambda q: float(f"{taken[min(n - 1, int(n * q))]:.5g}")
        print(json.dumps({
            "row": name, "issue": issue, "lang": "python", "size": SIZE, "arm": arm.name, "n": n, "per": arm.per,
            "p50_ms": at(0.5), "p95_ms": at(0.95), "version": platform.python_version(), "date": DATE,
        }), flush=True)


def document(i, rev=0):
    return corpus.document(i, SIZE, rev)


def proto_input(d):
    """The prototype takes a Map of terms."""
    terms = runtime._JsMap()
    for term, weight in d["terms"]:
        runtime._js_m_set(terms, term, weight)
    return {"id": d["id"], "terms": terms, "refs": d["refs"]}


def build(index_class, documents):
    index = index_class()
    for d in documents:
        index.upsert(d)
    return index


def documents():
    return [document(i) for i in range(SIZE)]


def stored(d):
    """What a program without an index keeps: the documents themselves."""
    return (d["id"], dict(d["terms"]), set(d["refs"]), sum(w for _, w in d["terms"]))


def rank(hit):
    return (-hit["score"], hit["id"])


def dense_lexical(docs, total, terms, k=10):
    df = [0] * len(terms)
    for _, weights, _, _ in docs:
        for t, term in enumerate(terms):
            if term in weights:
                df[t] += 1
    average = total / len(docs)
    # The logarithm of the generated code, which is the one of Node: `math.log` can differ in the last bit.
    idf = [runtime._js_mt_log(1 + (len(docs) - count + 0.5) / (count + 0.5)) for count in df]
    hits = []
    for id_, weights, _, length in docs:
        score = 0
        for t, term in enumerate(terms):
            weight = weights.get(term)
            if weight is not None:
                score += idf[t] * (weight * 2.2) / (weight + 1.2 * (0.25 + 0.75 * length / average))
        if score > 0:
            hits.append({"id": id_, "score": score})
    hits.sort(key=rank)
    return hits[:k]


def batch(name, count, one):
    """`count` operations in one sample; the answer is what each of them gave."""

    def run(k):
        return [one(k * count + i) for i in range(count)]

    return Arm(name, count, lambda k: k, run, lambda out: out)


def queries():
    items = documents()
    docs = [stored(d) for d in items]
    total = sum(d[3] for d in docs)
    index = build(octopick.DeltaIndex, items)
    proto = build(octo_proto.DeltaIndex, [proto_input(d) for d in items])
    small = SIZE <= 1000
    big = SIZE >= 100000

    def run(group, name, samples, count, dense, fresh, old):
        if group in WANTED:
            row(name, 3, samples, [batch("base", count, dense), batch("base2", count, dense), batch("new", count, fresh), batch("proto", count, old)])

    def lexical(group, samples, count, terms):
        run(group, group, samples, count, lambda q: dense_lexical(docs, total, terms(q)),
            lambda q: index.lexical(terms(q)), lambda q: proto.lexical(terms(q)))

    def exact(q):
        return f"id{q * 7919 % SIZE}"

    def find(q):
        wanted = exact(q)
        for d in docs:
            if d[0] == wanted:
                return True
        return False

    def scan(ref):
        return sorted(d[0] for d in docs if ref in d[2])

    run("exact", "exact", 15 if big else 41, 1000 if small else 100, find,
        lambda q: index.has(exact(q)), lambda q: proto.exact(exact(q)))
    lexical("narrow", 15 if big else 41, 2 if big else 20, lambda q: [f"rare{q * 7 % min(SIZE, 1000)}"])
    lexical("medium", 11 if big else 41, 10 if small else 1, lambda q: [f"mid{q % 20}", f"w{q % 977}"])
    lexical("broad", 9 if big else 41, 10 if small else 1, lambda q: ["common", f"half{q % 2}"])
    lexical("miss", 15 if big else 41, 2 if big else 20, lambda q: [f"none{q}", "absent"])
    run("related", "related (0.5% of documents)", 15 if big else 41, 20 if small else 2,
        lambda q: scan(f"file{q % 200}"), lambda q: index.related(f"file{q % 200}"), lambda q: proto.related(f"file{q % 200}"))
    run("related", "related (hub, 10% of documents)", 15 if big else 41, 10 if small else 1,
        lambda q: scan("hub"), lambda q: index.related("hub"), lambda q: proto.related("hub"))


def many_terms():
    items, query = corpus.texts(SIZE)
    docs = [stored(d) for d in items]
    total = sum(d[3] for d in docs)
    index = build(octopick.DeltaIndex, items)
    proto = build(octo_proto.DeltaIndex, [proto_input(d) for d in items])
    for k in (10, 1000):
        def dense(q, k=k):
            return dense_lexical(docs, total, query, k)

        row(f"many terms (300), k {k}", 3, 9 if SIZE >= 10000 else 41, [
            batch("base", 1, dense), batch("base2", 1, dense), batch("new", 1, lambda q, k=k: index.lexical(query, k)),
            batch("proto", 1, lambda q, k=k: proto.lexical(query, k)),
        ])


def check_index(index):
    return (index.size, index.total_length if isinstance(index, octopick.DeltaIndex) else index.totalLength,
            index.lexical(["mid3", "w5"]))


def builds():
    items = documents()
    old = [proto_input(d) for d in items]
    samples = 5 if SIZE >= 100000 else 9 if SIZE >= 10000 else 41
    count = 5 if SIZE <= 1000 else 1

    def arm(name, index_class, inputs):
        def run(docs):
            for _ in range(count):
                index = build(index_class, docs)
            return index

        return Arm(name, count, lambda k: inputs, run, check_index)

    row("build", 3, samples, [arm("base", octo_proto.DeltaIndex, old), arm("base2", octo_proto.DeltaIndex, old),
                              arm("new", octopick.DeltaIndex, items)])


def changes():
    samples = 5 if SIZE >= 100000 else 9 if SIZE >= 10000 else 41
    changed = min(50, SIZE)

    def batch_of(k):
        """The documents of sample `k`: `changed` of them at a new revision, each another one."""
        return [((k * changed + i) % SIZE, k + 1) for i in range(changed)]

    def probe(index):
        total = index.total_length if isinstance(index, octopick.DeltaIndex) else index.totalLength
        return (index.size, total, index.lexical(["rev1", "rev2", "mid3"]))

    def rebuild(name):
        # The caller keeps the documents, puts one change in and indexes all of them again. One change per sample,
        # with the same documents as the other arms: the rest of the batch is put in before the clock starts.
        items = documents()

        def prepare(k):
            for i, rev in batch_of(k):
                items[i] = document(i, rev)
            return items

        return Arm(name, 1, prepare, lambda docs: build(octopick.DeltaIndex, docs), probe)

    def delta(name, index_class, convert):
        index = build(index_class, [convert(d) for d in documents()])

        def run(docs):
            for d in docs:
                index.upsert(d)
            return index

        return Arm(name, changed, lambda k: [convert(document(i, rev)) for i, rev in batch_of(k)], run, probe)

    row("one change", 3, samples, [rebuild("base"), rebuild("base2"), delta("new", octopick.DeltaIndex, lambda d: d),
                                   delta("proto", octo_proto.DeltaIndex, proto_input)])


def score(rows, row_lengths, names, runs, idf, average):
    """A consumer that scores a pool of rows with its own BM25: every row of the pool gets a length norm and is looked at."""
    norms = [1.2 * (0.25 + 0.75 * length / average) for length in row_lengths]
    scores = [0] * rows
    for t, run in enumerate(runs):
        for j in range(0, len(run), 3):
            first = run[j]
            weight = run[j + 2]
            for i in range(first, first + run[j + 1]):
                scores[i] += idf[t] * (weight * 2.2) / (weight + norms[i])
    hits = [(names[i], value) for i, value in enumerate(scores) if value > 0]
    hits.sort(key=lambda h: (-h[1], h[0]))
    return hits[:10]


def projections():
    row_lengths = corpus.lengths(SIZE)
    names = [f"id{i}" for i in range(SIZE)]
    average = sum(row_lengths) / SIZE
    samples = 15 if SIZE >= 100000 else 41
    count = 10 if SIZE <= 1000 else 1
    for name, runs in corpus.shapes(SIZE).items():
        idf = []
        for run in runs:
            df = sum(run[1::3])
            idf.append(math.log(1 + (SIZE - df + 0.5) / (df + 0.5)))
        held = runtime._JsMap()
        for t, run in enumerate(runs):
            runtime._js_m_set(held, f"t{t}", run)

        def dense(q, runs=runs, idf=idf):
            return score(SIZE, row_lengths, names, runs, idf, average)

        def over(ids, projected, idf):
            return score(len(ids), [row_lengths[r] for r in ids], [names[r] for r in ids], projected, idf, average)

        def fresh(q, runs=runs, idf=idf, dense=dense):
            p = octopick.project_runs(runs, SIZE)
            return dense(q) if p is None else over(p["ids"], p["runs"], idf)

        def old(q, held=held, idf=idf, dense=dense):
            p = octo_proto.project_runs(held, SIZE)
            if p is None:
                return dense(q)
            return over(p["ids"], [runtime._js_m_get(p["runs"], f"t{t}") for t in range(20)], idf)

        row(name, 2, samples, [batch("base", count, dense), batch("base2", count, dense), batch("new", count, fresh), batch("proto", count, old)])


if any(group in WANTED for group in ("exact", "narrow", "medium", "broad", "miss", "related")):
    queries()
if "many" in WANTED:
    many_terms()
if "build" in WANTED:
    builds()
if "change" in WANTED:
    changes()
if "projection" in WANTED:
    projections()
