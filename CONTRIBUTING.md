# Contributing

Use TypeScript as the single source of truth. Run `npm ci && npm test`, add deterministic assertions for any changed behavior, and attach reproducible benchmarks when making performance claims. Keep runtime dependencies at zero unless explicitly agreed. Do not claim microbenchmarks as full application latency. No source, secret, or canonical file content should enter committed benchmark fixtures unless approved; synthetic and public repository fixture data are preferred. 

## Before every merge

Run `bash scripts/generate-python.sh --check`. It fails when `python/src/octopick/_generated` is not what `src/` gives; `bash scripts/generate-python.sh` writes it anew. It needs bash and the compiler that `python/host/crabpot.pin` names, as `CRABPOT_BIN` or as `crabpot` on `PATH`. CI does not run it, because that version of the compiler is not published.
