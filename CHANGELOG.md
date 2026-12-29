# Changelog

## 1.0.0

The first release. One engine, from the same TypeScript source for npm and for PyPI, without a runtime dependency. From
this release on, versions follow [semantic versioning](https://github.com/Ink01101011/octopick/blob/main/README.md#versions).

- `DeltaIndex`: documents under stable ids, `upsert` and `delete` of one document, BM25 ranking, references between
  documents (`related`, `walk`).
- `route`: each request names its kind of search: exact, lexical, related or semantic. No silent fallback.
- `projectRuns`: keeps only the rows that a query can touch, for a ranking of your own.
- `RowTable` and `PostingTable`: stable rows and postings that change with one document.
- `FileIndex` with `nodeFileHost`: the files under one folder, searchable; no link is followed, secrets known by name are
  not read.

### Known limits

- No persistent storage and no semantic provider: you bring both.
- Scores are the same in Node and Python on one machine. Between processors or system libraries the last bits can differ,
  and with them the order of two documents whose scores are that close.
- `projectRuns` pays only when ranking one row is costly. With a cheap scorer it gains little or loses.
- Python: up to 10,000 documents, a document that 10% of the others refer to is found more slowly than by a scan, and with
  100 documents so is a broad query. With queries of 300 terms over 100,000 documents, the median is below a scan's, but
  the 95th percentile varied too much between runs to say the same of it.
- One index holds more memory than the documents' terms alone need; the measurements give numbers.
- The file index recognises secrets by name only, and the list is not complete. It reads a file that changed in the last two
  seconds again. On Linux it needs `/proc`. It has not been tried on Windows.

The full list for the file index is in the [README](https://github.com/Ink01101011/octopick/blob/main/README.md#limits-of-the-file-index),
the measurements in [benchmarks](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md).
