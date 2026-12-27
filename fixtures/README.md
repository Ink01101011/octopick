# Shared fixtures

Calls and their answers as data. Node (`test/fixtures.test.mjs`) and Python (`python/tests/test_fixtures.py`) make the same
calls and must give the same answers, every list and every object in the same order.

On one machine Node and Python agree in every bit of every double. Between two processors or system libraries the logarithm
in a `score` can differ in its last bits, so a `score` is compared with the recorded one within 1e-12 of its size; no other
number has a tolerance. A random case whose order hangs on scores nearer than that is not recorded.

| File | Holds |
|---|---|
| `projection.json` | `projectRuns`: tables and random runs, damaged ones too |
| `rows.json`, `postings.json` | `RowTable`, `PostingTable` |
| `documents.json` | `DeltaIndex`: exact, lexical, related, walk, changes, refusals |
| `route.json` | `route`: each backend, the fallback, refusals, a backend that throws |
| `files.json` | `FileIndex` over a disk in memory |
| `host.json` | `nodeFileHost` over real files in a temporary folder |
| `corpora.json` | 1,000 random corpora through every part of the core |

A step of `corpora.json` works on one index, one row table and one posting table that hold the same documents: `document` takes
`[id, terms, refs]` into all three, `project` takes `[terms, maxShare]`, `entries` gives all that is stored.

A file is a list of cases, one per line: `{"name", "of", "steps"}`. A step is `[call, arguments, answer]`; `null` in the place of
the arguments reads a property. Names are those of the TypeScript source. What JSON cannot say:

- `{"$": "NaN"}`, `"Infinity"`, `"-Infinity"`, `"-0"`, `"undefined"`; `{"$backend": "echo"}` answers what it was asked, `"fail"` throws.
- `{"$error": "TypeError: invalid id"}` in the place of an answer: the call throws.

`node fixtures/generate.mjs` (after `npm run build`) writes the files again. The inputs do not change from run to run; read the
difference of the answers before you commit it. To compare every bit on the machine you are on:

```sh
node fixtures/generate.mjs /tmp/fresh
OCTOPICK_FIXTURES=/tmp/fresh PYTHONPATH=python/src python3 -m unittest discover -s python/tests
```
