# Contributing

TypeScript in `src/` is the only source of the engine. Run `npm ci && npm test`, and add deterministic assertions for any
changed behavior. Attach reproducible benchmarks to a claim about speed, and do not present a microbenchmark as the
latency of an application. Keep the runtime dependencies at zero unless the owner agrees. Put no secret and no private
file content into fixtures; use synthetic or public data.

Report a security problem privately, not in an issue: see [SECURITY.md](SECURITY.md).

## The Python package

`python/src/octopick/_generated` is written from `src/` by the compiler [crabpot](https://github.com/Ink01101011/crabpot);
do not edit it. The hand-written layer is beside it, and `python/host` holds what the compiler needs.
`python/host/crabpot.pin` names the compiler's version. That version is published on npm (the package
`@crabpot/cli-<os>-<arch>` holds the binary) and on PyPI.

After a change of `src/`, run `bash scripts/generate-python.sh`, and before a merge
`bash scripts/generate-python.sh --check`. Both need bash and the compiler, as `CRABPOT_BIN` or as `crabpot` on `PATH`.
Then run the Python tests:

```sh
PYTHONPATH=python/src python3 -m unittest discover -s python/tests
```

## What CI runs

On each pull request, and on a push to `main` or `release/**`: the Node tests and the packed package in an empty project
(Node 20 and 24, Linux), the Python tests (3.11 and 3.13), the same answers from Node and Python on Linux and macOS, and
`generate-python.sh --check`. CI does not build the wheel: run `scripts/wheel.sh` (see
[python/README.md](python/README.md)).
