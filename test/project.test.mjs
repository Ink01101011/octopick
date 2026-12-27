import test from 'node:test';
import assert from 'node:assert/strict';
import { projectRuns } from 'octopick';
import { projections } from './border-cases.mjs';

for (const [name, args, expected] of projections) {
  test('projectRuns: ' + name, () => {
    const before = structuredClone(args);
    assert.deepEqual(projectRuns(...args), expected);
    assert.deepEqual(args, before);
  });
}

test('projectRuns: no row is visited before the limit is checked', () => {
  const rows = Number.MAX_SAFE_INTEGER;
  assert.equal(projectRuns([[0, 1e6, 1]], 1e6), null);
  // Would never end, or run out of memory, if it went row by row.
  assert.equal(projectRuns([[0, rows, 1]], rows), null);
  assert.equal(projectRuns([[0, 1, 1, 5, rows - 5, 1]], rows), null);
  assert.deepEqual(projectRuns([[0, rows, 0]], rows), { ids: [], runs: [[]] });
});

test('projectRuns: the answer shares nothing with the input', () => {
  const run = Object.freeze([1, 2, 3]);
  const got = projectRuns(Object.freeze([run, run]), 10);
  got.runs[0].push(9);
  assert.deepEqual(got.runs[1], [0, 2, 3]);
  assert.deepEqual(run, [1, 2, 3]);
});

// A seeded generator: every run of the test sees the same cases.
function generator(seed) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { chance: (share) => next() < share, below: (end) => Math.floor(next() * end) };
}

function randomRun({ chance, below }, rowCount) {
  if (chance(0.15)) return [];
  const weights = [0, 0.1, 1, 1, 2, 3, 7.25];
  if (chance(0.05)) return [0, rowCount, weights[below(7)]];
  if (chance(0.1)) return [below(rowCount), 1, 1 + below(3)];
  const run = [];
  const gap = 1 + below(12);
  let row = below(gap);
  while (row < rowCount) {
    const count = Math.min(rowCount - row, chance(0.7) ? 1 : 1 + below(5));
    run.push(row, count, weights[below(7)]);
    row += count + (chance(0.3) ? 0 : below(gap)); // 0: the next part touches this one
  }
  return run;
}

// Row by row, with nothing of the implementation: [distinct rows, weight of each row in each run].
function expand(runs, rowCount) {
  const table = runs.map((run) => {
    const weights = new Array(rowCount).fill(0);
    for (let j = 0; j < run.length; j += 3) weights.fill(run[j + 2], run[j], run[j] + run[j + 1]);
    return weights;
  });
  const rows = [];
  for (let row = 0; row < rowCount; row++) if (table.some((weights) => weights[row] > 0)) rows.push(row);
  return [rows, table];
}

// BM25 with the statistics of the whole corpus, whatever rows `lengths` and `runs` hold.
function score(corpus, lengths, runs) {
  const scores = new Float64Array(lengths.length);
  runs.forEach((run, term) => {
    const idf = Math.log(1 + (corpus.rowCount - corpus.df[term] + 0.5) / (corpus.df[term] + 0.5));
    for (let j = 0; j < run.length; j += 3) {
      const weight = run[j + 2];
      if (weight === 0) continue;
      for (let row = run[j]; row < run[j] + run[j + 1]; row++) {
        scores[row] += (idf * (weight * 2.2)) / (weight + 1.2 * (0.25 + (0.75 * lengths[row]) / corpus.average));
      }
    }
  });
  return scores;
}

const ranked = (scores) => [...scores.keys()].filter((row) => scores[row] > 0).sort((a, b) => scores[b] - scores[a] || a - b);

test('projectRuns: scores and order of the full rows, bit for bit, in 5,000 random cases', () => {
  const random = generator(20261227);
  const met = { dense: 0, sparse: 0, none: 0, one: 0, all: 0, emptyRun: 0, weightless: 0, touching: 0, share0: 0, share1: 0, tie: 0 };
  for (let i = 0; i < 5000; i++) {
    const rowCount = 1 + random.below([1, 4, 30, 120][random.below(4)]);
    const runs = Array.from({ length: random.below(6) }, () => randomRun(random, rowCount));
    const maxShare = [0, 1, 1, 1, 0.3, 0.5, 0.29][random.below(7)];
    const before = structuredClone(runs);
    const got = projectRuns(runs, rowCount, maxShare);
    assert.deepEqual(runs, before);

    const [rows, table] = expand(runs, rowCount);
    if (rows.length > Math.floor(rowCount * maxShare)) {
      assert.equal(got, null);
      met.dense++;
      continue;
    }
    assert.deepEqual(got.ids, rows);
    // Same parts, same weights, on the new positions.
    const parts = runs.map((run) => {
      const kept = [];
      for (let j = 0; j < run.length; j += 3) if (run[j + 2] > 0) kept.push(rows.indexOf(run[j]), run[j + 1], run[j + 2]);
      return kept;
    });
    assert.deepEqual(got.runs, parts);

    const lengths = Array.from({ length: rowCount }, () => 1 + random.below(4));
    const corpus = {
      rowCount,
      average: lengths.reduce((a, b) => a + b, 0) / rowCount,
      df: table.map((weights) => weights.filter((weight) => weight > 0).length),
    };
    const full = score(corpus, lengths, runs);
    const own = score(corpus, rows.map((row) => lengths[row]), got.runs);
    assert.deepEqual(own, Float64Array.from(rows, (row) => full[row]));
    const order = ranked(full);
    assert.deepEqual(ranked(own).map((at) => rows[at]), order);

    met.sparse++;
    if (rows.length === 0) met.none++;
    if (rows.length === 1) met.one++;
    if (rows.length === rowCount) met.all++;
    if (runs.some((run) => run.length === 0)) met.emptyRun++;
    if (runs.some((run) => run.some((value, j) => j % 3 === 2 && value === 0))) met.weightless++;
    if (runs.some((run) => run.some((row, j) => j > 0 && j % 3 === 0 && row === run[j - 3] + run[j - 2]))) met.touching++;
    if (maxShare === 0) met.share0++;
    if (maxShare === 1) met.share1++;
    if (order.some((row, at) => at > 0 && full[row] === full[order[at - 1]])) met.tie++;
  }
  for (const [kind, times] of Object.entries(met)) assert.ok(times >= 100, `${kind}: only ${times} cases`);
});

test('projectRuns: one damaged value anywhere gives null', () => {
  const random = generator(7);
  const damage = [
    [NaN, Infinity, -1, 0.5, 2 ** 53, null, undefined, '1', true, [], {}],
    [NaN, Infinity, -1, 0, 1.5, 2 ** 53, null, undefined, '1', true, [], {}],
    [NaN, Infinity, -Infinity, -1, null, undefined, '1', true, [], {}],
  ];
  for (let i = 0; i < 300; i++) {
    const runs = Array.from({ length: 1 + random.below(4) }, () => randomRun(random, 60));
    const run = runs[random.below(runs.length)];
    if (run.length === 0) continue;
    const j = random.below(run.length);
    for (const value of damage[j % 3]) {
      const kept = run[j];
      run[j] = value;
      assert.equal(projectRuns(runs, 60, 1), null, `${String(value)} at ${j}`);
      run[j] = kept;
    }
  }
});
