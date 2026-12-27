"""The files under one root, searchable by path, terms and references. `octopick.files` is the only part that knows files."""

from __future__ import annotations

from collections.abc import Callable, Sequence
from typing import Any, Literal, NotRequired, TypedDict

from ._border import document as _document
from ._border import flat as _flat
from ._border import options as _options
from ._generated import files as _files
from ._generated import node as _node
from ._types import Hit, Routed, RouteRequest, Term

__all__ = [
    "Analyse", "Analysed", "FileChange", "FileHost", "FileIndex", "FileKind", "FileOptions", "FileStat", "SkipReason",
    "node_file_host",
]

FileKind = Literal["file", "dir", "link", "other"]
SkipReason = Literal["ignored", "secret", "link", "outside", "too-large", "unreadable", "limit"]


class FileStat(TypedDict):
    kind: FileKind
    size: int
    mtime: str
    """Nanoseconds as text."""
    identity: str
    """What else tells one state from another, compared as a whole; `node_file_host` gives device:inode:ctime, and more for
    a file that changed less than two seconds ago."""


class FileHost(TypedDict):
    """All that the index knows of a file system: a dict of four functions."""

    list: Callable[[str], Sequence[str] | None]
    """Names; None = cannot be listed."""
    stat: Callable[[str], FileStat | None]
    """Of the link itself; None = nothing there, or a file that cannot be read."""
    realpath: Callable[[str], str | None]
    read: Callable[[str, FileStat, int], str | None]
    """(path, expect, max_bytes). Opened without following a link; None when it is not the file of `expect` any more."""


class FileOptions(TypedDict):
    root: str
    extensions: Sequence[str]
    """With the dot: [".md", ".py"]."""
    ignore: NotRequired[Sequence[str]]
    """A name, at any depth, or a path from the root with all below it; no glob."""
    max_file_bytes: NotRequired[int]
    """Default 1 MiB."""
    max_files: NotRequired[int]
    """Default 20,000."""


class FileChange(TypedDict):
    """Paths from the root, sorted; "" is the root itself. `changed` means read again: the text may be the same."""

    added: list[str]
    changed: list[str]
    removed: list[str]
    skipped: list[list[str]]
    """[path, SkipReason]. "limit" names the first file left out: nothing after it is looked at."""


class Analysed(TypedDict):
    terms: Sequence[Term]
    refs: NotRequired[Sequence[str]]


Analyse = Callable[[str, str], Analysed]
"""The terms and references of a file: (path, text). A lexical query is analysed too, as the text of a file "" ."""


def node_file_host() -> FileHost:
    """The file system of this process. Every failure answers None.

    `read` takes a path without links (as `realpath` gives it), and decodes UTF-8 with U+FFFD for invalid bytes. On Linux
    it needs /proc.
    """
    return _node.node_file_host()


class FileIndex:
    """The files under one root. No link is followed, and no secret is read.

    The root may be a link: where it leads on the first `refresh` stays the root.
    """

    __slots__ = ("_index",)

    def __init__(self, host: FileHost, options: FileOptions, analyse: Analyse) -> None:
        self._index = _files.FileIndex(_host(host), _options(options), _analyse(analyse))

    def refresh(self) -> FileChange:
        """Bring the index up to date. Reads only files whose stat changed. What `analyse` raises passes through,
        and the next refresh reports the changes of both."""
        return self._index.refresh()

    def search(self, request: RouteRequest) -> Routed[list[Hit]]:
        """exact: the file with this path. lexical: BM25 over the terms of the query, the best `k`, default 10.

        related: the files that name the query as a reference, all of them without `k`. Semantic is unsupported.
        """
        return self._index.search(_flat(request))


def _host(host: Any) -> Any:
    if not isinstance(host, dict) or not callable(host.get("list")):
        return _flat(host)
    names = host["list"]
    return {**host, "list": lambda folder: _flat(names(folder))}


def _analyse(analyse: Any) -> Any:
    return (lambda path, text: _document(analyse(path, text))) if callable(analyse) else analyse
