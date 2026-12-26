# Architecture

```mermaid
flowchart TD
  App[Bantamkit / other consumers] --> API[Typed in-process API]
  API --> Router[Explicit adaptive router]
  Router --> Exact[Exact key]
  Router --> Lexical[Sparse lexical / BM25]
  Router --> Graph[Related / adjacency]
  Router -. optional .-> Vector[Semantic provider]
  Exact --> Delta[Stable IDs / delta index]
  Lexical --> Delta
  Graph --> Delta
  Delta -. future .-> Storage[Snapshot / journal adapter]
```

## Boundary
- Octopick pure TypeScript core: synchronous dispatch, candidate projection, generic ranking and stable-ID in-memory postings/adjacency. No runtime dependency, no mandatory DB, no model, no network.
- Adapters own canonical sources, authorization, tokenization, ranking policy, persistent generation/rebuild and error classification. Bantamkit owns Markdown, usage events, memory layers, duplicate checks, budget, external-edit reconciliation and TS/Python scoring parity.
- Route kind is caller-supplied. No implicit semantic fallback; explicit lexical fallback only for unsupported semantic provider. Real provider errors propagate.
- `projectRuns` returns null for dense/invalid input so the caller retains the original safe route. Preserve global corpus n/total/df, ordering and weights when projecting.
- Stable document IDs allow local updates, unlike global name ordinals. In-memory index is derived, not a durable system of record.
- Persistence adapter and semantic provider are experiments until durability/quality gates pass. Native/WASM optional after profile, not mandatory.

## Cross-runtime direction
TS is source of truth. Attempt Crabpot-generated Python and verify fixture/ABI conformance; do not maintain silently divergent hand-written implementations or advertise PyPI support before passing. Prove Node 20/24 Linux and Apple Silicon. 
