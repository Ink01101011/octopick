"""Tuples become lists and option names become those of the TypeScript source. Everything else passes as it is."""

from __future__ import annotations

from typing import Any

_NAMES = {"max_depth": "maxDepth", "max_nodes": "maxNodes", "max_file_bytes": "maxFileBytes", "max_files": "maxFiles"}


def flat(value: Any) -> Any:
    return list(value) if isinstance(value, tuple) else value


def nested(value: Any) -> Any:
    """A sequence of sequences."""
    return [flat(item) for item in value] if isinstance(value, (list, tuple)) else value


def options(value: Any) -> Any:
    return {_NAMES.get(name, name): flat(item) for name, item in value.items()} if isinstance(value, dict) else flat(value)


def document(value: Any) -> Any:
    if not isinstance(value, dict):
        return flat(value)
    return {name: nested(item) if name == "terms" else flat(item) for name, item in value.items()}
