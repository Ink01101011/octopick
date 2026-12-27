# Milestone 0.1.0

| Group | Issue work | Exit criteria |
|---|---|---|
| A | Build, public API, distribution | Typechecked TS, npm tarball external install, Node 20/24 matrix, no runtime deps |
| A | Sparse correctness and query router | Exact ordered output parity; dense/invalid fallback; explicit routes; no p95 regression broad/miss |
| B | Delta index and graph | Stable IDs, add/update/delete, independent scan/rebuild parity, graph adjacency and range joins |
| B | Durable optional journal | Crash/torn tail, lock, checksum, atomic compaction, fsync, stale/reconcile with source |
| C | Bantamkit adapter/integration | No reversal of dependency; Markdown authoritative; usage/layers/repair/duplicate/budget parity; actual mixed p50 -50% target, -80% stretch |
| C | Independent file consumer | Authorized scope, ignore/secret policy, rename/delete/external edit invalidation; equivalent ranked search + build/amortization |
| D | Crabpot integration / Python | Generated installable Python core, deterministic fixture parity, no dual source |
| R&D | Vector/graph candidate retrieval | Held-out recall & precision; cost includes embedding and index; no mandatory vector DB |
| Release | Release gates | All above required gates and package-name recheck, explicit approval before publish |

Prior Bantamkit evidence: [#388–#398](https://github.com/Ink01101011/bantamkit/issues/398), [standalone #399](https://github.com/Ink01101011/bantamkit/issues/399), [delta #400](https://github.com/Ink01101011/bantamkit/issues/400), [files #401](https://github.com/Ink01101011/bantamkit/issues/401). #397 is optional research, not a blocker for a lexical-only release. Document explicitly if Python distribution is deferred; Bantamkit integration still requires both runtimes to agree.

## Release policy
The owner approves every publication. Publish the very tarball and wheel that were tested: `npm publish octopick-<version>.tgz` uploads those bytes. `npm publish` of the folder runs `prepublishOnly`, which stops unless the tree is clean and the version is not a prerelease; publishing a tarball by its path does not run it, and nothing guards an upload to PyPI. CI runs on each pull request; the local baseline is `npm ci && npm test`. No mandatory native or model dependencies.
