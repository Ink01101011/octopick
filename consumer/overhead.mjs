// Time whole processes that make the same calls through the installed package and through the same source inlined
// as one module beside the script. The inlined arm runs twice (A/A). Arms are interleaved in rotated order.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [root, project, tsc, runsText] = process.argv.slice(2);
const runs = Number(runsText);
assert.ok(Number.isSafeInteger(runs) && runs >= 40, 'n must be 40 or more');

const source = ['types', 'rows', 'postings', 'project', 'route', 'delta']
  .map((name) => readFileSync(join(root, 'src', name + '.ts'), 'utf8').replace(/^import .*\n/gm, ''))
  .join('\n');
assert.ok(!/ from '/.test(source), 'the inlined module still imports');
writeFileSync(join(project, 'inline.ts'), source);
execFileSync(process.execPath, [tsc, '--target', 'ES2022', '--lib', 'ES2022', '--module', 'NodeNext', '--strict', join(project, 'inline.ts')],
  { cwd: join(project, '..'), stdio: 'inherit' });

const workloads = {
  // Start and one call: the share of the start is at its largest.
  start: `const index = new DeltaIndex();
index.upsert({ id: 'a', terms: [['memory', 1]] });
process.stdout.write(JSON.stringify(route({ kind: 'lexical', query: 'memory' }, { lexical: (r) => index.lexical([r.query]) })));`,
  // 1,000 documents, 200 searches, 200 projections.
  calls: `const index = new DeltaIndex();
for (let i = 0; i < 1000; i++) {
  index.upsert({ id: 'd' + i, terms: [['all', 1], ['t' + (i % 50), 2], ['u' + (i % 7), 1]], refs: ['r' + (i % 20)] });
}
let sum = 0;
for (let q = 0; q < 200; q++) {
  sum += route({ kind: 'lexical', query: 't' + (q % 50), k: 5 }, { lexical: (r) => index.lexical([r.query], r.k) }).value.length;
  sum += projectRuns([[q, 20, 1], [500 + q, 10, 2]], 1000).ids.length + index.related('r' + (q % 20)).length;
}
process.stdout.write(String(sum));`,
};
const specifiers = { package: 'octopick', inline: './inline.js' };
for (const [workload, body] of Object.entries(workloads)) {
  for (const [form, specifier] of Object.entries(specifiers)) {
    writeFileSync(join(project, `${workload}-${form}.mjs`),
      `import { DeltaIndex, projectRuns, route } from '${specifier}';\n${body}\n`);
  }
}

function time(file) {
  const start = process.hrtime.bigint();
  const result = spawnSync(process.execPath, [file], { cwd: project, encoding: 'utf8' });
  const ms = Number(process.hrtime.bigint() - start) / 1e6;
  assert.equal(result.status, 0, result.stderr);
  return [ms, result.stdout];
}

let failed = false;
console.log(`consumer: overhead, node ${process.version}, n=${runs} per arm, ms of the whole process`);
for (const workload of Object.keys(workloads)) {
  const arms = [['inline', 'inline'], ['inline A/A', 'inline'], ['package', 'package']]
    .map(([name, form]) => ({ name, file: join(project, `${workload}-${form}.mjs`), times: [] }));
  const output = time(arms[0].file)[1];
  for (const arm of arms) assert.equal(time(arm.file)[1], output, 'the arms give different results');
  for (let round = 0; round < runs; round++) {
    for (let i = 0; i < arms.length; i++) {
      const arm = arms[(round + i) % arms.length];
      arm.times.push(time(arm.file)[0]);
    }
  }
  const at = (arm, share) => [...arm.times].sort((a, b) => a - b)[Math.ceil(share * runs) - 1];
  const base = arms[0];
  for (const arm of arms) {
    const [p50, p95] = [at(arm, 0.5), at(arm, 0.95)];
    const [d50, d95] = [(p50 / at(base, 0.5) - 1) * 100, (p95 / at(base, 0.95) - 1) * 100];
    if (arm.name === 'package' && (d50 >= 10 || d95 >= 10)) failed = true;
    console.log(`  ${workload.padEnd(5)}  ${arm.name.padEnd(10)}  p50 ${p50.toFixed(2)} (${d50.toFixed(1)}%)`
      + `  p95 ${p95.toFixed(2)} (${d95.toFixed(1)}%)`);
  }
}
if (failed) {
  console.log('consumer: the package is 10% or more slower than the inlined source');
  process.exit(1);
}
