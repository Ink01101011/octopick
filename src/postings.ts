import type { PostingEntry } from './types.js';

/** Where the first part that ends after `row` starts in `run`; run.length = no such part. */
function find(run: readonly number[], row: number): number {
  let low = 0;
  let high = run.length / 3;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    const at = middle * 3;
    if (run[at]! + run[at + 1]! > row) high = middle;
    else low = middle + 1;
  }
  return low * 3;
}

/** The value of `row`; `at` comes from `find`. 0 = the run does not hold the row. */
function valueAt(run: readonly number[], at: number, row: number): number {
  return at < run.length && run[at]! <= row ? run[at + 2]! : 0;
}

/** Give `row` another value, 0 = take it out. Neighbours of one value stay one part. `at` comes from `find`. */
function put(run: number[], at: number, row: number, value: number): void {
  const parts: number[] = [];
  let from = at;
  let to = at;
  let first = row;
  let end = row + 1;
  let restEnd = end;
  let old = 0;
  if (at < run.length && run[at]! <= row) {
    const oldFirst = run[at]!;
    old = run[at + 2]!;
    restEnd = oldFirst + run[at + 1]!;
    to = at + 3;
    if (oldFirst < row) parts.push(oldFirst, row - oldFirst, old);
  }
  if (value > 0) {
    if (from > 0 && run[from - 1]! === value && run[from - 3]! + run[from - 2]! === row) {
      from -= 3;
      first = run[from]!;
    }
    if (to < run.length && run[to]! === end && run[to + 2]! === value) {
      end += run[to + 1]!;
      to += 3;
    }
    parts.push(first, end - first, value);
  }
  if (restEnd > end) parts.push(end, restEnd - end, old);
  run.splice(from, to - from, ...parts);
}

/** A checked copy with neighbours of one weight joined; null = damaged. */
function load(run: readonly number[]): number[] | null {
  const length = run.length;
  if (length === 0) return null;
  let end = 0;
  let last = NaN;
  let joins = false;
  for (let j = 0; j < length; j += 3) {
    const first = run[j]!;
    const count = run[j + 1]!;
    const weight = run[j + 2]!;
    if (!Number.isSafeInteger(first) || first < end) return null;
    if (count !== 1 && (!Number.isSafeInteger(count) || count < 1)) return null;
    // A weight equal to the one before it is checked already.
    if (weight !== last) {
      if (!Number.isSafeInteger(weight) || weight < 1) return null;
      last = weight;
    } else if (first === end) {
      joins = true;
    }
    end = first + count;
    if (end > Number.MAX_SAFE_INTEGER) return null;
  }
  const out = joins ? join(run) : run.slice();
  if (out[0] === 0) out[0] = 0; // -0
  return out;
}

function join(run: readonly number[]): number[] {
  const out: number[] = [];
  const length = run.length;
  for (let j = 0; j < length; j += 3) {
    const n = out.length;
    if (n > 0 && out[n - 1]! === run[j + 2]! && out[n - 3]! + out[n - 2]! === run[j]!) out[n - 2] = out[n - 2]! + run[j + 1]!;
    else out.push(run[j]!, run[j + 1]!, run[j + 2]!);
  }
  return out;
}

/** Changes that look through every term before the table counts the terms of each row. */
const SCANS = 4;

/**
 * One shard, or a whole index: the caller decides which terms go to which table. Weights are safe integers > 0.
 * The change that crosses the switch from scanning to counting pays once for the count table.
 */
export class PostingTable {
  private terms = new Map<string, number[]>();
  /**
   * How many terms each row has, as a run: with it a `before` that leaves a term out is seen. Counting costs more than
   * a few scans, and a table loaded for one change needs only one: null until SCANS changes were made.
   */
  private counts: number[] | null = null;
  private scans = 0;

  constructor() {}

  /** null = damaged stored data, never an empty table. */
  static from(entries: readonly PostingEntry[]): PostingTable | null {
    if (!Array.isArray(entries)) return null;
    const table = new PostingTable();
    const terms = table.terms;
    for (const entry of entries as readonly PostingEntry[]) {
      if (!Array.isArray(entry) || entry.length !== 2) return null;
      const term: string = entry[0];
      const stored: readonly number[] = entry[1];
      if (typeof term !== 'string' || term === '' || !Array.isArray(stored)) return null;
      const run = load(stored);
      if (run === null) return null;
      terms.set(term, run);
    }
    return terms.size === entries.length ? table : null;
  }

  /** [] = absent. */
  runs(term: string): number[] {
    if (typeof term !== 'string') throw new TypeError('invalid term');
    const run = this.terms.get(term);
    return run === undefined ? [] : run.slice();
  }

  /** Rows that hold the term. */
  df(term: string): number {
    if (typeof term !== 'string') throw new TypeError('invalid term');
    const run = this.terms.get(term);
    if (run === undefined) return 0;
    const length = run.length;
    let rows = 0;
    for (let j = 1; j < length; j += 3) rows += run[j]!;
    return rows;
  }

  /** Replace `row`'s part. `before`: the terms it had; `after`: what it has now. Terms whose run really changed, sorted. */
  change(row: number, before: readonly string[], after: readonly (readonly [string, number])[]): string[] {
    if (!Number.isSafeInteger(row) || row < 0 || row === Number.MAX_SAFE_INTEGER) throw new TypeError('invalid row');
    if (!Array.isArray(before)) throw new TypeError('invalid before');
    if (!Array.isArray(after)) throw new TypeError('invalid after');
    const wanted = new Map<string, number>();
    for (const entry of after as readonly (readonly [string, number])[]) {
      if (!Array.isArray(entry) || entry.length !== 2) throw new TypeError('invalid term entry');
      const term: string = entry[0];
      const weight: number = entry[1];
      if (typeof term !== 'string' || term === '') throw new TypeError('invalid term');
      if (!Number.isSafeInteger(weight) || weight <= 0) throw new TypeError('invalid weight');
      wanted.set(term, weight);
    }
    if (wanted.size !== after.length) throw new TypeError('invalid term');
    const places = new Map<string, number>();
    for (const term of before as readonly string[]) {
      if (typeof term !== 'string' || term === '') throw new TypeError('invalid term');
      const run = this.terms.get(term);
      if (run === undefined) throw new TypeError('invalid before');
      const at = find(run, row);
      if (valueAt(run, at, row) === 0) throw new TypeError('invalid before');
      places.set(term, at);
    }
    if (places.size !== before.length) throw new TypeError('invalid term');
    if (this.counts === null && this.scans >= SCANS) this.counts = this.count();
    const counts = this.counts;
    const place = counts === null ? 0 : find(counts, row);
    const held = counts === null ? this.scan(row) : valueAt(counts, place, row);
    // Each term of `before` holds the row, so an equal number means the same terms.
    if (held !== places.size) throw new TypeError('invalid before');
    if (counts === null) this.scans++;

    const target = row === 0 ? 0 : row;
    const changed: string[] = [];
    for (const [term, at] of places) {
      if (!wanted.has(term)) {
        const run = this.terms.get(term)!;
        put(run, at, target, 0);
        if (run.length === 0) this.terms.delete(term);
        changed.push(term);
      }
    }
    for (const [term, weight] of wanted) {
      let run = this.terms.get(term);
      if (run === undefined) {
        run = [];
        this.terms.set(term, run);
      }
      const known = places.get(term);
      const at = known === undefined ? find(run, target) : known;
      if (valueAt(run, at, target) !== weight) {
        put(run, at, target, weight);
        changed.push(term);
      }
    }
    if (counts !== null && wanted.size !== places.size) put(counts, place, target, wanted.size);
    return changed.sort();
  }

  /** By term; equal to a rebuild from the same rows, value for value. */
  entries(): [string, number[]][] {
    const out: [string, number[]][] = [];
    for (const term of [...this.terms.keys()].sort()) out.push([term, this.terms.get(term)!.slice()]);
    return out;
  }

  /** How many terms hold the row. */
  private scan(row: number): number {
    let held = 0;
    for (const run of this.terms.values()) {
      if (valueAt(run, find(run, row), row) > 0) held++;
    }
    return held;
  }

  /** Costs the parts, not the rows: a stored part may name any number of rows. */
  private count(): number[] {
    const steps = new Map<number, number>();
    for (const run of this.terms.values()) {
      const length = run.length;
      for (let j = 0; j < length; j += 3) {
        const first = run[j]!;
        const end = first + run[j + 1]!;
        steps.set(first, (steps.get(first) ?? 0) + 1);
        steps.set(end, (steps.get(end) ?? 0) - 1);
      }
    }
    const out: number[] = [];
    let start = 0;
    let held = 0;
    for (const row of [...steps.keys()].sort((a, b) => a - b)) {
      if (held > 0) out.push(start, row - start, held);
      start = row;
      held += steps.get(row)!;
    }
    return out;
  }
}
