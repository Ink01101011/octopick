# Reproducing POC benchmark evidence

Results under results/ are historical from the original standalone POC, Node 24.24.0 Linux. Scripts use Octopick's package export rather than the original temporary package name. Benchmark code is an experimental consumer, never production storage or authorization. Run from repository root:

```sh
npm ci
npm run benchmark:delta
npm run benchmark:journal
# Optional: clone Bantamkit at original baseline commit 7a760ea689482f8617cdd3a682abbf2ce8a418be
node --experimental-transform-types benchmarks/test-bantamkit.mjs /path/to/bantamkit
node benchmarks/test-files.mjs /path/to/bantamkit
```

- Independent: generic delta vs full rebuild and exhaustive ranking, including insert/update/delete and adjacency parity.
- Journal: fsync per update, snapshot/replay, clean reopen only; not crash recovery. This is derived-index cost, not full MemoryStore.save.
- Bantamkit: uses experimental private sidecar methods (NOT production-safe), fresh/reused stores; compares complete timed result parity, alias rename and malformed fallback; stamp=false. Corpus build not included in query times.
- File: actual tracked TS/Markdown files, exact ordered top3 incl bodies vs exhaustive scan. The ranked semantics are not equivalent to ripgrep.

Raw JSONL includes p50/p95 in milliseconds. Re-measure in target runtime/platform and include build, updates, cold process and representative distributions before shipping.
