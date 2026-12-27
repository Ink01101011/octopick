import type { DocumentInput, Hit, WalkLimits, Walked } from './types.js';

/**
 * The documents of one term: id to weight and id to the length of the document. Both hold the same ids in the same
 * order, so that their values stand side by side and scoring looks up nothing.
 */
interface Bucket { weights: Map<string, number>; lengths: Map<string, number> }

interface StoredDocument { terms: string[]; refs: Set<string>; length: number }

/** The order of an answer: the higher score first, ties by id. Two hits never have one id. */
function byRank(a: Hit, b: Hit): number {
  return b.score - a.score || (a.id < b.id ? -1 : 1);
}

/** The BM25 score of every document of one term, in the order of the bucket. */
function scoresOf(bucket: Bucket, size: number, average: number): number[] {
  const weights = [...bucket.weights.values()];
  const lengths = [...bucket.lengths.values()];
  const df = weights.length;
  const idf = Math.log(1 + (size - df + 0.5) / (df + 0.5));
  const scores: number[] = [];
  for (let i = 0; i < df; i++) {
    const weight = weights[i]!;
    scores.push(idf * (weight * 2.2) / (weight + 1.2 * (0.25 + 0.75 * lengths[i]! / average)));
  }
  return scores;
}

/** The `k`th of the scores from the top, 0 < k < scores.length, without sorting all of them. Scores are above 0. */
function kth(scores: readonly number[], k: number): number {
  const length = scores.length;
  const batch = 2 * k + 64;
  let kept: number[] = [];
  let least = 0;
  for (let i = 0; i < length; i++) {
    const score = scores[i]!;
    if (score > least) {
      kept.push(score);
      if (kept.length === batch) {
        kept = kept.sort((a, b) => b - a).slice(0, k);
        least = kept[k - 1]!;
      }
    }
  }
  return kept.sort((a, b) => b - a)[k - 1]!;
}

/** The first `k` hits. Fewer than `k` hits lie above `least`; the hits at it differ by id alone. */
function best(ids: readonly string[], scores: readonly number[], k: number): Hit[] {
  return hitsFrom(ids, scores, k, k < ids.length ? kth(scores, k) : 0);
}

function hitsFrom(ids: readonly string[], scores: readonly number[], k: number, least: number): Hit[] {
  const length = ids.length;
  const hits: Hit[] = [];
  const ties: string[] = [];
  for (let i = 0; i < length; i++) {
    const score = scores[i]!;
    if (score >= least) {
      if (score > least) hits.push({ id: ids[i]!, score });
      else ties.push(ids[i]!);
    }
  }
  hits.sort(byRank);
  for (const id of firstOf(ties, k - hits.length)) hits.push({ id, score: least });
  return hits;
}

/** Add the scores of one term to `sums`, which stand beside `ids`; `places` holds where in them an id is. */
function addTo(
  ids: string[], sums: number[], places: Map<string, number>, more: readonly string[], scores: readonly number[],
): void {
  const length = more.length;
  for (let i = 0; i < length; i++) {
    const id = more[i]!;
    const place = places.get(id);
    if (place === undefined) {
      places.set(id, ids.length);
      ids.push(id);
      sums.push(scores[i]!);
    } else {
      sums[place] = sums[place]! + scores[i]!;
    }
  }
}

/** Whether `bucket` holds an id that is not in `seen`. */
function leavesOut(bucket: Set<string>, seen: Set<string>): boolean {
  if (bucket.size > seen.size) return true;
  for (const id of bucket) if (!seen.has(id)) return true;
  return false;
}

/** The first `count` of `ids` in order, without sorting all of them. */
function firstOf(ids: readonly string[], count: number): string[] {
  const batch = 2 * count + 64;
  if (ids.length <= batch) return ids.slice().sort().slice(0, count);
  let kept: string[] = [];
  let last: string | null = null;
  for (const id of ids) {
    if (last === null || id < last) {
      kept.push(id);
      if (kept.length === batch) {
        kept = kept.sort().slice(0, count);
        last = kept[count - 1]!;
      }
    }
  }
  return kept.sort().slice(0, count);
}

/**
 * Documents under stable string ids, with postings and references that change with one document.
 * The caller decides how text becomes terms, and stores the documents. A refused call changes nothing.
 */
export class DeltaIndex {
  private docs = new Map<string, StoredDocument>();
  private postings = new Map<string, Bucket>();
  private edges = new Map<string, Set<string>>();
  private total = 0;

  constructor() {}

  /** Documents held. */
  get size(): number { return this.docs.size; }

  /** Sum of all weights. */
  get totalLength(): number { return this.total; }

  has(id: string): boolean {
    if (typeof id !== 'string') throw new TypeError('invalid id');
    return this.docs.has(id);
  }

  /** Documents that hold the term. */
  df(term: string): number {
    if (typeof term !== 'string') throw new TypeError('invalid term');
    const bucket = this.postings.get(term);
    return bucket === undefined ? 0 : bucket.weights.size;
  }

  /** Add a document, or replace the one with the same id. true = the id was there before. */
  upsert(document: DocumentInput): boolean {
    if (typeof document !== 'object' || document === null) throw new TypeError('invalid document');
    const id = document.id;
    const inputTerms = document.terms;
    const inputRefs = document.refs;
    if (typeof id !== 'string' || id === '') throw new TypeError('invalid id');
    if (!Array.isArray(inputTerms)) throw new TypeError('invalid terms');
    if (inputRefs !== undefined && !Array.isArray(inputRefs)) throw new TypeError('invalid refs');
    const seen = new Set<string>();
    const terms: string[] = [];
    const weights: number[] = [];
    let length = 0;
    for (const entry of inputTerms as DocumentInput['terms']) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError('invalid term entry');
      const term: string = entry[0];
      const weight: number = entry[1];
      if (typeof term !== 'string' || term === '') throw new TypeError('invalid term');
      if (!Number.isSafeInteger(weight) || weight <= 0) throw new TypeError('invalid weight');
      seen.add(term);
      terms.push(term);
      weights.push(weight);
      length += weight;
    }
    if (seen.size !== inputTerms.length) throw new TypeError('invalid term');
    if (!Number.isSafeInteger(length)) throw new TypeError('invalid length');
    const refs = new Set<string>();
    if (inputRefs !== undefined) {
      for (const ref of inputRefs as readonly string[]) {
        if (typeof ref !== 'string' || ref === '') throw new TypeError('invalid ref');
        refs.add(ref);
      }
    }
    const old = this.docs.get(id);
    const total = this.total - (old === undefined ? 0 : old.length) + length;
    if (!Number.isSafeInteger(total)) throw new TypeError('invalid total length');
    if (old !== undefined) this.remove(id, old);
    const count = terms.length;
    for (let j = 0; j < count; j++) {
      const term = terms[j]!;
      let bucket = this.postings.get(term);
      if (bucket === undefined) {
        bucket = { weights: new Map<string, number>(), lengths: new Map<string, number>() };
        this.postings.set(term, bucket);
      }
      bucket.weights.set(id, weights[j]!);
      bucket.lengths.set(id, length);
    }
    this.docs.set(id, { terms, refs, length });
    this.total = total;
    for (const ref of refs) {
      let bucket = this.edges.get(ref);
      if (bucket === undefined) {
        bucket = new Set<string>();
        this.edges.set(ref, bucket);
      }
      bucket.add(id);
    }
    return old !== undefined;
  }

  /** false = the id was not there. */
  delete(id: string): boolean {
    if (typeof id !== 'string') throw new TypeError('invalid id');
    const old = this.docs.get(id);
    if (old === undefined) return false;
    this.remove(id, old);
    return true;
  }

  /** Ids that name `ref`, sorted. */
  related(ref: string): string[] {
    if (typeof ref !== 'string') throw new TypeError('invalid ref');
    const bucket = this.edges.get(ref);
    return bucket === undefined ? [] : [...bucket].sort();
  }

  /**
   * Breadth first: ids naming `start`, then ids naming those ids, sorted under each. Each once; cycles end; limits are
   * required. `start` is in the answer only when a document on the way names it. truncated = an id was left out.
   */
  walk(start: string, limits: WalkLimits): Walked {
    if (typeof start !== 'string') throw new TypeError('invalid start');
    if (typeof limits !== 'object' || limits === null) throw new TypeError('invalid limits');
    const maxDepth = limits.maxDepth;
    const maxNodes = limits.maxNodes;
    if (!Number.isSafeInteger(maxDepth) || maxDepth < 0) throw new TypeError('invalid maxDepth');
    if (!Number.isSafeInteger(maxNodes) || maxNodes < 0) throw new TypeError('invalid maxNodes');
    const ids: string[] = [];
    const seen = new Set<string>();
    let level: string[] = [start];
    for (let depth = 0; depth < maxDepth && level.length > 0; depth++) {
      const next: string[] = [];
      for (const ref of level) {
        const bucket = this.edges.get(ref);
        if (bucket !== undefined) {
          const room = maxNodes - ids.length;
          if (room === 0) {
            if (leavesOut(bucket, seen)) return { ids, truncated: true };
          } else {
            const fresh: string[] = [];
            for (const id of bucket) if (!seen.has(id)) fresh.push(id);
            for (const id of firstOf(fresh, room)) {
              seen.add(id);
              ids.push(id);
              next.push(id);
            }
            if (fresh.length > room) return { ids, truncated: true };
          }
        }
      }
      level = next;
    }
    for (const ref of level) {
      const bucket = this.edges.get(ref);
      if (bucket !== undefined && leavesOut(bucket, seen)) return { ids, truncated: true };
    }
    return { ids, truncated: false };
  }

  /** BM25 over the documents that hold a term; the best `k`, ties by id. A repeated term counts once. */
  lexical(terms: readonly string[], k: number = 10): Hit[] {
    if (!Array.isArray(terms)) throw new TypeError('invalid terms');
    if (!Number.isSafeInteger(k) || k < 0) throw new TypeError('invalid k');
    const wanted = new Set<string>();
    for (const term of terms as readonly string[]) {
      if (typeof term !== 'string') throw new TypeError('invalid term');
      wanted.add(term);
    }
    const size = this.docs.size;
    if (k === 0 || size === 0) return [];
    const average = this.total / size || 1;
    const buckets: Bucket[] = [];
    for (const term of wanted) {
      const bucket = this.postings.get(term);
      if (bucket !== undefined) buckets.push(bucket);
    }
    if (buckets.length === 0) return [];
    if (buckets.length === 1) return best([...buckets[0]!.weights.keys()], scoresOf(buckets[0]!, size, average), k);
    const ids: string[] = [];
    const sums: number[] = [];
    const places = new Map<string, number>();
    for (const bucket of buckets) {
      addTo(ids, sums, places, [...bucket.weights.keys()], scoresOf(bucket, size, average));
    }
    return best(ids, sums, k);
  }

  private remove(id: string, old: StoredDocument): void {
    this.total -= old.length;
    this.docs.delete(id);
    for (const term of old.terms) {
      const bucket = this.postings.get(term)!;
      bucket.weights.delete(id);
      bucket.lengths.delete(id);
      if (bucket.weights.size === 0) this.postings.delete(term);
    }
    for (const ref of old.refs) {
      const bucket = this.edges.get(ref)!;
      bucket.delete(id);
      if (bucket.size === 0) this.edges.delete(ref);
    }
  }
}
