"""The calls of fixtures/*.json on the Python package: the answers are those of Node. fixtures/README.md has the format.

    PYTHONPATH=python/src python3 -m unittest discover -s python/tests

The recorded scores may come from another machine: they are compared within 1e-12. With OCTOPICK_FIXTURES=<folder>, written by
`node fixtures/generate.mjs <folder>` on this machine, every bit of every number is compared.
"""

import json
import os
import re
import shutil
import struct
import tempfile
import time
import unittest
from pathlib import Path

import octopick
from octopick._generated._crabpot_runtime import _JS_UNDEFINED as UNDEFINED
from octopick.files import FileIndex, node_file_host

FRESH = os.environ.get("OCTOPICK_FIXTURES")
FIXTURES = Path(FRESH) if FRESH else Path(__file__).resolve().parents[2] / "fixtures"
FILES = sorted(FIXTURES.glob("*.json"))
NEAR = 0.0 if FRESH else 1e-12
SPECIAL = {"NaN": float("nan"), "Infinity": float("inf"), "-Infinity": float("-inf"), "-0": -0.0, "undefined": UNDEFINED}
PYTHON_NAMES = {"from": "from_", "rowCount": "row_count", "totalLength": "total_length"}
OPTION_NAMES = {"maxDepth": "max_depth", "maxNodes": "max_nodes", "maxFileBytes": "max_file_bytes", "maxFiles": "max_files"}


class Failure(Exception):
    pass


def echo(request):
    absent = (None, UNDEFINED)
    return [request["kind"], request["query"], *(None if request.get(key) in absent else request[key] for key in ("k", "fallback"))]


def fail(request):
    raise Failure("disk")


class Form:
    """One way to write the arguments in Python: every form gives the same answers."""

    def __init__(self, name, sequence=list, number=lambda value: value, names=None):
        self.name, self.sequence, self.number, self.names = name, sequence, number, names or {}

    def decode(self, value):
        if isinstance(value, list):
            return self.sequence(self.decode(item) for item in value)
        if isinstance(value, dict):
            if "$" in value:
                return SPECIAL[value["$"]]
            if "$backend" in value:
                return {"echo": echo, "fail": fail}[value["$backend"]]
            return {self.names.get(key, key): self.decode(item) for key, item in value.items()}
        return self.number(value) if type(value) is int else value


FORMS = [Form("lists"), Form("tuples and Python names", tuple, names=OPTION_NAMES), Form("floats", number=float)]


def is_same(got, want):
    """Numbers by the bits of their double; lists and dicts in order; no tuple comes out."""
    if type(want) is dict:
        return type(got) is dict and list(got) == list(want) and all((is_score if key == "score" else is_same)(got[key], want[key]) for key in want)
    if type(want) is list:
        return type(got) is list and len(got) == len(want) and all(map(is_same, got, want))
    if type(want) in (int, float):
        return type(got) in (int, float) and (struct.pack(">d", got) == struct.pack(">d", want) or got != got and want != want)
    return type(got) is type(want) and got == want


def is_score(got, want):
    return is_same(got, want) or type(got) is type(want) is float and abs(got - want) <= NEAR * max(abs(got), abs(want))


def error_of(error):
    kind = "Failure" if isinstance(error, Failure) else "TypeError" if isinstance(error, TypeError) else "Error"
    return {"$error": f"{kind}: {error}"}


def analyse(path, text):
    counts, refs = {}, []
    for word in text.split(" "):
        if word.startswith("!"):
            raise Failure(word)
        if word.startswith("@"):
            refs.append(word[1:])
        elif word != "":
            counts[word] = counts.get(word, 0) + 1
    return {"terms": tuple(counts.items()), "refs": tuple(refs)}


class FilesStep:
    """A disk that is a dict: path to kind, size, mtime, identity, names, text, real. Reads are written down."""

    def __init__(self):
        self.held, self.reads, self.index = {}, [], None
        self.host = {
            "list": lambda path: self.held.get(path, {}).get("names"),
            "stat": lambda path: {key: self.held[path][key] for key in ("kind", "size", "mtime", "identity")} if path in self.held else None,
            "realpath": lambda path: self.held.get(path, {}).get("real") or (path if path in self.held else None),
            "read": self.read,
        }

    def read(self, path, expect, max_bytes):
        self.reads.append([path, expect["mtime"], max_bytes])
        return self.held.get(path, {}).get("text")

    def __call__(self, name, args):
        if name == "put":
            for path, node in args[0].items():
                if node is None:
                    self.held.pop(path, None)
                else:
                    self.held[path] = node
            return None
        if name == "reads":
            taken, self.reads = self.reads, []
            return taken
        if name == "new":
            host, options, function = args
            self.index = FileIndex(self.host if host == "disk" else host, options, analyse if function == "analyse" else function)
            return "made"
        return getattr(self.index, name)(*args)


class HostStep:
    """Real files below `folder`. Time and identity are compared with what Python's own `lstat` says."""

    def __init__(self, folder):
        self.folder, self.host = folder, node_file_host()

    def at(self, path):
        return self.folder + "/" + path if path else self.folder

    def __call__(self, name, args):
        path = self.at(args[0])
        if name == "make":
            os.makedirs(os.path.dirname(path), exist_ok=True)
            if args[1] == "link":
                os.symlink(args[2], path)
            else:
                Path(path).write_bytes(bytes.fromhex(args[2]))
            return None
        if name == "list":
            names = self.host["list"](path)
            return None if names is None else sorted(names)
        if name == "realpath":
            real = self.host["realpath"](path)
            return None if real is None else real[len(self.folder) + 1:]
        before = time.time_ns()
        found = self.host["stat"](path)
        after = time.time_ns()
        if name == "read":
            return self.host["read"](path, {**(found or self.host["stat"](self.folder)), **args[2]}, args[1])
        if found is None:
            return None
        real = os.lstat(path)
        # A file is new here, unless this machine stood still: the time of the look and its number follow.
        changed = max(real.st_mtime_ns, real.st_ctime_ns)
        is_old, is_young = after - changed >= 1999e6, before - changed <= 2001e6
        look = "" if found["kind"] != "file" else r"(:\d{13}:\d+)?" if is_old and is_young else r":\d{13}:\d+" if is_young else ""
        identity = f"{real.st_dev}:{real.st_ino}:{real.st_ctime_ns}"
        right = found["mtime"] == str(real.st_mtime_ns) and re.fullmatch(identity + look, found["identity"]) is not None
        return {"kind": found["kind"], "size": found["size"] if found["kind"] == "file" else -1, "form": right}


class CorpusStep:
    def __init__(self):
        self.index, self.rows, self.postings, self.held = octopick.DeltaIndex(), octopick.RowTable(), octopick.PostingTable(), {}

    def __call__(self, name, args):
        if name == "document":
            id, terms, refs = args
            row, before = self.rows.add(id), self.held.get(id, [])
            self.held[id] = [term for term, _ in terms]
            return [self.index.upsert({"id": id, "terms": terms, "refs": refs}), row, self.postings.change(row, before, terms)]
        if name == "project":
            return octopick.project_runs([self.postings.runs(term) for term in args[0]], self.rows.row_count, args[1])
        if name == "entries":
            return [self.rows.entries(), self.postings.entries(), self.index.total_length]
        return getattr(self.index, name)(*args)


class CoreStep:
    def __init__(self, of):
        self.kind = getattr(octopick, of)
        self.it = self.kind()

    def __call__(self, name, args):
        name = PYTHON_NAMES.get(name, name)
        if args is None:
            return getattr(self.it, name)
        if name != "from_":
            return getattr(self.it, name)(*args)
        made = self.kind.from_(*args)
        self.it = self.it if made is None else made
        return None if made is None else "made"


def run(item, form):
    of, folder = item["of"], None
    if of == "projectRuns":
        step = lambda _, args: octopick.project_runs(*args)  # noqa: E731
    elif of == "route":
        step = lambda _, args: octopick.route(*args)  # noqa: E731
    elif of == "corpus":
        step = CorpusStep()
    elif of == "FileIndex":
        step = FilesStep()
    elif of == "nodeFileHost":
        folder = os.path.realpath(tempfile.mkdtemp(prefix="octopick-"))
        step = HostStep(folder)
    else:
        step = CoreStep(of)
    try:
        for number, (name, args, want) in enumerate(item["steps"]):
            try:
                got = step(name, None if args is None else form.decode(args))
            except Exception as error:
                got = error_of(error)
            yield number, name, args, got, FORMS[0].decode(want)
    finally:
        if folder is not None:
            shutil.rmtree(folder)


class Fixtures(unittest.TestCase):
    def check(self, file):
        items = json.loads((FIXTURES / file).read_text(encoding="utf-8"))
        self.assertGreater(len(items), 0)
        for form in FORMS:
            for item in items:
                for number, name, args, got, want in run(item, form):
                    if not is_same(got, want):
                        self.fail(ascii(f"{item['name']}, step {number}, {form.name}: {name} {args}\n  is {got}\n  not {want}"))


    def test_every_file_is_there(self):
        self.assertEqual([path.stem for path in FILES], ["corpora", "documents", "files", "host", "postings", "projection", "route", "rows"])

    def test_only_a_score_has_a_tolerance(self):
        want = [{"id": "a", "score": 0.5}, 0.25]
        self.assertEqual(is_same([{"id": "a", "score": 0.5 + 2**-53}, 0.25], want), not FRESH)
        for other in ([{"id": "a", "score": 0.5 + 1e-11}, 0.25], [{"id": "b", "score": 0.5}, 0.25], [{"id": "a", "score": 0.5}, 0.25 + 2**-54]):
            self.assertFalse(is_same(other, want))


for path in FILES:
    setattr(Fixtures, "test_" + re.sub(r"\W", "_", path.stem), lambda self, file=path.name: self.check(file))


if __name__ == "__main__":
    unittest.main()
