# Shared fixtures

Calls and their answers as data. Node (`test/fixtures.test.mjs`) and Python (`python/tests/test_fixtures.py`) make the same
calls and must give the same answers: every double bit for bit, every list and every object in the same order.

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
difference of the answers before you commit it.
