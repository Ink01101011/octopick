# 🐙 Octopick

**Search inside your own program: add, change or delete one document without building the index again.**

A small retrieval engine for Node and Python with no runtime dependency. It keeps documents under stable ids, ranks
them by terms (BM25), follows the references between them, and sends each request to the kind of search you name:
exact, lexical, related or semantic. It opens no network connection and holds no model. It reads files only when you use the file
index with a file host; you supply the tokenizing, the storage and, if you want one, a semantic provider.

[Install](#install) · [Examples](#one-example-per-kind-of-search) · [Limits](#limits-of-the-file-index) ·
[Measurements](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md) ·
[Changelog](https://github.com/Ink01101011/octopick/blob/main/CHANGELOG.md) ·
[Security](https://github.com/Ink01101011/octopick/blob/main/SECURITY.md)

## What it saves

Median milliseconds per operation on **10,000 documents**, a full scan of the stored documents → Octopick. For `one change`
the left side builds a new index from all documents. This compares Octopick with doing without an index, not with
another search library.

| Operation | Node | Python |
|---|---|---|
| one change | 5.9 → 0.0034 | 100 → 0.05 |
| a query that few documents match | 0.35 → 0.0015 | 1.3 → 0.032 |
| a query that nothing matches | 0.55 → 0.00042 | 1.7 → 0.0036 |
| a broad query | 1.4 → 0.38 | 5.2 → 4.3 |

Where it does not help:

- `projectRuns`, which narrows a ranking of your own, is often slower than scoring every row when the scorer is cheap:
  with 20% of 10,000 rows touched, 0.27 → 0.4 in Node and 1.1 → 2.4 in Python.
- In Python, some small or special cases are slower than the scan, such as a document that 10% of the others refer to.
- An index costs memory: 14.3 MB in Node for 10,000 documents, where the first prototype held 11.0 MB.

Measured on 28 December 2026 on an Apple M4 Pro, Node 24.24.0 and Python 3.12.13, with synthetic data.
[All rows, all sizes, every case that is slower](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md).

## Install

```sh
npm install octopick
```

Node 20 or later. The package is ES modules only; TypeScript needs `moduleResolution` `node16`, `nodenext` or
`bundler`.

```sh
pip install octopick
```

Python 3.11 or later. Neither package has a runtime dependency. The TypeScript examples are below; the same engine in
Python:

```python
from octopick import DeltaIndex, route

index = DeltaIndex()
index.upsert({"id": "guide.md", "terms": [("memory", 2), ("search", 1)]})
index.upsert({"id": "notes.md", "terms": [("memory", 1), ("food", 3)]})

found = route({"kind": "lexical", "query": "memory", "k": 3}, {"lexical": lambda r: index.lexical([r["query"]], r["k"])})
for hit in found["value"]:
    print(hit["id"], f"{hit['score']:.3f}")
```

```text
guide.md 0.261
notes.md 0.172
```

From a clone, `npm ci && npm pack` makes the npm tarball, and `scripts/wheel.sh <folder>` makes the wheel and the source
archive without network and checks them; [python/README.md](https://github.com/Ink01101011/octopick/blob/main/python/README.md) says what it needs.

`scripts/consumer.sh` checks the npm path: it packs, installs the tarball offline into an empty project and runs
JavaScript, strict TypeScript and the TypeScript examples. It runs on macOS and, for each pull request, on Linux.

## What is in the package

| Part | State |
|---|---|
| `DeltaIndex` (`upsert`, `delete`, `has`, `df`, `lexical`, `related`, `walk`), `projectRuns`, `route` | works |
| `RowTable`, `PostingTable` | works |
| `FileIndex` (`octopick/files`), `nodeFileHost` (`octopick/node`) | works, [with limits](https://github.com/Ink01101011/octopick/blob/main/README.md#limits-of-the-file-index) |
| Python package ([its README](https://github.com/Ink01101011/octopick/blob/main/python/README.md)) | works |
| Persistent storage, a semantic provider | not there |

## One example per kind of search

`route` calls the backend of `request.kind` and says which one answered. A kind without a backend throws: that is
"unsupported", not "nothing found". What a backend throws reaches you unchanged.

### exact

```ts
import { DeltaIndex, route } from "octopick";

const index = new DeltaIndex();
index.upsert({ id: "guide.md", terms: [["memory", 2], ["search", 1]] });

const found = route({ kind: "exact", query: "guide.md" }, { exact: r => index.has(r.query) });
console.log(JSON.stringify(found));
```

```text
{"route":"exact","value":true}
```

### lexical

Terms come in as `[term, weight]` pairs; the weight is a positive integer, for example how often the term occurs.

```ts
import { DeltaIndex, route } from "octopick";

const index = new DeltaIndex();
index.upsert({ id: "guide.md", terms: [["memory", 2], ["search", 1]] });
index.upsert({ id: "notes.md", terms: [["memory", 1], ["food", 3]] });

const result = route(
  { kind: "lexical", query: "memory", k: 3 },
  { lexical: r => index.lexical([r.query], r.k) },
);
console.log(result.value.map(hit => `${hit.id} ${hit.score.toFixed(3)}`).join("\n"));
```

```text
guide.md 0.261
notes.md 0.172
```

Node and Python give the same scores, to the last bit, on one machine. Between processors or system libraries the last
bits can differ, and with them the order of two documents whose scores are that close: do not compare scores across
machines for equality.

### related

`refs` are the things a document names. `related` gives the ids that name one of them.

```ts
import { DeltaIndex, route } from "octopick";

const index = new DeltaIndex();
index.upsert({ id: "guide.md", terms: [["memory", 1]], refs: ["docs"] });
index.upsert({ id: "api.md", terms: [["types", 1]], refs: ["docs"] });

const result = route({ kind: "related", query: "docs" }, { related: r => index.related(r.query) });
console.log(JSON.stringify(result));
```

```text
{"route":"related","value":["api.md","guide.md"]}
```

### semantic

Octopick has no semantic provider. Give `semantic` your own, or ask for the lexical fallback. The fallback is only
used when you ask for it and there is no `semantic` backend; an error from a provider is not replaced by it.

```ts
import { DeltaIndex, route } from "octopick";

const index = new DeltaIndex();
index.upsert({ id: "guide.md", terms: [["memory", 1]] });

const result = route(
  { kind: "semantic", query: "memory", fallback: "lexical" },
  { lexical: r => index.lexical([r.query]).map(hit => hit.id) },
);
console.log(JSON.stringify(result));
```

```text
{"route":"lexical","value":["guide.md"]}
```

## Limits of the file index

- `refresh` reads a file again when its kind, size, modification time or identity changes; with `nodeFileHost` the
  identity includes ctime, so an edit that puts the old modification time back is still seen, and a changed mode or a
  new hard link costs one more read.
- A file that changed less than two seconds before a refresh is read again by the next one and reported as `changed`,
  with or without another text: the clock of a file system can be too coarse to tell two edits apart. This does not
  cover a disk whose clock is more than two seconds behind that of this machine. A file dated in the future is read
  again and reported as `changed` by every refresh until that time has come.
- A write through `mmap` is seen only after it is flushed or unmapped, because until then the file's times do not move.
- Secrets are recognised by name, and the list is not complete: `.env*`, `*.pem`, `*.key`, `*.p12`, `.npmrc`, `.netrc`,
  `.pypirc`, and all in `.ssh`, `.aws` and `.git`. Others, such as `id_rsa`, `*.pfx`, `*.jks` or `prod.env`, are read
  when `extensions` asks for them; add them to `ignore`. A hard link with an ordinary name to a secret file is read like
  any other file.
- `ignore` compares names exactly, also on a disk that does not tell case or the composed and decomposed form of a letter
  apart: write them as a listing of the folder gives them.
- `skipped` names only what its folder still lists at the end of the refresh. A folder that was replaced meanwhile is
  named `outside`, without its entries. When a folder is swapped for a link and back within one tick of a coarse clock,
  names (never text) from the other folder can still reach `skipped`.
- `maxFiles` bounds the files that are held, not the entries that are looked at, and each look costs more the deeper the
  folder: a tree with very many entries, or very deep, takes long.
- On Linux, `nodeFileHost` needs `/proc`; without it no file is read and each is reported `unreadable`.

## Smaller search space for your own scoring

`projectRuns` keeps only the rows that a query can touch. A run is a flat list of
`[firstRow, rowCount, weight, ...]`. `null` means "score every row" (damaged input, or too many rows to be worth
it), never "nothing found". It pays when ranking one row is costly. With a cheap scorer it gains little or loses, even when
a query touches few rows: see [the measurements](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md).

```ts
import { projectRuns } from "octopick";

console.log(JSON.stringify(projectRuns([[2, 2, 1], [7, 1, 3]], 100)));
```

```text
{"ids":[2,3,7],"runs":[[0,2,1],[2,1,3]]}
```

## Versions

Octopick follows [semantic versioning](https://semver.org/) from 1.0.0. The npm and the PyPI package of one release have
the same number.

Covered: the names that `octopick`, `octopick/files` and `octopick/node` export, and the public names of the Python
modules `octopick` and `octopick.files`, with what they accept and what they answer.

Not promised:

- The last bits of a score across processors or system libraries, and the order of two documents whose scores are that
  close.
- `octopick._generated` and every other Python name that starts with an underscore.
- A deep import: a file inside the package that is not one of the entry points above.

## Development

- [Changelog](https://github.com/Ink01101011/octopick/blob/main/CHANGELOG.md)
- [Architecture](https://github.com/Ink01101011/octopick/blob/main/docs/ARCHITECTURE.md)
- [Roadmap](https://github.com/Ink01101011/octopick/blob/main/docs/ROADMAP.md)
- [Measurements](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md)
- [Contributing](https://github.com/Ink01101011/octopick/blob/main/CONTRIBUTING.md)
- [Security](https://github.com/Ink01101011/octopick/blob/main/SECURITY.md)

MIT.
