"""The shapes of what goes in and comes out: plain dicts and lists."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Generic, Literal, NotRequired, TypedDict, TypeVar

R = TypeVar("R")

Run = Sequence[float]
"""Flat triples [first_row, row_count, weight, ...]: rows ascending, no overlap, row_count >= 1, weight finite and >= 0."""

PostingEntry = Sequence[object]
"""A term and its run of rows: ["cat", [0, 2, 1]]."""

Term = Sequence[object]
"""A term and its weight, an int > 0: ("cat", 2)."""

Route = Literal["exact", "lexical", "related", "semantic"]


class Projection(TypedDict):
    ids: list[int]
    """Original rows with a weight above 0 in at least one run, ascending."""
    runs: list[list[float]]
    """One per input run, same order; rows are positions in `ids`. Weight-0 parts are left out."""


class DocumentInput(TypedDict):
    id: str
    terms: Sequence[Term]
    refs: NotRequired[Sequence[str]]


class Hit(TypedDict):
    id: str
    score: float


class WalkLimits(TypedDict):
    max_depth: int
    max_nodes: int


class Walked(TypedDict):
    ids: list[str]
    truncated: bool


class RouteRequest(TypedDict):
    kind: Route
    query: str
    k: NotRequired[int]
    fallback: NotRequired[Literal["lexical"]]


class Backends(TypedDict, Generic[R], total=False):
    exact: Callable[[RouteRequest], R]
    lexical: Callable[[RouteRequest], R]
    related: Callable[[RouteRequest], R]
    semantic: Callable[[RouteRequest], R]


class Routed(TypedDict, Generic[R]):
    route: Route
    value: R
