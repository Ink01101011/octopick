#!/usr/bin/env bash
# Build the wheel and the sdist of the Python package without network, check what they hold, install the wheel into an
# empty environment of each supported Python, and there run the shared fixtures and a type checked consumer.
# Needs a Python with setuptools 77 or later ($OCTOPICK_BUILD_PYTHON, else the first one on PATH) and `pyright` on PATH.
# Runs in a git checkout and refuses untracked files under python/src.
# With a folder, the two files are copied there once everything has passed. Exit 0 = everything passed, 1 = something
# failed or a tool is missing, 64 = wrong usage.
set -euo pipefail
umask 022

[ $# -le 1 ] || { echo 'usage: wheel.sh [folder]' >&2; exit 64; }
case "${1:-}" in -*) echo 'usage: wheel.sh [folder]' >&2; exit 64 ;; esac
die() { echo "wheel: $*" >&2; exit 1; }

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)

# The files are built from the working tree: one that git does not track, ignored or not, would go into them unseen.
UNTRACKED=$(git -C "$ROOT" ls-files --others -- python/src) || die 'git cannot say which files under python/src are tracked'
UNTRACKED=$(printf '%s\n' "$UNTRACKED" | sed -e '/__pycache__\//d' -e '/^$/d')
[ -z "$UNTRACKED" ] || die "untracked files under python/src, add them to git or remove them:
$UNTRACKED"
VERSIONS='3.11 3.12 3.13 3.14'

BUILD=
for candidate in ${OCTOPICK_BUILD_PYTHON:-python3 python3.14 python3.13 python3.12 python3.11}; do
  command -v "$candidate" > /dev/null || continue
  if "$candidate" -I -c 'import sys, setuptools
sys.exit(not (sys.version_info >= (3, 11) and int(setuptools.__version__.split(".")[0]) >= 77))' 2> /dev/null; then
    BUILD=$(command -v "$candidate")
    break
  fi
done
[ -n "$BUILD" ] || die 'no Python 3.11 or later with setuptools 77 or later: set OCTOPICK_BUILD_PYTHON'
command -v pyright > /dev/null || die 'no pyright on PATH: the consumer cannot be type checked'

TMP=$(mktemp -d "${TMPDIR:-/tmp}/octopick-wheel.XXXXXX")
trap 'rm -rf "$TMP"' EXIT
TMP=$(cd "$TMP" && pwd -P)
case "$TMP/" in "$ROOT"/*) die 'the temporary directory is inside the repository' ;; esac
REAL_HOME=${HOME:-}
# No user configuration and no index: nothing can be downloaded.
export HOME="$TMP/home" PIP_NO_INDEX=1 PIP_CONFIG_FILE=/dev/null PIP_DISABLE_PIP_VERSION_CHECK=1
# 1980-01-01, the first date a zip file can hold: the files carry no build date.
export SOURCE_DATE_EPOCH=315532800
unset PYTHONPATH PYTHONHOME
mkdir -p "$HOME"
echo "wheel: building with $("$BUILD" -I -c 'import sys, setuptools; print("Python", sys.version.split()[0], "and setuptools", setuptools.__version__)')"

# The version of package.json in Python's spelling.
VERSION=$("$BUILD" -I - "$ROOT" <<'PY'
import json, re, sys, tomllib
from pathlib import Path

root = Path(sys.argv[1])
node = json.loads((root / "package.json").read_text(encoding="utf-8"))["version"]
match = re.fullmatch(r"(\d+\.\d+\.\d+)(?:-(alpha|beta|rc)\.(\d+))?", node)
if not match:
    sys.exit(f"wheel: package.json version {node!r} has no Python spelling here")
base, stage, number = match.groups()
wanted = base + ("" if stage is None else {"alpha": "a", "beta": "b", "rc": "rc"}[stage] + number)
with open(root / "python/pyproject.toml", "rb") as file:
    found = tomllib.load(file)["project"]["version"]
if found != wanted:
    sys.exit(f"wheel: python/pyproject.toml says {found}, package.json says {node} (= {wanted})")
print(wanted)
PY
)

# What a build sees: the Python package and the two licence files of the root, with fixed modes.
stage() {
  mkdir -p "$1/src"
  cp "$ROOT/python/pyproject.toml" "$ROOT/python/README.md" "$ROOT/LICENSE" "$ROOT/THIRD_PARTY_NOTICES.txt" "$1/"
  (cd "$ROOT/python/src" && find octopick -type f ! -path '*/__pycache__/*' | LC_ALL=C sort) > "$TMP/sources"
  while IFS= read -r file; do
    mkdir -p "$1/src/$(dirname "$file")"
    cp "$ROOT/python/src/$file" "$1/src/$file"
  done < "$TMP/sources"
  find "$1" -type f -exec chmod 644 {} +
}

# backend <folder of the sources> <wheel|sdist> <output folder>
backend() {
  mkdir -p "$3"
  (cd "$1" && "$BUILD" -I -c 'import sys
from setuptools import build_meta
getattr(build_meta, "build_" + sys.argv[1])(sys.argv[2])' "$2" "$3") > "$TMP/build.log" 2>&1 || {
    cat "$TMP/build.log" >&2
    die "the $2 was not built"
  }
}

# The tar of setuptools holds the time, the owner and the user name of the build: write it again without them.
normalise() {
  "$BUILD" -I - "$1" <<'PY'
import gzip, io, os, sys, tarfile

path = sys.argv[1]
epoch = int(os.environ["SOURCE_DATE_EPOCH"])
with tarfile.open(path, "r:gz") as old:
    members = [(m, old.extractfile(m).read() if m.isfile() else None) for m in old.getmembers()]
raw = io.BytesIO()
with tarfile.open(fileobj=raw, mode="w", format=tarfile.GNU_FORMAT) as new:
    for member, data in sorted(members, key=lambda pair: pair[0].name):
        member.mtime, member.uid, member.gid, member.uname, member.gname = epoch, 0, 0, "", ""
        member.mode = 0o755 if member.isdir() else 0o644
        member.pax_headers = {}
        new.addfile(member, None if data is None else io.BytesIO(data))
with open(path, "wb") as file, gzip.GzipFile(filename="", mode="wb", fileobj=file, mtime=0) as packed:
    packed.write(raw.getvalue())
PY
}

# build <name>: a fresh copy of the sources in its own folder, then both files.
build() {
  stage "$TMP/$1/source"
  backend "$TMP/$1/source" sdist "$TMP/$1/dist"
  stage "$TMP/$1/again"
  backend "$TMP/$1/again" wheel "$TMP/$1/dist"
  normalise "$TMP/$1"/dist/*.tar.gz
}

build first
# Another second on the clock, another folder, other file times.
sleep 2
build second
WHEEL=$(ls "$TMP"/first/dist/*.whl)
SDIST=$(ls "$TMP"/first/dist/*.tar.gz)
cmp "$WHEEL" "$TMP/second/dist/${WHEEL##*/}" || die 'two builds give different wheels'
cmp "$SDIST" "$TMP/second/dist/${SDIST##*/}" || die 'two builds give different sdists'
echo 'wheel: two builds give the same bytes (wheel and sdist)'

mkdir "$TMP/unpacked"
"$BUILD" -I -c 'import sys, tarfile
tarfile.open(sys.argv[1]).extractall(sys.argv[2], filter="data")' "$SDIST" "$TMP/unpacked"
backend "$TMP/unpacked/octopick-$VERSION" wheel "$TMP/from-sdist"
cmp "$WHEEL" "$TMP/from-sdist/${WHEEL##*/}" || die 'the sdist builds another wheel'
echo 'wheel: the sdist builds the same wheel'

"$BUILD" -I - "$ROOT" "$WHEEL" "$SDIST" "$VERSION" "$TMP" "$REAL_HOME" <<'PY'
import email, hashlib, re, sys, tarfile, zipfile
from pathlib import Path

root, wheel, sdist, version, tmp, home = sys.argv[1:]
root = Path(root)


def check(ok, what):
    if not ok:
        sys.exit("wheel: " + what)


with zipfile.ZipFile(wheel) as archive:
    infos = archive.infolist()
    files = {info.filename: archive.read(info) for info in infos}
with tarfile.open(sdist) as archive:
    packed = {m.name: archive.extractfile(m).read() for m in archive.getmembers() if m.isfile()}

source = root / "python/src"
package = {p.relative_to(source).as_posix(): p.read_bytes() for p in source.glob("octopick/**/*")
           if p.is_file() and "__pycache__" not in p.parts}
info_dir = f"octopick-{version}.dist-info/"
licences = {info_dir + "licenses/" + name: (root / name).read_bytes() for name in ("LICENSE", "THIRD_PARTY_NOTICES.txt")}
wanted = set(package) | set(licences) | {info_dir + name for name in ("METADATA", "WHEEL", "RECORD", "top_level.txt")}
check(set(files) == wanted, f"files in the wheel: more {sorted(set(files) - wanted)}, less {sorted(wanted - set(files))}")
for name, data in {**package, **licences}.items():
    check(files[name] == data, "the wheel holds other bytes for " + name)
check("octopick/py.typed" in files, "no py.typed")

metadata = email.message_from_bytes(files[info_dir + "METADATA"])
check(metadata["Name"] == "octopick", "name " + str(metadata["Name"]))
check(metadata["Version"] == version, "version " + str(metadata["Version"]))
check(metadata.get_all("Requires-Dist") is None, f"Requires-Dist: {metadata.get_all('Requires-Dist')}")
check(metadata.get_all("License-File") == ["LICENSE", "THIRD_PARTY_NOTICES.txt"], "licence files in METADATA")

# Every copyright line of the generated runtime is in the notices.
notices = (root / "THIRD_PARTY_NOTICES.txt").read_text(encoding="utf-8")
for name, data in package.items():
    for line in data.decode("utf-8").splitlines():
        if re.match(r"# Copyright ", line):
            check(line[2:] in notices, f"THIRD_PARTY_NOTICES.txt has no '{line[2:]}' ({name})")

local = re.compile(rb"(?<![\w.])/(Users|home|private|var/folders|tmp)/|[A-Za-z]:\\{1,2}(Users|home)|file://")
here = [text.encode() for text in (str(root), tmp, home) if len(text) > 1]
for label, held in (("wheel", files), ("sdist", packed)):
    for name, data in held.items():
        found = local.search(data)
        # The URL code of the runtime names the scheme "file://" itself.
        if found and found.group() == b"file://" and "/_generated/" in name:
            found = next((m for m in local.finditer(data) if m.group() != b"file://"), None)
        check(found is None and not any(text in data for text in here), f"a local path in {name} of the {label}")

size, unpacked = Path(wheel).stat().st_size, sum(info.file_size for info in infos)
for path in (wheel, sdist):
    data = Path(path).read_bytes()
    print(f"wheel: {Path(path).name}: {len(data)} B, sha256 {hashlib.sha256(data).hexdigest()}")
print(f"wheel: {len(infos)} files, {size} B packed, {unpacked} B unpacked")
for info in sorted(infos, key=lambda info: info.filename):
    print(f"  {info.file_size:>7}  {info.compress_size:>6}  {info.filename}")
PY

mkdir -p "$TMP/check/python" "$TMP/check/fixtures"
cp -R "$ROOT/python/tests" "$TMP/check/python/"
cp -R "$ROOT/fixtures/." "$TMP/check/fixtures/"
cp "$ROOT/consumer/app.py" "$TMP/check/"
find "$TMP/check" -name __pycache__ -prune -exec rm -rf {} +
printf '%s\n' '{"include": ["app.py"], "typeCheckingMode": "strict", "enableTypeIgnoreComments": true,' \
  ' "reportUnnecessaryTypeIgnoreComment": "error"}' > "$TMP/check/pyrightconfig.json"

RAN=0
for version in $VERSIONS; do
  if ! command -v "python$version" > /dev/null || ! "python$version" -I -c '' 2> /dev/null; then
    echo "wheel: Python $version: not run (not on this machine)"
    continue
  fi
  ENV="$TMP/env$version"
  "python$version" -I -m venv "$ENV"
  "$ENV/bin/python" -I -m pip list --format=freeze 2> /dev/null | LC_ALL=C sort > "$TMP/before"
  # No --no-deps: a dependency could not be found, and the install would fail.
  "$ENV/bin/python" -I -m pip install --quiet --no-index --no-cache-dir "$WHEEL"
  "$ENV/bin/python" -I -m pip list --format=freeze 2> /dev/null | LC_ALL=C sort > "$TMP/after"
  [ "$(LC_ALL=C comm -13 "$TMP/before" "$TMP/after")" = "octopick==$VERSION" ] || die "Python $version: more than the package was installed"
  (
    cd "$TMP/check"
    "$ENV/bin/python" -I -B -c 'import sys, octopick
sys.exit(not octopick.__file__.startswith(sys.prefix + "/"))' || die 'the tests would not use the installed package'
    "$ENV/bin/python" -I -B -m unittest discover -s python/tests > "$TMP/tests.log" 2>&1 || { cat "$TMP/tests.log" >&2; die "Python $version: the fixtures failed"; }
    "$ENV/bin/python" -I -B app.py
    pyright --project pyrightconfig.json --pythonpath "$ENV/bin/python" --pythonversion "$version" > "$TMP/types.log" 2>&1 ||
      { cat "$TMP/types.log" >&2; die "Python $version: the consumer does not type check"; }
  )
  echo "wheel: Python $("$ENV/bin/python" -I -c 'import platform; print(platform.python_version())'): installed alone," \
    "$(sed -n 's/^Ran \([0-9]* tests\).*/\1/p' "$TMP/tests.log") passed, consumer passed, $(tail -n 1 "$TMP/types.log")"
  RAN=$((RAN + 1))
done
[ "$RAN" -gt 0 ] || die 'no supported Python was found'
[ "$(uname -s)" = Linux ] || echo 'wheel: Linux: not run'

if [ $# = 1 ]; then
  mkdir -p "$1"
  cp "$WHEEL" "$SDIST" "$1/"
  echo "wheel: kept in $1"
fi
echo "wheel: passed ($RAN Python versions)"
