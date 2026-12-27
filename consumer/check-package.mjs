// What the tarball holds: the built form of each source file, CHANGELOG, LICENSE, README and package.json, and no local path.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const [root, packReport, emitted] = process.argv.slice(2);
const report = JSON.parse(readFileSync(packReport, 'utf8'));
const pack = Array.isArray(report) ? report[0] : Object.values(report)[0];

// A declaration file is for the compiler only: nothing is built from it.
const sources = readdirSync(join(root, 'src'), { recursive: true })
  .filter((name) => name.endsWith('.ts') && !name.endsWith('.d.ts'));
const built = sources.flatMap((name) => [name.replace(/\.ts$/, '.js'), name.replace(/\.ts$/, '.d.ts')]);
const expected = ['CHANGELOG.md', 'LICENSE', 'README.md', 'package.json', ...built.map((name) => 'dist/' + name)].sort();
assert.deepEqual(pack.files.map((f) => f.path).sort(), expected, 'files in the tarball');

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) {
  assert.equal(manifest[field], undefined, field);
}

// The tarball's text is the root files plus what the compiler emits from `src/`; `emitted` is that same output.
const texts = ['CHANGELOG.md', 'LICENSE', 'README.md', 'package.json', ...sources.map((name) => join('src', name))].map((n) => join(root, n));
texts.push(...built.map((name) => join(emitted, name)));
const local = /(?<![\w.])\/(Users|home|private|var\/folders|tmp)\/|[A-Za-z]:\\|file:\/\//;
for (const file of texts) {
  const text = readFileSync(file, 'utf8');
  assert.ok(!text.includes(root) && !local.test(text), 'local path in ' + relative(root, file));
}

console.log(`consumer: ${pack.filename}: ${pack.files.length} files, ${pack.size} B packed, ${pack.unpackedSize} B unpacked`);
for (const file of pack.files) console.log(`  ${String(file.size).padStart(6)}  ${file.path}`);
