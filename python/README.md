# Octopick for Python

A small retrieval engine that you embed in your own program: documents under stable ids, ranked by terms (BM25), with
the references between them, and a file index on top. The package has no dependency. Python 3.11 or later.

```sh
pip install octopick
```

It is generated from the TypeScript source of Octopick, which carries its own copy of the runtime it needs, and it
gives the same answers as the npm package on the shared fixtures. Scores are equal to the last bit on one machine;
between processors or system libraries the last bits can differ, and with them the order of two documents whose scores
are that close. The npm package and the source are at <https://github.com/Ink01101011/octopick>; what changed is in the
[changelog](https://github.com/Ink01101011/octopick/blob/main/CHANGELOG.md).

```python
from octopick import DeltaIndex, route

index = DeltaIndex()
index.upsert({"id": "guide.md", "terms": [("memory", 2), ("search", 1)]})
found = route({"kind": "lexical", "query": "memory", "k": 3}, {"lexical": lambda r: index.lexical([r["query"]], r["k"])})
print([hit["id"] for hit in found["value"]])
```

```text
['guide.md']
```

Names are Python's (`project_runs`, `total_length`, `max_depth`), requests and answers are plain dicts and lists, and
a tuple is accepted where a list is expected. `RowTable.from_` and `PostingTable.from_` rebuild a stored table.

The file index is `octopick.files`:

```python
from octopick.files import FileIndex, node_file_host

index = FileIndex(node_file_host(), {"root": ".", "extensions": [".md"]}, lambda path, text: {"terms": [(path, 1)]})
index.refresh()
```

## Limits of the file index

- `refresh` reads a file again when its kind, size, modification time or identity changes; with `node_file_host` the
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
- `max_files` bounds the files that are held, not the entries that are looked at, and each look costs more the deeper the
  folder: a tree with very many entries, or very deep, takes long.
- On Linux, `node_file_host` needs `/proc`; without it no file is read and each is reported `unreadable`.

## Versions

Versions follow semantic versioning; the npm and the PyPI package of one release have the same number. What is covered
and what is not: [Versions](https://github.com/Ink01101011/octopick/blob/main/README.md#versions).

## Build

`scripts/wheel.sh [folder]` in the repository builds the wheel and the source archive without network, installs the
wheel into empty environments, runs the shared fixtures and a type check of a small consumer, and with a folder keeps
the two files there. It needs a Python with setuptools 77 or later and `pyright` on `PATH`. It has been run on macOS
only; **Linux is not checked**.

The licences of the runtime inside the package are in `THIRD_PARTY_NOTICES.txt`.
