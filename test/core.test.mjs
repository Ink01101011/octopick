import test from 'node:test';
import assert from 'node:assert/strict';
import { route, projectRuns, DeltaIndex } from 'octopick';

test('route distinguishes missing backend from no hit', () => {
  assert.equal(route({ kind: 'exact', query: 'x' }, { exact: () => null }).value, null);
  assert.equal(route({ kind: 'semantic', query: 'x', fallback: 'lexical' }, { lexical: () => [] }).route, 'lexical');
  assert.throws(() => route({ kind: 'semantic', query: 'x' }, {}), /unsupported/);
  assert.throws(() => route({ kind: '__proto__', query: 'x' }, {}), /invalid/);
});

test('projection preserves posting order and rejects invalid or dense runs', () => {
  assert.deepEqual(projectRuns([[1, 2, 3], [7, 1, 2]], 10), { ids: [1, 2, 7], runs: [[0, 2, 3], [2, 1, 2]] });
  assert.equal(projectRuns([[1, 9, 1]], 10), null);
  assert.equal(projectRuns([[2, 1, 3, 1, 1, 1]], 10), null);
  assert.equal(projectRuns([[0, 11, 1]], 10), null);
});

test('delta update, removal and exact adjacency', () => {
  const d = new DeltaIndex();
  d.upsert({ id: 'a', terms: [['cat', 1]], refs: ['one'] });
  d.upsert({ id: 'b', terms: [['cat', 2]], refs: ['two'] });
  assert.equal(d.df('cat'), 2);
  assert.equal(d.lexical(['cat'])[0].id, 'b');
  d.upsert({ id: 'a', terms: [['dog', 1]], refs: ['two'] });
  assert.equal(d.df('cat'), 1);
  assert.deepEqual(d.related('one'), []);
  assert.deepEqual(d.related('two'), ['a', 'b']);
  assert.equal(d.delete('a'), true);
  assert.equal(d.has('a'), false);
});
