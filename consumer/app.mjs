// A JavaScript consumer of the installed package.
import assert from 'node:assert/strict';
import { DeltaIndex, PostingTable, projectRuns, route, RowTable } from 'octopick';
import { FileIndex } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

const index = new DeltaIndex();
assert.equal(index.upsert({ id: 'a.md', terms: [['memory', 2]], refs: ['docs'] }), false);
assert.equal(index.upsert({ id: 'b.md', terms: [['memory', 1], ['search', 1]] }), false);
assert.equal(index.size, 2);
assert.equal(index.totalLength, 4);
assert.equal(index.df('memory'), 2);
assert.deepEqual(index.related('docs'), ['a.md']);
assert.deepEqual(index.lexical(['search']).map((hit) => hit.id), ['b.md']);
assert.deepEqual(projectRuns([[3, 1, 2]], 10), { ids: [3], runs: [[0, 1, 2]] });
assert.equal(projectRuns([[0, 9, 1]], 10), null);
assert.deepEqual(route({ kind: 'exact', query: 'a.md' }, { exact: (r) => index.has(r.query) }), { route: 'exact', value: true });
assert.throws(() => index.upsert({ id: '', terms: [] }), TypeError);
assert.equal(index.delete('a.md'), true);
assert.equal(index.size, 1);

const rows = new RowTable();
assert.equal(rows.add('a.md'), 0);
assert.equal(rows.row('a.md'), 0);
const postings = new PostingTable();
assert.deepEqual(postings.change(0, [], [['memory', 2]]), ['memory']);
assert.deepEqual(postings.runs('memory'), [0, 1, 2]);

// The file index reads the disk: imported here, not called.
for (const value of [FileIndex, nodeFileHost]) assert.equal(typeof value, 'function');
console.log('consumer: JavaScript passed');
