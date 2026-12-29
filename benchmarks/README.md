# Benchmarks

`core.mjs` (Node) and `core.py` (the generated Python) time `DeltaIndex` and `projectRuns` at 100 to 100,000 documents;
`memory.mjs` and `memory.py` measure what one index holds. All data is synthetic (`corpus.mjs`, `corpus.py`: the same
values in both), no run reads a file of a user, and nothing here is the latency of a whole application.

## What is compared

| Arm | Queries | `one change` | `build` |
|---|---|---|---|
| `base` | dense scan of the stored documents | a new index from all documents | the first prototype |
| `base2` | the same again: the A/A spread | the same again | the same again |
| `new` | `DeltaIndex` | `upsert` | `DeltaIndex` |
| `proto` | the first prototype, commit `b214970` | its `upsert` | (it is `base`) |

The `projection` rows score a pool of rows with a small BM25 of their own, over all rows (`base`) or over the rows that
`projectRuns` keeps (`new`). That scorer does little per row, so there is little for a projection to save: a program
with a costlier ranking has another ratio, which these rows do not measure.

Every sample of every arm must give what `base` gives, or the run stops. A sample is `per` operations and the times are
per operation; `n` is the number of samples, after a warm-up of a third as many. Arms take turns at going first.

## Results

Measured on 28 December 2026: Apple M4 Pro (12 cores), macOS 27.2.1, Node 24.24.0, Python 3.12.13, no other heavy job running.
The engine timed is the `src` tree `802c9b35c256f5db8e2a5ba0c759eaaf38d464e5` (`git rev-parse HEAD:src` says which one you have).
Median milliseconds per operation, `base` → `new`; **bold** where `DeltaIndex` or `projectRuns` is slower than `base` by more
than 10%. For `build`, `base` is the first prototype. All values with their A/A spread and 95th percentile: `node benchmarks/table.mjs`.

| Node | 100 | 1,000 | 10,000 | 100,000 |
|---|---|---|---|---|
| exact | 0.00012 → 0.00003 | 0.0011 → 0.00004 | 0.011 → 0.00018 | 0.12 → 0.00028 |
| narrow | 0.002 → 0.00025 | 0.016 → 0.00055 | 0.35 → 0.0015 | 8.0 → 0.0094 |
| medium | 0.0034 → 0.00053 | 0.069 → 0.0058 | 0.66 → 0.031 | 11 → 0.1 |
| broad | 0.008 → 0.0065 | 0.11 → 0.03 | 1.4 → 0.38 | 22 → 6.5 |
| miss | 0.0024 → 0.00023 | 0.029 → 0.00017 | 0.55 → 0.00042 | 9.5 → 0.00064 |
| many terms (300), k 10 | 0.87 → 0.086 | 11 → 0.53 | 106 → 4.8 | 1,063 → 65 |
| many terms (300), k 1000 | 0.9 → 0.069 | 11 → 0.61 | 106 → 5.9 | 1,068 → 66 |
| related (0.5% of documents) | 0.00099 → 0.00005 | 0.011 → 0.00016 | 0.11 → 0.0019 | 3.4 → 0.014 |
| related (hub, 10% of documents) | 0.001 → 0.00013 | 0.014 → 0.0023 | 0.13 → 0.018 | 3.7 → 0.16 |
| one change | 0.067 → 0.0015 | 0.62 → 0.0027 | 5.9 → 0.0034 | 91 → 0.0044 |
| build | 0.048 → 0.049 | 0.62 → 0.58 | 10 → 7.3 | 165 → 86 |
| projection 4% of rows | **0.0007 → 0.0029** | **0.0039 → 0.0049** | **0.056 → 0.071** | 0.81 → 0.86 |
| projection 20% of rows | **0.00093 → 0.0021** | **0.016 → 0.031** | **0.27 → 0.4** | **2.9 → 4.9** |
| projection broad, 20 terms of 5% | **0.0032 → 0.0039** | **0.069 → 0.076** | 1.1 → 1.2 | 19 → 17 |
| projection broad, one run | 0.0058 → 0.0061 | 0.1 → 0.1 | 1.3 → 1.3 | 15 → 15 |
| projection miss | **0.00021 → 0.00064** | 0.002 → 0.00037 | 0.018 → 0.00079 | 0.28 → 0.0011 |

| Python | 100 | 1,000 | 10,000 | 100,000 |
|---|---|---|---|---|
| exact | 0.00057 → 0.00029 | 0.0046 → 0.00031 | 0.044 → 0.00037 | 0.63 → 0.00078 |
| narrow | 0.019 → 0.011 | 0.13 → 0.011 | 1.3 → 0.032 | 20 → 0.11 |
| medium | 0.028 → 0.018 | 0.18 → 0.05 | 1.8 → 0.22 | 23 → 0.46 |
| broad | **0.05 → 0.08** | 0.48 → 0.48 | 5.2 → 4.3 | 77 → 53 |
| miss | 0.026 → 0.002 | 0.17 → 0.003 | 1.7 → 0.0036 | 21 → 0.015 |
| many terms (300), k 10 | 2.8 → 2.3 | 15 → 9.9 | 137 → 80 | 1,374 → 1,017 |
| many terms (300), k 1000 | 2.8 → 2.3 | 14 → 13 | 136 → 85 | 1,396 → 1,077 |
| related (0.5% of documents) | 0.0014 → 0.00086 | 0.012 → 0.0019 | 0.12 → 0.013 | 1.5 → 0.12 |
| related (hub, 10% of documents) | **0.0016 → 0.0026** | **0.017 → 0.021** | **0.16 → 0.21** | 2.2 → 2.1 |
| one change | 0.96 → 0.018 | 8.9 → 0.024 | 100 → 0.05 | 1,112 → 0.34 |
| build | 1.0 → 0.86 | 10 → 8.7 | 106 → 86 | 1,213 → 1,036 |
| projection 4% of rows | **0.0075 → 0.04** | **0.047 → 0.069** | 0.49 → 0.48 | 6.2 → 5.0 |
| projection 20% of rows | **0.0082 → 0.047** | **0.086 → 0.25** | **1.1 → 2.4** | **13 → 26** |
| projection broad, 20 terms of 5% | **0.021 → 0.056** | **0.24 → 0.45** | **3.3 → 5.1** | **43 → 62** |
| projection broad, one run | **0.022 → 0.035** | 0.27 → 0.28 | 3.3 → 3.4 | 48 → 47 |
| projection miss | 0.0045 → 0.0043 | 0.038 → 0.0044 | 0.38 → 0.0052 | 3.8 → 0.015 |

Where it does not help:

- `projection`: with this small scorer, picking the rows costs about as much as scoring them. At 20% of the rows it is slower than
  scoring all of them in both runtimes. A query that touches few rows is no reason by itself: at 4% of rows it is still slower
  up to 10,000 rows in Node and up to 1,000 in Python. `projectRuns` pays when ranking one row is costly.
- Python, 300 terms, k 10, 100,000 documents: the median is below that of the scan, the 95th percentile is not settled. The
  9 samples of the table gave 2.4 s against 1.5 s. Three more runs of 41 samples each, on 29 December 2026 with other work on
  the machine, gave 1.6 to 2.3 s against 1.7 to 2.8 s, and in each of them the scan differed from itself by 16 to 36%
  (`results/many-terms-repeat.jsonl`).
- Python, up to 10,000 documents: a document that 10% of the others refer to is found a quarter to two thirds slower than
  by a scan (0.05 ms at 10,000), and with 100 documents a broad query is slower than a scan (0.03 ms).

Memory of one index in MB, two processes each gave the same value:

| Documents | Node: first prototype | Node: `DeltaIndex` | Python: first prototype | Python: `DeltaIndex` |
|---|---|---|---|---|
| 1,000 | 1.6 | 2.9 | 1.9 | 2.5 |
| 10,000 | 11.0 | 14.3 | 13.0 | 15.2 |
| 100,000 | 105 | 133 | 133 | 145 |

## Run

From the root of a clone with its history. `crabpot` is the compiler that `python/host/crabpot.pin` names, on `PATH`; Python
is 3.11 or later. The prototype is built beside the repository, not in it:

```sh
npm ci && npm run build
mkdir -p /tmp/proto/tree /tmp/proto/py/octo_proto
git archive b214970 src package.json | tar -x -C /tmp/proto/tree
npx tsc --target ES2022 --module NodeNext --moduleResolution NodeNext --strict --noUncheckedIndexedAccess \
  --rootDir /tmp/proto/tree/src --outDir /tmp/proto/js /tmp/proto/tree/src/index.ts
echo '{"type":"module"}' > /tmp/proto/js/package.json
(cd /tmp/proto/tree && crabpot src/index.ts --out-dir /tmp/proto/py/octo_proto --package-root src --runtime-module ._crabpot_runtime)
crabpot --emit-runtime /tmp/proto/py/octo_proto/_crabpot_runtime.py --runtime-module ._crabpot_runtime

ROWS=exact,narrow,medium,broad,miss,many,related,build,change,projection
node benchmarks/core.mjs --proto /tmp/proto/js --size 1000 --rows $ROWS
python3 benchmarks/core.py --proto /tmp/proto/py --size 1000 --rows $ROWS
node --expose-gc benchmarks/memory.mjs --impl new --size 1000
python3 benchmarks/memory.py --impl new --size 1000
```

`memory.*` gives one number per process; `--impl proto` needs `--proto` too. `node benchmarks/table.mjs` prints the
tables from `results/core.jsonl`.

## Old result files

The `results/adaptive-*.jsonl` files are from the first experiment (the first prototype, Node 24.24.0 on Linux). The
scripts that wrote them are in the history of the repository; their numbers do not compare with the ones of `core.jsonl`.
