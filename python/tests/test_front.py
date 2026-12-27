"""What the Python package adds to the generated code: names, tuples, types. And what it must not load."""

import inspect
import subprocess
import sys
import typing
import unittest
from pathlib import Path

import octopick
from octopick import files

PACKAGE = Path(octopick.__file__).resolve().parent


def loaded(code):
    """The modules of the package that a fresh process holds after `code`."""
    show = "import sys; print(' '.join(m for m in sys.modules if m.startswith('octopick')))"
    path = [sys.executable, "-c", f"import sys; sys.path[:0] = {sys.path!r}\n{code}\n{show}"]
    return subprocess.run(path, capture_output=True, text=True, check=True).stdout.split()


class Front(unittest.TestCase):
    def test_every_name_is_there(self):
        for module in (octopick, files):
            for name in module.__all__:
                self.assertTrue(hasattr(module, name), name)

    def test_the_classes_have_every_public_member_of_the_engine(self):
        wanted = {
            "RowTable": {"from_", "size", "row_count", "row", "id", "add", "delete", "entries"},
            "PostingTable": {"from_", "runs", "df", "change", "entries"},
            "DeltaIndex": {"size", "total_length", "has", "df", "upsert", "delete", "related", "walk", "lexical"},
        }
        for name, members in wanted.items():
            self.assertEqual({member for member in vars(getattr(octopick, name)) if member[0] != "_"}, members)
        self.assertEqual({member for member in vars(files.FileIndex) if member[0] != "_"}, {"refresh", "search"})

    def test_type_hints_resolve(self):
        for module in (octopick, files):
            for name in module.__all__:
                value = getattr(module, name)
                if inspect.isfunction(value):
                    self.assertIn("return", typing.get_type_hints(value))
                elif inspect.isclass(value) and typing.is_typeddict(value):
                    self.assertTrue(typing.get_type_hints(value))
                elif inspect.isclass(value):
                    for key, member in vars(value).items():
                        member = getattr(member, "fget", None) or getattr(member, "__func__", member)
                        if inspect.isfunction(member):
                            self.assertIn("return", typing.get_type_hints(member), key)

    def test_arguments_are_not_changed(self):
        run, terms, refs = [0, 2, 1.5], [["cat", 2]], ["one"]
        projected = octopick.project_runs([run], 10)
        projected["runs"][0][0] = 9
        index, postings = octopick.DeltaIndex(), octopick.PostingTable()
        index.upsert({"id": "a", "terms": terms, "refs": refs})
        postings.change(0, [], terms)
        postings.runs("cat").append(7)
        self.assertEqual((run, terms, refs, postings.runs("cat")), ([0, 2, 1.5], [["cat", 2]], ["one"], [0, 1, 2]))

    def test_a_subclass_comes_out_of_from_(self):
        class Mine(octopick.RowTable):
            pass

        self.assertIs(type(Mine.from_(["a"])), Mine)

    def test_errors_are_python_errors(self):
        with self.assertRaises(TypeError):
            octopick.DeltaIndex().has(1)
        with self.assertRaisesRegex(Exception, "^unsupported route: exact$") as caught:
            octopick.route({"kind": "exact", "query": "x"}, {})
        self.assertNotIsInstance(caught.exception, TypeError)

    def test_a_host_may_answer_tuples(self):
        stat = {"kind": "dir", "size": 0, "mtime": "1", "identity": "1:1"}
        note = {"kind": "file", "size": 3, "mtime": "1", "identity": "1:2"}
        host = {
            "list": lambda path: ("a.md",), "stat": lambda path: note if path.endswith(".md") else stat,
            "realpath": lambda path: path, "read": lambda path, expect, most: "cat",
        }
        index = files.FileIndex(host, {"root": "/r", "extensions": (".md",)}, lambda path, text: {"terms": ((text, 1),)})
        self.assertEqual(index.refresh()["added"], ["a.md"])
        self.assertEqual([hit["id"] for hit in index.search({"kind": "lexical", "query": "cat"})["value"]], ["a.md"])

    def test_the_core_loads_nothing_of_files(self):
        modules = loaded("import octopick")
        self.assertIn("octopick._generated.delta", modules)
        for name in ("octopick.files", "octopick._generated.files", "octopick._generated.node", "octopick._generated._adapters"):
            self.assertNotIn(name, modules)

    def test_the_fixtures_never_load_the_inspector(self):
        # The one part of the runtime with a known fault between threads. What the fixtures answer is checked by their own test.
        tests = str(Path(__file__).resolve().parent)
        code = f"sys.path.insert(0, {tests!r})\nimport unittest, test_fixtures\nassert unittest.TextTestRunner().run(unittest.defaultTestLoader.loadTestsFromModule(test_fixtures)).testsRun > 8"
        self.assertNotIn("octopick._generated._inspect", loaded(code))

    def test_generated_files_say_so_in_their_first_line(self):
        found = sorted((PACKAGE / "_generated").glob("*"))
        found = [path for path in found if path.name != "__pycache__"]
        self.assertGreater(len(found), 8)
        for path in found:
            first = path.read_text(encoding="utf-8").splitlines()[0]
            self.assertTrue(first.startswith("# Generated by crabpot ") and "DO NOT EDIT" in first, path.name)


if __name__ == "__main__":
    unittest.main()
