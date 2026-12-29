# Architecture

```mermaid
flowchart TD
  App[Your program] --> API[Typed in-process API]
  API --> Router[route: the caller names the kind]
  API --> Files[FileIndex]
  Router --> Exact[Exact key]
  Router --> Lexical[Lexical: BM25]
  Router --> Related[Related: references]
  Router -. your own .-> Semantic[Semantic provider]
  Files --> Delta[DeltaIndex: stable ids]
  Files --> Host[FileHost: nodeFileHost or your own]
  Exact --> Delta
  Lexical --> Delta
  Related --> Delta
```

`route` only calls the backend that you give it for the kind of the request; the arrows to `DeltaIndex` show the usual
wiring, not a fixed one. `projectRuns`, `RowTable` and `PostingTable` stand beside it, for a program with a ranking or
a storage of its own.

## Boundaries

- The engine is TypeScript without a runtime dependency. It is synchronous, needs no database and no model, and opens no
  network connection.
- It reads no file system by itself. `FileIndex` reads through a `FileHost`; `nodeFileHost` (`octopick/node`) is the one
  that comes with the package.
- Your program owns the source of the documents, who may see them, how text becomes terms, the ranking policy around
  the scores, persistence and what to do with an error. [bantamkit](https://github.com/Ink01101011/bantamkit) is one
  program that uses Octopick this way.
- A request names its kind. There is no silent fallback: lexical stands in for semantic only when the request asks for
  it and there is no semantic backend. An error of a provider reaches the caller.
- `projectRuns` returns `null` for damaged input and for a query that touches too many rows, so the caller keeps its
  full path. It does not change the counts of the whole corpus, the order or the weights.
- Ids are stable, so one document changes without renumbering the others. The index is held in memory and derived from
  your documents; it is not a system of record.

## One source, two languages

TypeScript is the source of truth. The Python package is generated from it by
[crabpot](https://github.com/Ink01101011/crabpot), with a small hand-written layer for Python names, and both are
checked against the same fixtures. There is no second, hand-written implementation.
