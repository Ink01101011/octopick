"""A small consumer of the installed wheel, run and type checked in strict mode by scripts/wheel.sh."""

from octopick import DeltaIndex, Hit, PostingTable, Projection, Routed, RowTable, project_runs, route
from octopick.files import FileChange, FileIndex, node_file_host

index = DeltaIndex()
index.upsert({"id": "a.md", "terms": [("memory", 2)], "refs": ["docs"]})
index.upsert({"id": "b.md", "terms": [("memory", 1), ("search", 1)]})
routed: Routed[list[Hit]] = route(
    {"kind": "lexical", "query": "search"}, {"lexical": lambda r: index.lexical([r["query"]])}
)
assert [hit["id"] for hit in routed["value"]] == ["b.md"]
assert index.related("docs") == ["a.md"]
assert index.walk("docs", {"max_depth": 1, "max_nodes": 10}) == {"ids": ["a.md"], "truncated": False}

projection: Projection | None = project_runs([(3, 1, 2)], 10)
assert projection == {"ids": [3], "runs": [[0, 1, 2]]}

rows = RowTable()
postings = PostingTable()
row: int = rows.add("a.md")
assert postings.change(row, [], [("memory", 2)]) == ["memory"]


def files_of(root: str) -> FileChange:
    """Type checked, not called: the file index reads the disk."""
    files = FileIndex(node_file_host(), {"root": root, "extensions": [".md"]}, lambda path, text: {"terms": []})
    return files.refresh()


def refused() -> None:
    """Not called. The type check fails if this line is accepted: the types of the package would not be read."""
    index.upsert({"id": 1, "terms": []})  # pyright: ignore[reportArgumentType]


print("wheel: consumer passed")
