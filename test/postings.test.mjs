import test from 'node:test';
import assert from 'node:assert/strict';
import { PostingTable, RowTable } from 'octopick';

const LONE = '\ud800';
const PRIVATE_USE = '\ue000';
const ASTRAL = '\u{1f419}';
const MOST = Number.MAX_SAFE_INTEGER;
const TERMS = ['cat', 'dog', '__proto__', 'constructor', LONE, PRIVATE_USE, ASTRAL];
const hole = (...values) => { const out = [...values]; out.length += 1; return out; };
const refuses = (call, message, name) => assert.throws(call, (error) => {
  assert.equal(error.constructor, TypeError, name);
  assert.equal(error.message, message, name);
  return true;
}, name);

function random(seed) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return (n) => Math.floor(next() * n);
}

/** The entries for rows[row] = Map of term to weight, written down row by row. */
function rebuild(rows) {
  const runs = new Map();
  rows.forEach((terms, row) => {
    for (const [term, weight] of terms) {
      const run = runs.get(term) ?? [];
      runs.set(term, run);
      const n = run.length;
      if (n > 0 && run[n - 3] + run[n - 2] === row && run[n - 1] === weight) run[n - 2] += 1;
      else run.push(row, 1, weight);
    }
  });
  return [...runs].sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

test('RowTable gives the lowest free row first', () => {
  const table = new RowTable();
  assert.deepEqual(['a', 'b', 'c', 'd', 'e'].map((id) => table.add(id)), [0, 1, 2, 3, 4]);
  assert.equal(table.add('c'), 2);
  assert.deepEqual(['d', 'a', 'c', 'x'].map((id) => table.delete(id)), [3, 0, 2, -1]);
  assert.deepEqual([table.size, table.rowCount], [2, 5]);
  assert.deepEqual(table.entries(), [null, 'b', null, null, 'e']);
  assert.deepEqual(['a', 'b', 'e', '', 'toString'].map((id) => table.row(id)), [-1, 1, 4, -1, -1]);
  assert.deepEqual([0, 1, 5, MOST].map((row) => table.id(row)), [null, 'b', null, null]);
  assert.deepEqual(['x', 'a', 'y', 'z'].map((id) => table.add(id)), [0, 2, 3, 5]);
  assert.equal(table.delete(''), -1);
});

test('RowTable goes through entries and back, free rows included', () => {
  for (const ids of [[], [null], [null, 'a', null, '__proto__', LONE, ASTRAL, null]]) {
    const table = RowTable.from(ids);
    assert.deepEqual(table.entries(), ids);
    assert.equal(table.rowCount, ids.length);
    assert.equal(table.size, ids.filter((id) => id !== null).length);
    const free = ids.flatMap((id, row) => (id === null ? [row] : []));
    assert.deepEqual([...free, null].map((_, i) => table.add('new' + i)), [...free, ids.length]);
  }
});

test('RowTable.from answers null for damaged ids', () => {
  for (const ids of [null, 'ab', {}, ['a', 'a'], ['a', null, 'a'], [''], [1], [undefined], hole('a'), [['a']]]) {
    assert.equal(RowTable.from(ids), null);
  }
});

test('RowTable refuses, keeps no input and gives out no part of itself', () => {
  const ids = ['a', null];
  const table = RowTable.from(ids);
  for (const id of [null, undefined, 1]) for (const method of ['row', 'add', 'delete']) refuses(() => table[method](id), 'invalid id');
  refuses(() => table.add(''), 'invalid id');
  for (const row of [-1, 0.5, NaN, '0', null, 2 ** 53]) refuses(() => table.id(row), 'invalid row');
  ids[0] = 'b';
  table.entries()[0] = 'c';
  assert.deepEqual(table.entries(), ['a', null]);
});

test('RowTable keeps rows as a plain list does, over random series', () => {
  for (let seed = 0; seed < 100; seed++) {
    const int = random(seed);
    let table = new RowTable();
    const ids = [];
    for (let step = 0; step < 200; step++) {
      const id = 'id' + int(40);
      const at = ids.indexOf(id);
      if (int(100) < (step % 100 < 50 ? 70 : 30)) {
        const free = ids.indexOf(null);
        const row = at >= 0 ? at : free >= 0 ? free : ids.length;
        assert.equal(table.add(id), row);
        ids[row] = id;
      } else {
        assert.equal(table.delete(id), at);
        if (at >= 0) ids[at] = null;
      }
      if (int(50) === 0) table = RowTable.from(table.entries());
      assert.equal(table.row(id), ids.indexOf(id));
    }
    assert.deepEqual(table.entries(), ids);
    assert.equal(table.size, ids.filter((id) => id !== null).length);
  }
});

const RUN = [2, 3, 1, 5, 1, 2, 8, 2, 1];
// [name, row, weight before, weight after, run after]
const changes = [
  ['splits a part', 3, 1, 5, [2, 1, 1, 3, 1, 5, 4, 1, 1, 5, 1, 2, 8, 2, 1]],
  ['takes the middle out', 3, 1, 0, [2, 1, 1, 4, 1, 1, 5, 1, 2, 8, 2, 1]],
  ['shortens at the front', 2, 1, 0, [3, 2, 1, 5, 1, 2, 8, 2, 1]],
  ['shortens at the end', 4, 1, 0, [2, 2, 1, 5, 1, 2, 8, 2, 1]],
  ['moves a row to the next part', 4, 1, 2, [2, 2, 1, 4, 2, 2, 8, 2, 1]],
  ['moves a row to the part before', 5, 2, 1, [2, 4, 1, 8, 2, 1]],
  ['takes a part out', 5, 2, 0, [2, 3, 1, 8, 2, 1]],
  ['grows a part at its end', 6, 0, 2, [2, 3, 1, 5, 2, 2, 8, 2, 1]],
  ['grows a part at its front', 7, 0, 1, [2, 3, 1, 5, 1, 2, 7, 3, 1]],
  ['adds before the first', 0, 0, 1, [0, 1, 1, ...RUN]],
  ['adds after the last', 11, 0, 1, [...RUN, 11, 1, 1]],
  ['grows the last', 10, 0, 1, [2, 3, 1, 5, 1, 2, 8, 3, 1]],
  ['adds between', 6, 0, 9, [2, 3, 1, 5, 1, 2, 6, 1, 9, 8, 2, 1]],
  ['same weight', 3, 1, 1, RUN],
  ['row 0 written as -0', -0, 0, 1, [0, 1, 1, ...RUN]],
];
for (const [name, row, before, after, run] of changes) {
  test('PostingTable.change: ' + name, () => {
    const table = PostingTable.from([['cat', RUN]]);
    const changed = table.change(row, before ? ['cat'] : [], after ? [['cat', after]] : []);
    assert.deepEqual(changed, before === after ? [] : ['cat']);
    assert.deepEqual(table.entries(), [['cat', run]]);
    assert.deepEqual(table.runs('cat'), run);
  });
}

test('PostingTable.change joins both neighbours into one part', () => {
  const table = PostingTable.from([['cat', [0, 2, 1, 3, 2, 1]]]);
  assert.deepEqual(table.change(2, [], [['cat', 1]]), ['cat']);
  assert.deepEqual(table.runs('cat'), [0, 5, 1]);
  assert.equal(table.df('cat'), 5);
});

test('PostingTable drops a term without rows, and sorts what it answers', () => {
  const table = new PostingTable();
  const all = TERMS.map((term) => [term, 1]);
  const sorted = [LONE, ASTRAL, PRIVATE_USE];
  assert.deepEqual(table.change(4, [], all).slice(-3), sorted);
  assert.deepEqual(table.entries().map(([term]) => term), ['__proto__', 'cat', 'constructor', 'dog', ...sorted]);
  assert.deepEqual(table.change(4, TERMS, [['dog', 1]]), ['__proto__', 'cat', 'constructor', ...sorted]);
  assert.deepEqual(table.entries(), [['dog', [4, 1, 1]]]);
  assert.deepEqual([table.df('cat'), table.df('toString'), table.runs('cat')], [0, 0, []]);
  assert.deepEqual(table.change(4, ['dog'], []), ['dog']);
  assert.deepEqual(table.entries(), []);
  assert.deepEqual(table.change(4, [], []), []);
});

test('PostingTable.from: any order of terms, neighbours of one weight joined', () => {
  assert.deepEqual(PostingTable.from([]).entries(), []);
  const table = PostingTable.from([['b', [-0, 1, 2, 1, 2, 2, 3, 1, 1, 5, 1, 1]], ['a', [1, 1, 1]]]);
  assert.deepEqual(table.entries(), [['a', [1, 1, 1]], ['b', [0, 3, 2, 3, 1, 1, 5, 1, 1]]]);
});

// A table checks `before` in one way for its first changes and in another way after them.
const used = (table, row) => {
  for (let i = 0; i < 10; i++) {
    assert.deepEqual(table.change(row, [], [['tmp', 1]]), ['tmp']);
    assert.deepEqual(table.change(row, ['tmp'], []), ['tmp']);
  }
  return table;
};

test('PostingTable takes a part of very many rows', () => {
  const fresh = () => PostingTable.from([['cat', [1, MOST - 1, 1]], ['dog', [MOST - 1, 1, 1]]]);
  for (const table of [fresh(), used(fresh(), 0)]) {
    assert.equal(table.df('cat'), MOST - 1);
    assert.deepEqual(table.change(MOST - 1, ['cat', 'dog'], [['dog', 1]]), ['cat']);
    assert.deepEqual(table.entries(), [['cat', [1, MOST - 2, 1]], ['dog', [MOST - 1, 1, 1]]]);
  }
});

test('PostingTable.from answers null for damaged entries', () => {
  const good = [0, 1, 1];
  const damaged = [
    null, 'ab', {}, [null], ['ab'], hole(['a', good]), [['a']], [['a', good, 1]], [['', good]], [[1, good]],
    [['a', good], ['a', good]], [['a', null]], [['a', 'abc']], [['a', {}]], [['a', good], ['b', [0, 1, NaN]]],
  ];
  for (const run of [
    [], [0], [0, 1], [0, 1, 1, 2], hole(0, 1), [-1, 1, 1], [0.5, 1, 1], [NaN, 1, 1], ['0', 1, 1], [2 ** 53, 1, 1], [0, 0, 1], [0, -1, 1],
    [0, 1.5, 1], [0, null, 1], [null, 1, 1], [0, true, 1], [0.5, 1.5, 1], [0, 1, 0], [0, 1, -1], [0, 1, 1.5], [0, 1, Infinity], [0, 1, '1'], [0, 1, 2 ** 53], [1, MOST, 1],
    [2, 1, 1, 1, 1, 1], [0, 1, 1, 1, 1, 0], [0, 2, 1, 1, 1, 1], [0, 2, 1, 1, 1, 2],
  ]) damaged.push([['a', run]]);
  for (const entries of damaged) assert.equal(PostingTable.from(entries), null, JSON.stringify(entries));
});

const stored = [['cat', [0, 3, 1]], ['dog', [1, 1, 2]], ['emu', [1, 2, 1]]];
const refusals = [
  ['row: below 0', [-1, [], []], 'invalid row'],
  ['row: a fraction', [0.5, [], []], 'invalid row'],
  ['row: text', ['1', [], []], 'invalid row'],
  ['row: no room for its end', [MOST, [], []], 'invalid row'],
  ['before: null', [1, null, []], 'invalid before'],
  ['before: text', [1, 'cat', []], 'invalid before'],
  ['before: a number', [1, [1], []], 'invalid term'],
  ['before: an empty term', [1, [''], []], 'invalid term'],
  ['before: a hole', [1, hole('cat', 'dog', 'emu'), []], 'invalid term'],
  ['before: a term twice', [0, ['cat', 'cat'], []], 'invalid term'],
  ['before: a term nobody has', [1, ['cat', 'dog', 'emu', 'toString'], []], 'invalid before'],
  ['before: a term of another row', [0, ['cat', 'dog'], []], 'invalid before'],
  ['before: a term left out', [1, ['cat', 'dog'], [['cat', 5]]], 'invalid before'],
  ['before: a term left out that comes again', [1, ['cat', 'dog'], [['emu', 1]]], 'invalid before'],
  ['before: empty for a row in use', [2, [], [['fox', 1]]], 'invalid before'],
  ['before: a row nobody uses', [7, ['cat'], []], 'invalid before'],
  ['after: null', [1, ['cat', 'dog', 'emu'], null], 'invalid after'],
  ['after: text', [1, ['cat', 'dog', 'emu'], 'cat'], 'invalid after'],
  ['after: an entry of text', [1, ['cat', 'dog', 'emu'], ['ab']], 'invalid term entry'],
  ['after: an entry too long', [1, ['cat', 'dog', 'emu'], [['cat', 1, 1]]], 'invalid term entry'],
  ['after: a hole', [1, ['cat', 'dog', 'emu'], hole(['cat', 1])], 'invalid term entry'],
  ['after: an empty term', [1, ['cat', 'dog', 'emu'], [['', 1]]], 'invalid term'],
  ['after: a term twice', [1, ['cat', 'dog', 'emu'], [['cat', 1], ['cat', 2]]], 'invalid term'],
  ['after: weight 0', [1, ['cat', 'dog', 'emu'], [['fox', 1], ['cat', 0]]], 'invalid weight'],
  ['after: weight is a fraction', [1, ['cat', 'dog', 'emu'], [['cat', 1.5]]], 'invalid weight'],
  ['after: weight is 2^53', [1, ['cat', 'dog', 'emu'], [['cat', 2 ** 53]]], 'invalid weight'],
  ['after: weight is text', [1, ['cat', 'dog', 'emu'], [['cat', '1']]], 'invalid weight'],
];
for (const [name, args, message] of refusals) {
  test('PostingTable refuses, and stays as it was: ' + name, () => {
    for (const table of [PostingTable.from(stored), used(PostingTable.from(stored), 9)]) {
      refuses(() => table.change(...args), message);
      assert.deepEqual(table.entries(), stored);
      assert.deepEqual(table.change(1, ['emu', 'cat', 'dog'], [['cat', 1]]), ['dog', 'emu']);
      assert.deepEqual(table.entries(), [['cat', [0, 3, 1]], ['emu', [2, 1, 1]]]);
    }
  });
}

test('PostingTable refuses a term that is not text', () => {
  const table = PostingTable.from(stored);
  for (const term of [1, null, undefined]) for (const method of ['df', 'runs']) refuses(() => table[method](term), 'invalid term');
});

test('PostingTable keeps no input and gives out no part of itself', () => {
  const entries = structuredClone(stored);
  const table = PostingTable.from(entries);
  entries[0][1][0] = 9;
  table.runs('cat')[0] = 9;
  table.entries()[0][1][0] = 9;
  assert.deepEqual(table.entries(), stored);
  const before = ['cat', 'dog', 'emu'];
  const after = [['dog', 3], ['cat', 1]];
  table.change(1, before, after);
  assert.deepEqual([before, after], [['cat', 'dog', 'emu'], [['dog', 3], ['cat', 1]]]);
});

const text = (value) => JSON.stringify(value);
test('PostingTable equals a rebuild after every one of 500 series of 200 changes', () => {
  for (let seed = 0; seed < 500; seed++) {
    const int = random(1000 + seed);
    const weights = 1 + int(3);
    const names = 4 + int(20);
    let rows = new RowTable();
    let table = new PostingTable();
    const model = [];
    let was = [];
    for (let step = 0; step < 200; step++) {
      const id = 'id' + int(names);
      const add = int(100) < (step % 100 < 60 ? 75 : 25);
      if (!add && rows.row(id) < 0) continue;
      const row = add ? rows.add(id) : rows.delete(id);
      const old = model[row] ?? new Map();
      const now = new Map();
      if (add) for (const term of TERMS) if (int(2) === 0) now.set(term, old.has(term) && int(2) === 0 ? old.get(term) : 1 + int(weights));
      if (int(10) === 0) {
        const wrong = TERMS.filter((term) => old.has(term) !== (int(3) === 0));
        if (wrong.length !== old.size || wrong.some((term) => !old.has(term))) {
          refuses(() => table.change(row, wrong, [...now]), 'invalid before');
        }
      }
      const changed = table.change(row, [...old.keys()].reverse(), [...now]);
      model[row] = now;
      const is = rebuild(model);
      const [a, b] = [new Map(was), new Map(is)];
      assert.equal(text(table.entries()), text(is));
      assert.equal(text(changed), text([...TERMS].sort().filter((term) => text(a.get(term)) !== text(b.get(term)))));
      was = is;
      if (int(40) === 0) {
        table = PostingTable.from(table.entries());
        rows = RowTable.from(rows.entries());
      }
    }
    for (const term of TERMS) assert.equal(table.df(term), model.filter((terms) => terms.has(term)).length);
  }
});

test('16 tables hold the entries of one table, split', () => {
  const int = random(7);
  const shard = (term) => Number(term.slice(1)) % 16;
  const one = new PostingTable();
  const shards = Array.from({ length: 16 }, () => new PostingTable());
  const held = [];
  for (let step = 0; step < 2000; step++) {
    const row = int(100);
    const before = held[row] ?? [];
    const after = int(5) === 0 ? [] : [...new Set(Array.from({ length: 12 }, () => 't' + int(int(2) ? 10 : 200)))].map((t) => [t, 1 + int(2)]);
    const changed = one.change(row, before, after);
    const parts = shards.map((table, i) =>
      table.change(row, before.filter((t) => shard(t) === i), after.filter(([t]) => shard(t) === i)));
    assert.deepEqual(parts.flat().sort(), changed);
    held[row] = after.map(([t]) => t);
  }
  const whole = one.entries();
  shards.forEach((table, i) => assert.deepEqual(table.entries(), whole.filter(([t]) => shard(t) === i)));
});
