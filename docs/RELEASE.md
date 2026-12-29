# Releasing

For the owner. A release is one version on npm and on PyPI, from the same commit. What goes up is the files that were
tested: build once, check, upload those bytes. The commands below are for 1.0.0; change the number for a later one.
They run in bash or zsh.

You need: Node 20 or later with npm, Python 3.11 or later with setuptools 77 or later, `pyright` and `crabpot` (the
version in `python/host/crabpot.pin`) on `PATH`, `twine` (`python3 -m pip install twine`), `gh`, and an account that may
publish `octopick` on npm and on PyPI.

## Before

1. On GitHub: **Settings → Security** (Advanced Security) → switch on **Private vulnerability reporting**.
   [SECURITY.md](../SECURITY.md) sends reporters there.
2. Merge the release into `main` with a pull request, and wait for its tests. The links of both READMEs point to `main`,
   so `main` must hold the release before anything is published.
3. Check that the version is not taken. Both commands must say that it is not there:

```sh
npm view octopick@1.0.0 version
curl -sS -o /dev/null -w '%{http_code}\n' https://pypi.org/pypi/octopick/1.0.0/json   # 404
```

## Build and check

From a fresh clone of `main`, so that nothing of your working copy goes in:

```sh
git clone https://github.com/Ink01101011/octopick.git octopick-release
cd octopick-release
git log -1 --oneline            # the commit you are releasing
npm ci
npm test
PYTHONPATH=python/src python3 -B -m unittest discover -s python/tests
bash scripts/generate-python.sh --check
bash scripts/consumer.sh
node scripts/check-publish.mjs  # clean tree, release version

OUT=$(mktemp -d)
npm pack --pack-destination "$OUT"
bash scripts/wheel.sh "$OUT"
ls "$OUT"
```

`$OUT` must hold these three files, and nothing else:

```text
octopick-1.0.0.tgz
octopick-1.0.0.tar.gz
octopick-1.0.0-py3-none-any.whl
```

Keep the output of `wheel.sh`: it prints the sha256 of the wheel and of the source archive. Read which Python versions
it ran on. It does not run on Linux unless you run it there.

## Publish

In the same shell, npm first:

```sh
npm publish "$OUT/octopick-1.0.0.tgz"
twine check "$OUT/octopick-1.0.0-py3-none-any.whl" "$OUT/octopick-1.0.0.tar.gz"
twine upload "$OUT/octopick-1.0.0-py3-none-any.whl" "$OUT/octopick-1.0.0.tar.gz"
```

Name the files in full. Publishing a tarball by its path does not run `prepublishOnly`, which is why
`check-publish.mjs` is run above; nothing guards an upload to PyPI.

## Check what is published

```sh
# npm: the two values must be equal.
npm view octopick@1.0.0 dist.integrity
echo "sha512-$(openssl dgst -sha512 -binary "$OUT/octopick-1.0.0.tgz" | openssl base64 -A)"

# PyPI: these sha256 values must be the ones wheel.sh printed.
curl -sS https://pypi.org/pypi/octopick/1.0.0/json | python3 -c 'import json, sys
for f in json.load(sys.stdin)["urls"]: print(f["digests"]["sha256"], f["filename"])'

# Install from the registries into an empty folder.
cd "$(mktemp -d)"
npm install octopick@1.0.0
node -e "import('octopick').then(m => console.log(Object.keys(m)))"
python3 -m venv env && env/bin/pip install --no-cache-dir octopick==1.0.0
env/bin/python -c "import octopick; print(octopick.__all__)"
```

Open the two package pages and follow their links. A registry can take a few minutes to show a new version.

## Tag and GitHub release

Only when both registries hold the release. In the clone:

```sh
git tag -a v1.0.0 -m "octopick 1.0.0"
git push origin v1.0.0
gh release create v1.0.0 --verify-tag --title "octopick 1.0.0" \
  --notes "The first release. See CHANGELOG.md." "$OUT/octopick-1.0.0.tgz" \
  "$OUT/octopick-1.0.0-py3-none-any.whl" "$OUT/octopick-1.0.0.tar.gz"
```

## When one of the two fails

A published version number cannot be used again, on either registry, even after it is removed. So do not remove what
went up.

- **The upload failed and the file is good** (login, two-factor code, network): fix the cause and upload **the same
  file** from `$OUT`. Do not build again. If PyPI took one of its two files, upload the other one.
- **The other registry refuses the file, or the file is wrong:** fix it in the repository and release **1.0.1 on both**,
  so that the two keep the same number. Then mark the bad one: `npm deprecate octopick@1.0.0 "use 1.0.1"`, and on PyPI
  **yank** 1.0.0 (the project's Releases page).
- **Nothing is tagged** until both registries hold the same number.
