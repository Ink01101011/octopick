import type { DocumentInput, Hit, WalkLimits, Walked } from './types.js';

/** The documents of one term, side by side: the id, the weight, and the length of the whole document. */
interface Bucket { ids: string[]; weights: number[]; lengths: number[] }

/** The documents that name one ref: the id, and where in the refs of the document the ref is. */
interface Naming { ids: string[]; at: number[] }

/** `termPlaces` says where in the bucket of a term the document is; `refPlaces`, beside `refs`, says it for a ref. */
interface StoredDocument {
  terms: string[];
  termPlaces: Map<string, number>;
  refs: string[];
  refPlaces: number[];
  length: number;
}

/** The order of an answer: the higher score first, ties by id. Two hits never have one id. */
function byRank(a: Hit, b: Hit): number {
  return b.score - a.score || (a.id < b.id ? -1 : 1);
}

function idfOf(size: number, df: number): number {
  return Math.log(1 + (size - df + 0.5) / (df + 0.5));
}

/** The BM25 scores of documents that stand side by side; a weight of 0 gives 0. */
function scoresOf(weights: readonly number[], lengths: readonly number[], idf: number, average: number): number[] {
  const count = weights.length;
  const scores: number[] = [];
  for (let i = 0; i < count; i++) {
    const weight = weights[i]!;
    scores.push(idf * (weight * 2.2) / (weight + 1.2 * (0.25 + 0.75 * lengths[i]! / average)));
  }
  return scores;
}

/** Every score with the one beside it added. */
function added(sums: readonly number[], scores: readonly number[]): number[] {
  const count = sums.length;
  const out: number[] = [];
  for (let i = 0; i < count; i++) out.push(sums[i]! + scores[i]!);
  return out;
}

/** The `k`th of the scores from the top, 0 < k <= scores.length, without sorting all of them. */
function kth(scores: readonly number[], k: number): number {
  const batch = 2 * k + 64;
  let left = scores;
  while (left.length > batch) {
    // At least k scores are at or above the kth of a part of them, so what lies below it is out. The part is spread
    // by a prime that does not divide the length: each place once, and no pattern of the ids shows in it.
    const length = left.length;
    const step = length % 7919 === 0 ? 7907 : 7919;
    const part: number[] = [];
    for (let i = 0; i < batch; i++) part.push(left[(i * step) % length]!);
    part.sort((a, b) => b - a);
    const least = part[k - 1]!;
    const above: number[] = [];
    for (let i = 0; i < length; i++) if (left[i]! > least) above.push(left[i]!);
    if (above.length < k) return least;
    left = above;
    if (above.length * 2 > length) break;
  }
  return left.slice().sort((a, b) => b - a)[k - 1]!;
}

/** The first `k` hits. */
function best(ids: readonly string[], scores: readonly number[], k: number): Hit[] {
  const length = scores.length;
  const least = k < length ? kth(scores, k) : 0;
  // Fewer than k hits lie above `least`; the hits at it differ by id alone.
  const above: number[] = [];
  const at: number[] = [];
  for (let i = 0; i < length; i++) {
    if (scores[i]! >= least) {
      if (scores[i]! > least) above.push(i);
      else at.push(i);
    }
  }
  const hits: Hit[] = [];
  for (const i of above) hits.push({ id: ids[i]!, score: scores[i]! });
  hits.sort(byRank);
  if (at.length === 0) return hits;
  const ties: string[] = [];
  for (const i of at) ties.push(ids[i]!);
  for (const id of firstOf(ties, k - hits.length)) hits.push({ id, score: least });
  return hits;
}

/** Documents and what their terms add up to, side by side. */
interface Sums { ids: string[]; sums: number[] }

/** Add the scores of one term to `sums`, which stand beside `ids`; `places` holds where in them an id is. */
function addTo(
  ids: string[], sums: number[], places: Map<string, number>, more: readonly string[], scores: readonly number[],
): void {
  let at = 0;
  for (const id of more) {
    const score = scores[at]!;
    const place = places.get(id);
    if (place === undefined) {
      places.set(id, ids.length);
      ids.push(id);
      sums.push(score);
    } else {
      sums[place] = sums[place]! + score;
    }
    at++;
  }
}

/** More than the weight and the length of any document make of an idf of 1, rounding included. */
const MOST = 2.2000001;

/**
 * The place of the rarest term that alone gives `k` documents, when the terms more frequent than it hold most of what
 * there is to read; else -1.
 */
function rarestOf(buckets: readonly Bucket[], k: number): number {
  let rarest = -1;
  let fewest = 0;
  let at = 0;
  for (const bucket of buckets) {
    const df = bucket.ids.length;
    if (df >= k && (rarest < 0 || df < fewest)) {
      rarest = at;
      fewest = df;
    }
    at++;
  }
  if (rarest < 0) return -1;
  let gain = 0;
  for (const bucket of buckets) gain += bucket.ids.length > fewest ? bucket.ids.length : -bucket.ids.length;
  return gain > 0 ? rarest : -1;
}

/**
 * The idf from which on a term is needed to find the first `k` documents. The terms below it are so frequent that all
 * of them together add less than `least`, a score that `k` documents reach without them.
 */
function neededIdf(idfs: readonly number[], least: number): number {
  let rest = 0;
  for (const idf of idfs.slice().sort((a, b) => a - b)) {
    rest += idf * MOST;
    if (rest >= least) return idf;
  }
  return 0;
}

/** The scores of `ids` over all terms, added in the order of the terms. */
function scoresOver(
  docs: Map<string, StoredDocument>,
  ids: readonly string[], terms: readonly string[], buckets: readonly Bucket[], idfs: readonly number[], average: number,
): number[] {
  const documents: StoredDocument[] = [];
  const lengths: number[] = [];
  for (const id of ids) {
    const document = docs.get(id)!;
    documents.push(document);
    lengths.push(document.length);
  }
  let sums: number[] = [];
  const count = terms.length;
  for (let i = 0; i < count; i++) {
    const term = terms[i]!;
    const held = buckets[i]!.weights;
    const weights: number[] = [];
    for (const document of documents) {
      const place = document.termPlaces.get(term);
      weights.push(place === undefined ? 0 : held[place]!);
    }
    const scores = scoresOf(weights, lengths, idfs[i]!, average);
    sums = i === 0 ? scores : added(sums, scores);
  }
  return sums;
}

/** What asking a document for the weight of a term costs, in postings added up. */
const LOOKUP = 2;

/** The most terms of a short query. */
const SHORT = 16;

/**
 * Whether leaving out the terms below `needed` can pay, of terms with `postings` in all. That too many documents are
 * left is found out only when the other terms are added up. So these must be one, whose scores are used again, or hold
 * at most a part of all postings: half in a short query, where leaving out gains the most, and a quarter in a longer
 * one. Asking `k` documents, the fewest that can be left, must cost no more than that either.
 */
function isWorthLeaving(
  buckets: readonly Bucket[], idfs: readonly number[], needed: number, postings: number, k: number,
): boolean {
  const count = buckets.length;
  let read = 0;
  let terms = 0;
  for (let i = 0; i < count; i++) {
    if (idfs[i]! >= needed) {
      read += buckets[i]!.ids.length;
      terms++;
    }
  }
  const part = terms === 1 ? 1 : count <= SHORT ? 2 : 4;
  return Math.max(read, k * count * LOOKUP) * part <= postings;
}

/** Add up the terms from the idf `needed` on, in their order. `scores` keeps the scores of each term made here. */
function addUp(
  buckets: readonly Bucket[], scores: (number[] | null)[], idfs: readonly number[], average: number, needed: number,
): Sums {
  let ids: string[] = [];
  let sums: number[] = [];
  let places: Map<string, number> | null = null;
  const count = buckets.length;
  for (let i = 0; i < count; i++) {
    const bucket = buckets[i]!;
    const idf = idfs[i]!;
    if (idf >= needed) {
      const more = scores[i] ?? scoresOf(bucket.weights, bucket.lengths, idf, average);
      scores[i] = more;
      if (ids.length === 0) {
        ids = bucket.ids;
        sums = more;
      } else {
        if (places === null) {
          // Copies: the lists may be those of the bucket and of its scores.
          ids = ids.slice();
          sums = sums.slice();
          places = new Map<string, number>();
          let at = 0;
          for (const id of ids) {
            places.set(id, at);
            at++;
          }
        }
        addTo(ids, sums, places, bucket.ids, more);
      }
    }
  }
  return { ids, sums };
}

/** Whether `bucket` holds an id that is not in `seen`. */
function leavesOut(bucket: readonly string[], seen: Set<string>): boolean {
  if (bucket.length > seen.size) return true;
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
  private edges = new Map<string, Naming>();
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
    return bucket === undefined ? 0 : bucket.ids.length;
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
    const terms: string[] = [];
    const termPlaces = new Map<string, number>();
    const weights: number[] = [];
    let length = 0;
    for (const entry of inputTerms as DocumentInput['terms']) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError('invalid term entry');
      const term: string = entry[0];
      const weight: number = entry[1];
      if (typeof term !== 'string' || term === '') throw new TypeError('invalid term');
      if (!Number.isSafeInteger(weight) || weight <= 0) throw new TypeError('invalid weight');
      termPlaces.set(term, 0);
      terms.push(term);
      weights.push(weight);
      length += weight;
    }
    if (termPlaces.size !== inputTerms.length) throw new TypeError('invalid term');
    if (!Number.isSafeInteger(length)) throw new TypeError('invalid length');
    const refs: string[] = [];
    const named = new Set<string>();
    if (inputRefs !== undefined) {
      for (const ref of inputRefs as readonly string[]) {
        if (typeof ref !== 'string' || ref === '') throw new TypeError('invalid ref');
        if (!named.has(ref)) {
          named.add(ref);
          refs.push(ref);
        }
      }
    }
    const old = this.docs.get(id);
    const total = this.total - (old === undefined ? 0 : old.length) + length;
    if (!Number.isSafeInteger(total)) throw new TypeError('invalid total length');
    if (old !== undefined) this.remove(id, old);
    const count = terms.length;
    for (let i = 0; i < count; i++) {
      const term = terms[i]!;
      let bucket = this.postings.get(term);
      if (bucket === undefined) {
        bucket = { ids: [], weights: [], lengths: [] };
        this.postings.set(term, bucket);
      }
      // Each list by a name of its own: a push to a property is a call in the generated Python.
      const ids = bucket.ids;
      const held = bucket.weights;
      const lengths = bucket.lengths;
      termPlaces.set(term, ids.length);
      ids.push(id);
      held.push(weights[i]!);
      lengths.push(length);
    }
    const refPlaces: number[] = [];
    for (const ref of refs) {
      let bucket = this.edges.get(ref);
      if (bucket === undefined) {
        bucket = { ids: [], at: [] };
        this.edges.set(ref, bucket);
      }
      const ids = bucket.ids;
      const at = bucket.at;
      at.push(refPlaces.length);
      refPlaces.push(ids.length);
      ids.push(id);
    }
    this.docs.set(id, { terms, termPlaces, refs, refPlaces, length });
    this.total = total;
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
    return bucket === undefined ? [] : bucket.ids.slice().sort();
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
            if (leavesOut(bucket.ids, seen)) return { ids, truncated: true };
          } else {
            const fresh: string[] = [];
            for (const id of bucket.ids) if (!seen.has(id)) fresh.push(id);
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
      if (bucket !== undefined && leavesOut(bucket.ids, seen)) return { ids, truncated: true };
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
    const found: string[] = [];
    const buckets: Bucket[] = [];
    for (const term of wanted) {
      const bucket = this.postings.get(term);
      if (bucket !== undefined) {
        found.push(term);
        buckets.push(bucket);
      }
    }
    if (buckets.length === 0) return [];
    const idfs: number[] = [];
    // The scores of each term, once they are made.
    const scores: (number[] | null)[] = [];
    let postings = 0;
    for (const bucket of buckets) {
      const df = bucket.ids.length;
      postings += df;
      idfs.push(idfOf(size, df));
      scores.push(null);
    }
    const count = buckets.length;
    if (count === 1) return best(buckets[0]!.ids, scoresOf(buckets[0]!.weights, buckets[0]!.lengths, idfs[0]!, average), k);

    const rarest = rarestOf(buckets, k);
    let needed = 0;
    // The most that the rarest term can give says cheaply whether its scores are worth making.
    const bound = rarest >= 0 ? neededIdf(idfs, idfs[rarest]! * MOST) : 0;
    if (rarest >= 0 && isWorthLeaving(buckets, idfs, bound, postings, k)) {
      const first = scoresOf(buckets[rarest]!.weights, buckets[rarest]!.lengths, idfs[rarest]!, average);
      scores[rarest] = first;
      needed = neededIdf(idfs, kth(first, k));
      if (needed !== bound && !isWorthLeaving(buckets, idfs, needed, postings, k)) needed = 0;
    }
    const some = addUp(buckets, scores, idfs, average, needed);
    let rest = 0;
    for (const idf of idfs) if (idf < needed) rest += idf * MOST;
    if (rest === 0) return best(some.ids, some.sums, k);

    // Without the frequent terms `k` documents reach this much, so one that stays below it by more than those terms
    // can add is out. The others get the score over all terms.
    const ids = some.ids;
    const sums = some.sums;
    const least = kth(sums, k) * (1 - 1e-9) - rest;
    const kept: number[] = [];
    const held = sums.length;
    for (let i = 0; i < held; i++) if (sums[i]! >= least) kept.push(i);
    if (kept.length * count * LOOKUP > postings) {
      // Too many are left to ask each for every term: all terms are added up, anew to keep their order.
      const all = addUp(buckets, scores, idfs, average, 0);
      return best(all.ids, all.sums, k);
    }
    const names: string[] = [];
    for (const i of kept) names.push(ids[i]!);
    return best(names, scoresOver(this.docs, names, found, buckets, idfs, average), k);
  }

  private remove(id: string, old: StoredDocument): void {
    this.total -= old.length;
    this.docs.delete(id);
    for (const term of old.terms) {
      const bucket = this.postings.get(term)!;
      // The last document of the bucket takes the place.
      const ids = bucket.ids;
      const weights = bucket.weights;
      const lengths = bucket.lengths;
      const last = ids.pop()!;
      const weight = weights.pop()!;
      const length = lengths.pop()!;
      if (last !== id) {
        const place = old.termPlaces.get(term)!;
        ids[place] = last;
        weights[place] = weight;
        lengths[place] = length;
        this.docs.get(last)!.termPlaces.set(term, place);
      } else if (ids.length === 0) {
        this.postings.delete(term);
      }
    }
    const count = old.refs.length;
    for (let i = 0; i < count; i++) {
      const ref = old.refs[i]!;
      const bucket = this.edges.get(ref)!;
      const last = bucket.ids.pop()!;
      const at = bucket.at.pop()!;
      if (last !== id) {
        const place = old.refPlaces[i]!;
        bucket.ids[place] = last;
        bucket.at[place] = at;
        this.docs.get(last)!.refPlaces[at] = place;
      } else if (bucket.ids.length === 0) {
        this.edges.delete(ref);
      }
    }
  }
}
