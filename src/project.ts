import type { Projection, Run } from './types.js';

/** A Map of Node takes no entry past this many, so no projection holds more rows, in either runtime. */
const MOST_ROWS = 2 ** 24;

/**
 * Keep only the rows that a query can touch.
 *
 * null = damaged input, or more than floor(rowCount * maxShare) distinct rows, or than 2^24:
 * use the dense path. Never "no hit"; no matching row is { ids: [], runs: [[], ...] }. maxShare: 0..1, default 0.3.
 * df, row count and average length of the whole corpus stay the caller's: they must not be taken from the projection.
 */
export function projectRuns(runs: readonly Run[], rowCount: number, maxShare: number = 0.3): Projection | null {
  if (!Array.isArray(runs) || !Number.isSafeInteger(rowCount) || rowCount < 0) return null;
  if (!Number.isFinite(maxShare) || maxShare < 0 || maxShare > 1) return null;
  const limit = Math.min(Math.floor(rowCount * maxShare), MOST_ROWS);
  let isMiss = true;
  for (const run of runs as readonly Run[]) {
    if (!Array.isArray(run)) return null;
    if (run.length > 0) {
      if (isBroad(run, limit)) return null;
      isMiss = false;
    }
  }
  if (isMiss) return { ids: [], runs: runs.map(() => []) };

  // One pass checks the runs and merges their rows; it ends at the first part that takes the distinct rows over the limit.
  const position = new Map<number, number>();
  const ids: number[] = [];
  const weightless: boolean[] = [];
  for (const run of runs as readonly Run[]) {
    if (run.length % 3 !== 0) return null;
    let hasWeightless = false;
    let end = 0;
    let first = 0;
    let count = 0;
    let field = 0;
    // The values one by one, not by index: an indexed read is a call in the generated Python.
    for (const value of run) {
      if (field === 0) {
        if (!Number.isSafeInteger(value) || value < end) return null;
        first = value;
        field = 1;
      } else if (field === 1) {
        if (!Number.isSafeInteger(value)) return null;
        count = value;
        end = first + count;
        field = 2;
      } else {
        if (!Number.isFinite(value)) return null;
        field = 0;
        if (value > 0) {
          if (!position.has(first)) {
            if (ids.length >= limit) return null;
            position.set(first, 0);
            ids.push(first);
          }
          // Most parts are one row: a count is compared once there, and in full only when it is another.
          if (count !== 1) {
            if (count < 1 || count > limit || end > rowCount) return null;
            // The rows held never pass the limit, not for one entry: a part that could do it is checked at each new row,
            // any other part costs no check per row.
            if (count - 1 <= limit - ids.length) {
              for (let row = first + 1; row < end; row++) {
                if (!position.has(row)) {
                  position.set(row, 0);
                  ids.push(row);
                }
              }
            } else {
              for (let row = first + 1; row < end; row++) {
                if (!position.has(row)) {
                  if (ids.length >= limit) return null;
                  position.set(row, 0);
                  ids.push(row);
                }
              }
            }
          }
        } else {
          if (value < 0 || count < 1) return null;
          hasWeightless = true;
        }
      }
    }
    if (end > rowCount) return null;
    weightless.push(hasWeightless);
  }

  ids.sort((a, b) => a - b);
  if (ids[0] === 0) ids[0] = 0; // -0 becomes 0
  let size = 0;
  for (const row of ids) {
    position.set(row, size);
    size++;
  }
  const projected: number[][] = [];
  let at = 0;
  for (const run of runs as readonly Run[]) {
    projected.push(moved(weightless[at]! ? withWeight(run) : run.slice(), position));
    at++;
  }
  return { ids, runs: projected };
}

/** `run` itself, with the place of each row in `position` for the row. */
function moved(run: number[], position: Map<number, number>): number[] {
  const length = run.length;
  for (let j = 0; j < length; j += 3) {
    const row = run[j]!;
    run[j] = position.get(row)!;
  }
  return run;
}

/**
 * true = this run alone is damaged or over the limit, found without holding a row. false says nothing.
 * Parts do not overlap, so a run has at least as many rows as parts with a weight; a short run is judged by its first part.
 */
function isBroad(run: Run, limit: number): boolean {
  const length = run.length;
  if (length > limit * 3) {
    let parts = 0;
    for (let j = 2; j < length; j += 3) {
      const weight = run[j]!;
      if (Number.isFinite(weight) && weight > 0) {
        parts++;
        if (parts > limit) return true;
      }
    }
    return false;
  }
  if (length < 3) return false;
  const count = run[1]!;
  const weight = run[2]!;
  return Number.isFinite(count) && count > limit && Number.isFinite(weight) && weight > 0;
}

/** The parts of a run with a weight above 0. */
function withWeight(run: Run): number[] {
  const out: number[] = [];
  const length = run.length;
  for (let j = 0; j < length; j += 3) {
    const weight = run[j + 2]!;
    if (weight > 0) {
      out.push(run[j]!);
      out.push(run[j + 1]!);
      out.push(weight);
    }
  }
  return out;
}
