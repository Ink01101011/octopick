"""One engine, many ways to find: retrieval inside a program, without a dependency.

The engine is generated from the TypeScript source of Octopick. This module gives it Python names and takes tuples
where the engine takes lists; it decides nothing. A wrong argument raises `TypeError` before anything changes.
"""

from __future__ import annotations

from collections.abc import Sequence

from . import _generated
from ._border import document as _document
from ._border import flat as _flat
from ._border import nested as _nested
from ._border import options as _options
from ._types import (
    Backends,
    DocumentInput,
    Hit,
    PostingEntry,
    Projection,
    R,
    Route,
    Routed,
    RouteRequest,
    Run,
    Term,
    WalkLimits,
    Walked,
)

__all__ = [
    "Backends", "DeltaIndex", "DocumentInput", "Hit", "PostingEntry", "PostingTable", "Projection", "Route", "RouteRequest",
    "Routed", "RowTable", "Run", "Term", "WalkLimits", "Walked", "project_runs", "route",
]


def project_runs(runs: Sequence[Run], row_count: int, max_share: float = 0.3) -> Projection | None:
    """Keep only the rows that a query can touch.

    None = damaged input, or more than floor(row_count * max_share) distinct rows, or than 2**24: use the dense path.
    Never "no hit"; no matching row is {"ids": [], "runs": [[], ...]}. Document frequency, row count and average length
    of the whole corpus stay the caller's: they must not be taken from the projection.
    """
    return _generated.project_runs(_nested(runs), row_count, max_share)


def route(request: RouteRequest, backends: Backends[R]) -> Routed[R]:
    """Ask the backend of `request["kind"]` and say which one answered.

    A route without a backend raises an `Exception` that is no `TypeError`: it is unsupported, not a "no hit". Only a
    semantic request with "fallback": "lexical" may go elsewhere, and only when there is no semantic backend.
    What a backend raises passes through.
    """
    return _generated.route(_flat(request), _flat(backends))


class RowTable:
    """Stable rows: an id keeps its row until it is deleted; the row of a deleted id is used again, lowest first."""

    __slots__ = ("_table",)

    def __init__(self) -> None:
        self._table = _generated.RowTable()

    @classmethod
    def from_(cls, ids: Sequence[str | None]) -> RowTable | None:
        """ids[row]; None = free row. The answer None: an id twice, or not a non-empty string."""
        made = getattr(_generated.RowTable, "from")(_flat(ids))
        if made is None:
            return None
        table = cls.__new__(cls)
        table._table = made
        return table

    @property
    def size(self) -> int:
        """Ids held."""
        return self._table.size

    @property
    def row_count(self) -> int:
        """Rows, free ones included."""
        return self._table.rowCount

    def row(self, id: str) -> int:
        """-1 = absent."""
        return self._table.row(id)

    def id(self, row: int) -> str | None:
        """None = free or never used."""
        return self._table.id(row)

    def add(self, id: str) -> int:
        """The row it has or gets."""
        return self._table.add(id)

    def delete(self, id: str) -> int:
        """The row it had, -1 = absent."""
        return self._table.delete(id)

    def entries(self) -> list[str | None]:
        """Input of `from_`."""
        return self._table.entries()


class PostingTable:
    """Postings that change with one document: one shard, or a whole index. Weights are ints > 0."""

    __slots__ = ("_table",)

    def __init__(self) -> None:
        self._table = _generated.PostingTable()

    @classmethod
    def from_(cls, entries: Sequence[PostingEntry]) -> PostingTable | None:
        """None = damaged stored data, never an empty table."""
        if isinstance(entries, (list, tuple)):
            entries = [_nested(entry) for entry in entries]
        made = getattr(_generated.PostingTable, "from")(entries)
        if made is None:
            return None
        table = cls.__new__(cls)
        table._table = made
        return table

    def runs(self, term: str) -> list[int]:
        """[] = absent."""
        return self._table.runs(term)

    def df(self, term: str) -> int:
        """Rows that hold the term."""
        return self._table.df(term)

    def change(self, row: int, before: Sequence[str], after: Sequence[Term]) -> list[str]:
        """Replace the row's part. `before`: the terms it had; `after`: what it has now.

        Terms whose run really changed, sorted.
        """
        return self._table.change(row, _flat(before), _nested(after))

    def entries(self) -> list[list[object]]:
        """[term, run] by term; equal to a rebuild from the same rows, value for value."""
        return self._table.entries()


class DeltaIndex:
    """Documents under stable string ids, with postings and references that change with one document.

    The caller decides how text becomes terms, and stores the documents. A refused call changes nothing.
    """

    __slots__ = ("_index",)

    def __init__(self) -> None:
        self._index = _generated.DeltaIndex()

    @property
    def size(self) -> int:
        """Documents held."""
        return self._index.size

    @property
    def total_length(self) -> int:
        """Sum of all weights."""
        return self._index.totalLength

    def has(self, id: str) -> bool:
        return self._index.has(id)

    def df(self, term: str) -> int:
        """Documents that hold the term."""
        return self._index.df(term)

    def upsert(self, document: DocumentInput) -> bool:
        """Add a document, or replace the one with the same id. True = the id was there before."""
        return self._index.upsert(_document(document))

    def delete(self, id: str) -> bool:
        """False = the id was not there."""
        return self._index.delete(id)

    def related(self, ref: str) -> list[str]:
        """Ids that name `ref`, sorted by UTF-16 code units."""
        return self._index.related(ref)

    def walk(self, start: str, limits: WalkLimits) -> Walked:
        """Breadth first: ids naming `start`, then ids naming those ids. Each once; cycles end; limits are required."""
        return self._index.walk(start, _options(limits))

    def lexical(self, terms: Sequence[str], k: int = 10) -> list[Hit]:
        """BM25 over the documents that hold a term; the best `k`, ties by id. A repeated term counts once."""
        return self._index.lexical(_flat(terms), k)
