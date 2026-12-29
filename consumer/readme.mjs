// Run the README's examples against the installed package: each `ts` block must print the `text` block after it.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [readme, project, tsc] = process.argv.slice(2);
const text = readFileSync(readme, 'utf8');
const examples = [...text.matchAll(/^```ts\n([\s\S]*?)^```\n\s*^```text\n([\s\S]*?)^```$/gm)];
assert.equal(examples.length, [...text.matchAll(/^```ts$/gm)].length, 'a ts example without its output');
for (const kind of ['exact', 'lexical', 'related', 'semantic']) {
  assert.ok(examples.some(([, code]) => code.includes(`kind: "${kind}"`)), 'no example for ' + kind);
}

const dir = join(project, 'readme');
mkdirSync(dir);
const names = examples.map((_, i) => `example${i + 1}`);
examples.forEach(([, code], i) => writeFileSync(join(dir, names[i] + '.ts'), code));
// The files that the file index example reads: the README's own commands make them.
const setups = [...text.matchAll(/^```sh\n(mkdir docs\n[\s\S]*?)^```$/gm)];
assert.equal(setups.length, 1, 'the commands that make the example files');
execFileSync('sh', ['-ec', setups[0][1]], { cwd: dir });
writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
  extends: '../tsconfig.json',
  compilerOptions: { rootDir: '.', outDir: 'out' },
  files: ['../globals.d.ts', ...names.map((name) => name + '.ts')],
}));
execFileSync(process.execPath, [tsc, '-p', dir], { stdio: 'inherit' });
examples.forEach(([, , expected], i) => {
  const printed = execFileSync(process.execPath, [join(dir, 'out', names[i] + '.js')], { cwd: dir, encoding: 'utf8' });
  assert.equal(printed.trimEnd(), expected.trimEnd(), 'README example ' + (i + 1));
});
console.log(`consumer: ${examples.length} README examples passed`);
