// node table.mjs: the tables of README.md from results/core.jsonl.
import { readFileSync } from 'node:fs';

const lines = readFileSync(new URL('results/core.jsonl', import.meta.url), 'utf8').trim().split('\n').map(line => JSON.parse(line));
const SELECTIVE = ['exact', 'narrow', 'medium', 'related (0.5% of documents)', 'projection 4% of rows', 'projection 20% of rows', 'one change'];

const cells = new Map();
for (const line of lines) {
  const key = [line.row, line.lang, line.size].join('|');
  if (!cells.has(key)) cells.set(key, {});
  cells.get(key)[line.arm] = line;
}

const ms = v => Number(v.toPrecision(3)).toString();
const times = v => v.toFixed(2);

/** Selective rows from 1,000 documents on: half the time of base or less. Every other row: at most 10% more. */
function verdict(row, size, p50, p95, noise) {
  if (row === 'build') return ['-', ''];
  const limit = size > 100 && SELECTIVE.includes(row) ? 0.5 : 1.1;
  const worst = limit === 0.5 ? p50 : Math.max(p50, p95);
  const by = worst === p50 ? 'p50' : 'p95';
  // A ratio nearer to the limit than base is to itself says nothing either way.
  const open = Math.abs(worst - limit) <= limit * noise ? ', within A/A' : '';
  return [`<= ${limit.toFixed(2)}`, (worst <= limit ? 'met' : `MISSED (${by})`) + open];
}

console.log('| Row | Runtime | Documents | n | base p50 ms | A/A p50, p95 | new p50 ms | new/base p50 | new/base p95 | prototype p50 ms | new/prototype p50 | Target | Verdict |');
console.log('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
for (const arms of cells.values()) {
  const { base, base2, new: fresh, proto } = arms;
  if (base === undefined) continue;
  const p50 = fresh.p50_ms / base.p50_ms;
  const p95 = fresh.p95_ms / base.p95_ms;
  const aa = [base2.p50_ms / base.p50_ms - 1, base2.p95_ms / base.p95_ms - 1];
  // For `build` base is the prototype itself.
  const old = proto ?? base;
  const percent = v => `${v >= 0 ? '+' : ''}${(v * 100).toFixed(0)}%`;
  console.log(`| ${[base.row, base.lang, base.size.toLocaleString('en-US'), fresh.n, ms(base.p50_ms), aa.map(percent).join(', '),
    ms(fresh.p50_ms), times(p50), times(p95), ms(old.p50_ms), times(fresh.p50_ms / old.p50_ms),
    ...verdict(base.row, base.size, p50, p95, Math.abs(aa[0]))].join(' | ')} |`);
}

const heap = new Map();
for (const line of lines.filter(l => l.row === 'heap')) {
  const key = [line.lang, line.size].join('|');
  if (!heap.has(key)) heap.set(key, { new: [], proto: [] });
  heap.get(key)[line.arm].push(line.mb);
}
console.log('\n| Runtime | Documents | prototype MB | DeltaIndex MB | DeltaIndex/prototype |');
console.log('|---|---|---|---|---|');
const mean = values => values.reduce((s, v) => s + v, 0) / values.length;
for (const [key, held] of heap) {
  const [lang, size] = key.split('|');
  console.log(`| ${lang} | ${Number(size).toLocaleString('en-US')} | ${held.proto.join(', ')} | ${held.new.join(', ')} | ${times(mean(held.new) / mean(held.proto))} |`);
}
