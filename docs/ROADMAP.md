# Roadmap

## What 1.0.0 has

- `DeltaIndex`: add, replace and delete one document; BM25 ranking; references between documents.
- `route`: exact, lexical, related and semantic requests, with no silent fallback.
- `projectRuns`, `RowTable`, `PostingTable`: parts for a ranking and a storage of your own.
- `FileIndex` with `nodeFileHost`: the files of one folder, searchable.
- The same engine for npm and for PyPI, without a runtime dependency.

## What may come

Neither of these is promised or dated. Each ships only when it passes its test; if it does not, it is left out.

| Idea | Issue | It ships when |
|---|---|---|
| An optional snapshot and journal, so that an index survives a restart | [#4](https://github.com/Ink01101011/octopick/issues/4) | A torn record, a killed writer, an interrupted compaction and outside changes lose no data and never give stale data silently, and a whole write and read is measured faster than without it |
| A semantic (vector) provider, optional | [#9](https://github.com/Ink01101011/octopick/issues/9) | On a labelled English and Thai set that was not used for tuning, it beats the lexical ranking by the measures in the issue, with the cost of embedding counted; no network by default |

## Release policy

- [Semantic versioning](https://github.com/Ink01101011/octopick/blob/main/README.md#versions). The npm and the PyPI
  package of one release have the same number.
- The owner approves every publication. What is published is the files that were tested, not a new build:
  [the steps](RELEASE.md).
- A release needs: the tests on Node and Python, the check of the packed npm package in an empty project, the build
  and check of the wheel, and the check that the generated Python is what the source gives.
- No mandatory native code and no mandatory model.
