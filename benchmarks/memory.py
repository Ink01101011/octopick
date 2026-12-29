"""python memory.py --impl new|proto --size <documents> [--proto <parent of octo_proto>]

One number per process: the bytes that the index holds after a forced collection, as tracemalloc counts them.
"""

from __future__ import annotations

import argparse
import datetime
import gc
import json
import platform
import sys
import tracemalloc
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path[:0] = [str(HERE), str(HERE.parent / "python" / "src")]
sys.dont_write_bytecode = True

import corpus

parser = argparse.ArgumentParser()
parser.add_argument("--impl", choices=["new", "proto"], required=True)
parser.add_argument("--size", type=int, required=True)
parser.add_argument("--proto")
options = parser.parse_args()

if options.impl == "proto":
    sys.path.append(str(Path(options.proto).resolve()))
    from octo_proto import DeltaIndex
    from octo_proto import _crabpot_runtime as runtime
else:
    from octopick import DeltaIndex


def given(i):
    d = corpus.document(i, options.size)
    if options.impl == "proto":
        terms = runtime._JsMap()
        for term, weight in d["terms"]:
            runtime._js_m_set(terms, term, weight)
        d["terms"] = terms
    return d


tracemalloc.start()
gc.collect()
before = tracemalloc.get_traced_memory()[0]
index = DeltaIndex()
for i in range(options.size):
    index.upsert(given(i))
gc.collect()
held = tracemalloc.get_traced_memory()[0] - before
assert index.size == options.size
print(json.dumps({
    "row": "heap", "issue": 3, "lang": "python", "size": options.size, "arm": options.impl, "n": 1,
    "mb": round(held / 1e6, 2), "version": platform.python_version(), "date": datetime.date.today().isoformat(),
}))
