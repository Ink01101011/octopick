<p align="center"><img src="https://raw.githubusercontent.com/Ink01101011/octopick/main/docs/img/logo.png" alt="Octopick: a sleek purple octopus with narrow glowing eyes holds up the one page it picked." width="180"></p>

# Octopick

**Search inside your own program: add, change or delete one document without building the index again.**

A small retrieval engine for Node and Python with no runtime dependency. It keeps documents under stable ids, ranks
them by terms (BM25), follows the references between them, and sends each request to the kind of search you name:
exact, lexical, related or semantic. It opens no network connection and holds no model. It reads files only when you use the file
index with a file host; you supply the tokenizing, the storage and, if you want one, a semantic provider.

[Install](#install) · [Examples](#one-example-per-kind-of-search) · [Limits](#limits-of-the-file-index) ·
[Measurements](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md) ·
[Changelog](https://github.com/Ink01101011/octopick/blob/main/CHANGELOG.md) ·
[Security](https://github.com/Ink01101011/octopick/blob/main/SECURITY.md)

<img src="https://raw.githubusercontent.com/Ink01101011/octopick/main/docs/img/how-it-works.png" alt="How Octopick works. Your documents go in as terms and references; you add, change or delete one at a time. Your program names the kind of search: exact, this very id; lexical, ranked by terms; related, along references; or semantic, with a provider you bring. The ids that match come out, with scores when they are ranked." width="100%">

Documents go in one change at a time, your program names the kind of search, and the ids that match come out. Three kinds are
built in; the fourth, semantic, needs a provider that you bring.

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

`route` calls the backend of `request.kind` and says which one answered. A kind without a backend throws an error that
is no `TypeError`, with the message `unsupported route: <kind>`: that is "unsupported", not "nothing found". What a
backend throws reaches you unchanged. Backends are own properties of the object you pass, and are called without
`this`: the methods of a class instance are not seen.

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

Ties are ordered by id, by UTF-16 code units, in both languages. Node and Python give the same scores, to the last bit, on one machine. Between processors or system libraries the last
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
used when you ask for it and there is no `semantic` backend (an own property, as above); it receives only `kind`,
`query`, `k` and `fallback`. An error from a provider is not replaced by it.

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

## The file index

`new FileIndex(host, options, analyse)` makes the files under one folder searchable. Your `analyse` turns a text into
terms, each at most once; it is also called with the path `""` for a query. Call `refresh()` before `search`, or the
answer is empty. `extensions` tell case apart: `".md"` leaves out `NOTES.MD`.

With these two files:

```sh
mkdir docs
echo "memory and search" > docs/guide.md
echo "memory food food food" > docs/notes.md
```

```ts
import { FileIndex } from "octopick/files";
import { nodeFileHost } from "octopick/node";

function analyse(path: string, text: string): { terms: [string, number][] } {
  const counts = new Map<string, number>();
  for (const word of text.toLowerCase().split(/\W+/)) {
    if (word !== "") counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return { terms: [...counts] };
}

const index = new FileIndex(nodeFileHost(), { root: "docs", extensions: [".md"] }, analyse);
console.log(JSON.stringify(index.refresh().added));
console.log(index.search({ kind: "lexical", query: "memory" }).value.map(hit => hit.id).join("\n"));
```

```text
["guide.md","notes.md"]
guide.md
notes.md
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
  any other file. A 1.x may add names to this list.
- The `identity` that a file host gives is opaque: compare it, do not parse it.
- `ignore` compares names exactly, also on a disk that does not tell case or the composed and decomposed form of a letter
  apart: write them as a listing of the folder gives them.
- `skipped` names only what its folder still lists at the end of the refresh. A folder that was replaced meanwhile is
  named `outside`, without its entries. When a folder is swapped for a link and back within one tick of a coarse clock,
  names (never text) from the other folder can still reach `skipped`.
- `maxFiles` bounds the files that are held, not the entries that are looked at, and each look costs more the deeper the
  folder: a tree with very many entries, or very deep, takes long.
- On Linux, `nodeFileHost` needs `/proc`; without it no file is read and each is reported `unreadable`.

## Stable rows and postings

For a storage of your own: `RowTable` gives each id a row that it keeps, and `PostingTable` holds the rows of each term.
`change(row, before, after)` takes the terms that the row had, then the terms and weights that it has now.

```ts
import { PostingTable, RowTable } from "octopick";

const rows = new RowTable();
const postings = new PostingTable();
postings.change(rows.add("guide.md"), [], [["memory", 2], ["search", 1]]);
postings.change(rows.add("notes.md"), [], [["memory", 1]]);

const stored = JSON.stringify({ rows: rows.entries(), postings: postings.entries() });
console.log(stored);

const data = JSON.parse(stored) as { rows: (string | null)[]; postings: [string, number[]][] };
const readRows = RowTable.from(data.rows);
const readPostings = PostingTable.from(data.postings);
if (readRows === null || readPostings === null) throw new Error("damaged");
console.log(readRows.id(0), JSON.stringify(readPostings.runs("memory")));
```

```text
{"rows":["guide.md","notes.md"],"postings":[["memory",[0,1,2,1,1,1]],["search",[0,1,1]]]}
guide.md [0,1,2,1,1,1]
```

What `entries()` returns can be stored as JSON. Every later 1.x reads it with `from` (`from_` in Python), whichever of the
two languages wrote it. `from` answers `null` (`None`) for a shape it does not know. It cannot tell that entries are
missing: keep your own version mark and checksum beside the data.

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

Covered:

- The names that `octopick`, `octopick/files` and `octopick/node` export, and the names in `__all__` of the Python
  modules `octopick` and `octopick.files`, with what they accept and what they answer. Options count in the spelling of
  the documentation; an unknown option is ignored.
- A wrong argument throws `TypeError`, whose text may change. `projectRuns` and `from` answer `null` instead.
- The [stored form](#stable-rows-and-postings) of `RowTable` and `PostingTable`.

A 1.x may:

- add fields to an answer, optional fields to an argument, and values to `SkipReason`, `FileKind` and `Route`;
- change score values (the changelog says so when it happens) and the default `maxShare` of `projectRuns`;
- drop a Node or Python version that its makers no longer support.

Not promised:

- The last bits of a score across processors or system libraries, and the order of two documents whose scores are that
  close.
- `octopick._generated`, every other Python name that starts with an underscore, and fields that the types mark private.
- A deep import: a file inside the package that is not one of the entry points above.
- Subclassing: the classes are not made for it.

## Development

- [Changelog](https://github.com/Ink01101011/octopick/blob/main/CHANGELOG.md)
- [Architecture](https://github.com/Ink01101011/octopick/blob/main/docs/ARCHITECTURE.md)
- [Roadmap](https://github.com/Ink01101011/octopick/blob/main/docs/ROADMAP.md)
- [Measurements](https://github.com/Ink01101011/octopick/blob/main/benchmarks/README.md)
- [Contributing](https://github.com/Ink01101011/octopick/blob/main/CONTRIBUTING.md)
- [Security](https://github.com/Ink01101011/octopick/blob/main/SECURITY.md)

MIT.
