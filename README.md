# 🐙 Octopick

**One engine. Many ways to find.**

A lightweight, local-first, embeddable adaptive retrieval engine. Octopick selects an explicit retrieval path for an exact key, lexical query, relationship, or optional semantic provider. The core owns no files, database, network, embeddings, or application-specific memory.

> **Status:** experimental 0.1.0-alpha.0 source. Unpublished. The package is deliberately private while the release gates are open. Graph adjacency, sparse lexical projection and in-memory delta updates work; persistent storage, a real vector provider, and Python distribution are not yet shipped.

## Quick start (from source)

Requires Node 20+ as the target; verify Node 20 and 24 before release. Install dev tools, build and run tests:

```sh
npm ci
npm test
npm pack
```

The resulting local tarball can be installed in another project without adding runtime dependencies.

```ts
import { DeltaIndex, route } from "octopick";

const index = new DeltaIndex();
index.upsert({
  id: "guide.md",
  terms: new Map([["memory", 2], ["search", 1]]),
  refs: ["docs"]
});

const result = route(
  { kind: "lexical", query: "memory", k: 3 },
  { lexical: request => index.lexical([request.query], request.k) }
);
console.log(result.value);
console.log(index.related("docs"));
```

Callers supply tokenization and, where needed, ranking policy and storage. The package does not guess whether natural language is an exact identifier; a missing backend is not the same as a legitimate empty result.

## Evidence

Prior POC on Bantamkit release/1.0.0 (commit `7a760ea689482f8617cdd3a682abbf2ce8a418be`), Linux/Node 24.24.0, warm OS caches; 10,000 synthetic facts, 100 mixed requests per variant:

| Variant | Fresh store p50 | Reused store p50 |
|---|---:|---:|
| Original | 7.9436 ms | 5.5102 ms |
| Inline POC | 2.5256 ms | 0.1639 ms |
| Installed standalone prototype | 2.2648 ms | 0.1695 ms |

71.5% lower mixed p50 in fresh store objects (not OS startup); 96.9% lower reused. Not a general speed guarantee. Raw original POC results in `benchmarks/results/`; current reruns may vary. Some broad/miss p95 regress, and sidecar creation/refresh is excluded from per-query time.

267 real TS/Markdown files, 9.26 MB: indexed ranked lookup plus hit-body read p50 0.2185ms vs cached exhaustive ranked scan 1.0143ms (78.5% lower), plus up-front index cost; not a comparison to grep/regex.

## Development

- [Architecture](docs/ARCHITECTURE.md)
- [Roadmap and release gates](docs/ROADMAP.md)
- [Benchmark reproduction](benchmarks/README.md)
- [Contributing](CONTRIBUTING.md)

Built from the standalone proof of concept in [Bantamkit #399](https://github.com/Ink01101011/bantamkit/issues/399), [#400](https://github.com/Ink01101011/bantamkit/issues/400) and [#401](https://github.com/Ink01101011/bantamkit/issues/401). MIT.
