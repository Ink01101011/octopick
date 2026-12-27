// node --expose-gc memory.mjs --impl new|proto --size <documents> [--proto <dir>]
// One number per process: the heap that the index holds after a forced collection.
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { document } from './corpus.mjs';

const { values: options } = parseArgs({ options: { impl: { type: 'string' }, size: { type: 'string' }, proto: { type: 'string' } } });
const isProto = options.impl === 'proto';
const { DeltaIndex } = await import(isProto ? pathToFileURL(resolve(options.proto, 'index.js')) : 'octopick');
const size = Number(options.size);
if (!['new', 'proto'].includes(options.impl) || !(size > 0) || !globalThis.gc) throw new Error('see the first line of this file');

const used = () => { for (let i = 0; i < 4; i++) globalThis.gc(); return process.memoryUsage().heapUsed; };
const before = used();
const index = new DeltaIndex();
for (let i = 0; i < size; i++) {
  const d = document(i, size);
  index.upsert(isProto ? { id: d.id, terms: new Map(d.terms), refs: d.refs } : d);
}
const bytes = used() - before;
if (index.size !== size) throw new Error('documents lost');
console.log(JSON.stringify({
  row: 'heap', issue: 3, lang: 'node', size, arm: options.impl, n: 1, mb: Number((bytes / 1e6).toFixed(2)),
  version: process.versions.node, date: new Date().toLocaleDateString('sv'),
}));
