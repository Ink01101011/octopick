// node core.mjs --proto <dir> --size <documents> --rows <group,...> [--n <samples>]
// One JSON line for each row and arm. Arms: base (dense scan, rebuild, or the first prototype for build),
// base2 (the same again: A/A), new, and proto (the first prototype). Every sample is checked against base.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { DeltaIndex, projectRuns } from 'octopick';
import { document, lengths, shapes, texts } from './corpus.mjs';

const { values: options } = parseArgs({
  options: { proto: { type: 'string' }, size: { type: 'string' }, rows: { type: 'string' }, n: { type: 'string' } },
});
if (!options.proto || !options.size || !options.rows) throw new Error('--proto, --size and --rows are required');
const Proto = await import(pathToFileURL(resolve(options.proto, 'index.js')));
const size = Number(options.size);
const wanted = options.rows.split(',');
const date = new Date().toLocaleDateString('sv');

/**
 * arms: {name, per, prepare(k) -> input, run(input) -> output, answer(output) -> what must equal base}.
 * A sample is one call of `run`, divided by `per` operations; arms take turns at going first.
 */
function row(name, issue, samples, arms) {
  const n = Number(options.n ?? samples);
  const warm = Math.ceil(n / 3);
  const times = arms.map(() => []);
  for (let k = 0; k < warm + n; k++) {
    const answers = [];
    for (let j = 0; j < arms.length; j++) {
      const a = (k + j) % arms.length;
      const arm = arms[a];
      const input = arm.prepare(k);
      const start = performance.now();
      const output = arm.run(input);
      const spent = performance.now() - start;
      answers[a] = arm.answer(output);
      if (k >= warm) times[a].push(spent / arm.per);
    }
    for (let a = 1; a < arms.length; a++) assert.deepStrictEqual(answers[a], answers[0], `${name}: ${arms[a].name}`);
  }
  arms.forEach((arm, a) => {
    const sorted = times[a].sort((x, y) => x - y);
    const at = q => Number(sorted[Math.min(n - 1, Math.floor(n * q))].toPrecision(5));
    console.log(JSON.stringify({
      row: name, issue, lang: 'node', size, arm: arm.name, n, per: arm.per, p50_ms: at(0.5), p95_ms: at(0.95),
      version: process.versions.node, date,
    }));
  });
}

const input = (i, rev) => document(i, size, rev);
/** The prototype takes a Map of terms. */
const protoInput = d => ({ id: d.id, terms: new Map(d.terms), refs: d.refs });
function build(Index, documents) {
  const index = new Index();
  for (const d of documents) index.upsert(d);
  return index;
}

const documents = () => Array.from({ length: size }, (_, i) => input(i, 0));
/** What a program without an index keeps: the documents themselves. */
const stored = d => ({ id: d.id, terms: new Map(d.terms), refs: new Set(d.refs), length: d.terms.reduce((s, t) => s + t[1], 0) });

function denseLexical(docs, total, terms, k = 10) {
  const df = terms.map(() => 0);
  for (const doc of docs) for (let t = 0; t < terms.length; t++) if (doc.terms.has(terms[t])) df[t]++;
  const average = total / docs.length;
  const idf = df.map(count => Math.log(1 + (docs.length - count + 0.5) / (count + 0.5)));
  const hits = [];
  for (const doc of docs) {
    let score = 0;
    for (let t = 0; t < terms.length; t++) {
      const weight = doc.terms.get(terms[t]);
      if (weight !== undefined) score += idf[t] * (weight * 2.2) / (weight + 1.2 * (0.25 + 0.75 * doc.length / average));
    }
    if (score > 0) hits.push({ id: doc.id, score });
  }
  return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, k);
}

/** `count` operations in one sample; the answer is what each of them gave. */
function batch(name, count, one) {
  return {
    name, per: count,
    prepare: k => k,
    run: k => {
      const out = new Array(count);
      for (let i = 0; i < count; i++) out[i] = one(k * count + i);
      return out;
    },
    answer: out => out,
  };
}

function queries() {
  const list = documents();
  const docs = list.map(stored);
  const total = docs.reduce((s, d) => s + d.length, 0);
  const index = build(DeltaIndex, list);
  const proto = build(Proto.DeltaIndex, list.map(protoInput));
  const small = size <= 1000;
  const run = (group, name, samples, count, dense, fresh, old) => {
    if (!wanted.includes(group)) return;
    row(name, 3, samples, [batch('base', count, dense), batch('base2', count, dense), batch('new', count, fresh), batch('proto', count, old)]);
  };
  const lexical = (group, samples, count, terms) => run(group, group, samples, count,
    q => denseLexical(docs, total, terms(q)), q => index.lexical(terms(q)), q => proto.lexical(terms(q)));
  const exact = q => `id${q * 7919 % size}`;
  run('exact', 'exact', 101, small ? 1000 : 100,
    q => { const id = exact(q); for (const d of docs) if (d.id === id) return true; return false; },
    q => index.has(exact(q)), q => proto.exact(exact(q)));
  lexical('narrow', 101, 20, q => [`rare${q * 7 % Math.min(size, 1000)}`]);
  lexical('medium', size >= 100000 ? 41 : 101, small ? 10 : 1, q => [`mid${q % 20}`, `w${q % 977}`]);
  lexical('broad', size >= 100000 ? 21 : 101, small ? 10 : 1, q => ['common', `half${q % 2}`]);
  lexical('miss', 101, 20, q => [`none${q}`, 'absent']);
  const scan = ref => docs.filter(d => d.refs.has(ref)).map(d => d.id).sort();
  run('related', 'related (0.5% of documents)', 101, small ? 20 : 2,
    q => scan(`file${q % 200}`), q => index.related(`file${q % 200}`), q => proto.related(`file${q % 200}`));
  run('related', 'related (hub, 10% of documents)', size >= 100000 ? 41 : 101, small ? 10 : 1,
    () => scan('hub'), () => index.related('hub'), () => proto.related('hub'));
}

function manyTerms() {
  const { documents: list, query } = texts(size);
  const docs = list.map(stored);
  const total = docs.reduce((s, d) => s + d.length, 0);
  const index = build(DeltaIndex, list);
  const proto = build(Proto.DeltaIndex, list.map(protoInput));
  for (const k of [10, 1000]) {
    const dense = () => denseLexical(docs, total, query, k);
    row(`many terms (300), k ${k}`, 3, size >= 10000 ? 15 : 41, [batch('base', 1, dense), batch('base2', 1, dense),
      batch('new', 1, () => index.lexical(query, k)), batch('proto', 1, () => proto.lexical(query, k))]);
  }
}

function builds() {
  const list = documents();
  const old = list.map(protoInput);
  const samples = size >= 100000 ? 7 : size >= 10000 ? 15 : 41;
  const count = size <= 1000 ? 5 : 1;
  const check = index => [index.size, index.totalLength, index.lexical(['mid3', 'w5'])];
  const arm = (name, Index, inputs) => ({
    name, per: count, prepare: () => inputs,
    run: docs => { let index; for (let i = 0; i < count; i++) index = build(Index, docs); return index; },
    answer: check,
  });
  row('build', 3, samples, [arm('base', Proto.DeltaIndex, old), arm('base2', Proto.DeltaIndex, old), arm('new', DeltaIndex, list)]);
}

function changes() {
  const samples = size >= 100000 ? 7 : size >= 10000 ? 15 : 41;
  const changed = Math.min(50, size);
  /** The documents of sample `k`: `changed` of them at a new revision, each another one. */
  const batchOf = k => Array.from({ length: changed }, (_, i) => [(k * changed + i) % size, k + 1]);
  const probe = index => [index.size, index.totalLength, index.lexical(['rev1', 'rev2', 'mid3'])];
  // Rebuild: the caller keeps the documents, puts one change in and indexes all of them again. One change per sample,
  // with the same documents as the other arms: the rest of the batch is put in before the clock starts.
  const rebuild = name => {
    const list = documents();
    return {
      name, per: 1,
      prepare: k => { for (const [i, rev] of batchOf(k)) list[i] = input(i, rev); return list; },
      run: docs => build(DeltaIndex, docs),
      answer: probe,
    };
  };
  const delta = (name, Index, convert) => {
    const index = build(Index, documents().map(convert));
    return {
      name, per: changed,
      prepare: k => batchOf(k).map(([i, rev]) => convert(input(i, rev))),
      run: docs => { for (const d of docs) index.upsert(d); return index; },
      answer: probe,
    };
  };
  row('one change', 3, samples, [rebuild('base'), rebuild('base2'), delta('new', DeltaIndex, d => d), delta('proto', Proto.DeltaIndex, protoInput)]);
}

/** A consumer that scores a pool of rows with its own BM25: every row of the pool gets a length norm and is looked at. */
function score(rows, rowLengths, names, runs, idf, average) {
  const norms = new Array(rows);
  const scores = new Array(rows);
  for (let i = 0; i < rows; i++) {
    norms[i] = 1.2 * (0.25 + 0.75 * rowLengths[i] / average);
    scores[i] = 0;
  }
  for (let t = 0; t < runs.length; t++) {
    const run = runs[t];
    for (let j = 0; j < run.length; j += 3) {
      const weight = run[j + 2];
      const end = run[j] + run[j + 1];
      for (let i = run[j]; i < end; i++) scores[i] += idf[t] * (weight * 2.2) / (weight + norms[i]);
    }
  }
  const hits = [];
  for (let i = 0; i < rows; i++) if (scores[i] > 0) hits.push([names[i], scores[i]]);
  return hits.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, 10);
}

function projections() {
  const rowLengths = lengths(size);
  const names = Array.from({ length: size }, (_, i) => `id${i}`);
  const average = rowLengths.reduce((s, v) => s + v, 0) / size;
  const samples = size >= 100000 ? 21 : 101;
  const count = size <= 1000 ? 10 : 1;
  for (const [name, runs] of Object.entries(shapes(size))) {
    const idf = runs.map(run => {
      let df = 0;
      for (let j = 1; j < run.length; j += 3) df += run[j];
      return Math.log(1 + (size - df + 0.5) / (df + 0.5));
    });
    const dense = () => score(size, rowLengths, names, runs, idf, average);
    const over = (ids, projected) => score(ids.length, ids.map(r => rowLengths[r]), ids.map(r => names[r]), projected, idf, average);
    const fresh = () => {
      const p = projectRuns(runs, size);
      return p === null ? dense() : over(p.ids, p.runs);
    };
    const map = new Map(runs.map((run, t) => [`t${t}`, run]));
    const old = () => {
      const p = Proto.projectRuns(map, size);
      return p === null ? dense() : over(p.ids, Array.from(p.runs.values()));
    };
    row(name, 2, samples, [batch('base', count, dense), batch('base2', count, dense), batch('new', count, fresh), batch('proto', count, old)]);
  }
}

if (wanted.some(g => ['exact', 'narrow', 'medium', 'broad', 'miss', 'related'].includes(g))) queries();
if (wanted.includes('many')) manyTerms();
if (wanted.includes('build')) builds();
if (wanted.includes('change')) changes();
if (wanted.includes('projection')) projections();
