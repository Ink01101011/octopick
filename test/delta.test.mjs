import test from 'node:test';
import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { DeltaIndex } from 'octopick';
import { answers, held, refusals, searches } from './border-cases.mjs';

function filled() {
  const index = new DeltaIndex();
  for (const document of held) assert.equal(index.upsert(document), false);
  return index;
}

const TERMS = ['cat', 'dog', ...held.flatMap((d) => d.terms.map(([t]) => t))];
const REFS = ['two', ...held.flatMap((d) => d.refs ?? [])];
const IDS = ['new', ...held.map((d) => d.id)];
const state = (index) => ({
  size: index.size,
  totalLength: index.totalLength,
  has: IDS.map((id) => index.has(id)),
  df: TERMS.map((term) => index.df(term)),
  related: REFS.map((ref) => index.related(ref)),
  lexical: TERMS.map((term) => index.lexical([term], 100)),
});

/** The same formula over the documents themselves. */
function scan(documents, terms, k = 10) {
  const maps = documents.map((d) => ({ id: d.id, terms: new Map(d.terms) }));
  const lengthOf = (d) => [...d.terms.values()].reduce((a, b) => a + b, 0);
  const average = maps.reduce((sum, d) => sum + lengthOf(d), 0) / maps.length || 1;
  const hits = [];
  for (const d of maps) {
    let score = 0;
    for (const term of new Set(terms)) {
      const weight = d.terms.get(term);
      if (weight === undefined) continue;
      const df = maps.filter((other) => other.terms.has(term)).length;
      const idf = Math.log(1 + (maps.length - df + 0.5) / (df + 0.5));
      score += idf * (weight * 2.2) / (weight + 1.2 * (1 - 0.75 + 0.75 * lengthOf(d) / average));
    }
    if (score > 0) hits.push({ id: d.id, score });
  }
  return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, k);
}

const sortedIds = (ids) => [...ids].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const naming = (documents, ref) => sortedIds(documents.filter((d) => (d.refs ?? []).includes(ref)).map((d) => d.id));

/** The whole walk level by level, then cut: an id is left out when the cut or the depth took it. */
function walkScan(documents, start, { maxDepth, maxNodes }) {
  const depths = new Map();
  let level = [start];
  for (let depth = 1; level.length > 0; depth++) {
    const next = [];
    for (const ref of level) {
      for (const id of naming(documents, ref)) {
        if (depths.has(id)) continue;
        depths.set(id, depth);
        next.push(id);
      }
    }
    level = next;
  }
  const ids = [...depths].filter(([, depth]) => depth <= maxDepth).map(([id]) => id).slice(0, maxNodes);
  return { ids, truncated: ids.length < depths.size };
}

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

function graph(edges) {
  const index = new DeltaIndex();
  for (const [id, ...refs] of edges) index.upsert({ id, terms: [], refs });
  return index;
}

for (const [name, method, args, message] of refusals) {
  test('DeltaIndex refuses, and stays as it was: ' + name, () => {
    const index = filled();
    const before = state(index);
    assert.throws(() => index[method](...args), (error) => {
      assert.equal(error.constructor, TypeError);
      assert.equal(error.message, message);
      return true;
    });
    assert.deepEqual(state(index), before);
  });
}

test('DeltaIndex answers for unusual ids, terms and refs', () => {
  const index = filled();
  assert.equal(index.size, 7);
  assert.equal(index.totalLength, 18);
  for (const [name, method, args, expected] of answers) assert.deepEqual(index[method](...args), expected, name);
  for (const args of searches) assert.deepEqual(index.lexical(...args), scan(held, ...args));
});

test('DeltaIndex validates a query also when it is empty', () => {
  const index = new DeltaIndex();
  assert.throws(() => index.lexical([1]), { name: 'TypeError', message: 'invalid term' });
  assert.throws(() => index.lexical([], -1), { name: 'TypeError', message: 'invalid k' });
  assert.deepEqual(index.lexical(['cat']), []);
});

test('DeltaIndex.upsert says whether the id was there', () => {
  const index = new DeltaIndex();
  assert.equal(index.upsert({ id: 'a', terms: [] }), false);
  assert.equal(index.upsert({ id: 'a', terms: [] }), true);
  assert.equal(index.delete('a'), true);
  assert.equal(index.upsert({ id: 'a', terms: [] }), false);
});

test('DeltaIndex keeps no input and gives out no part of itself', () => {
  const index = new DeltaIndex();
  const document = { id: 'a', terms: [['cat', 1]], refs: ['one'] };
  const before = structuredClone(document);
  index.upsert(document);
  assert.deepEqual(document, before);
  document.terms[0][1] = 9;
  document.terms.push(['dog', 1]);
  document.refs.push('two');
  index.related('one').push('b');
  index.lexical(['cat'])[0].id = 'b';
  assert.equal(index.totalLength, 1);
  assert.equal(index.df('dog'), 0);
  assert.deepEqual(index.related('one'), ['a']);
  assert.deepEqual(index.related('two'), []);
  assert.equal(index.lexical(['cat'])[0].id, 'a');
});

test('DeltaIndex does not grow when documents come and go', () => {
  const index = new DeltaIndex();
  for (let i = 0; i < 1000; i++) {
    index.upsert({ id: 'id' + i, terms: [['cat', 1], ['only' + i, 1]], refs: ['one', 'ref' + i] });
    index.upsert({ id: 'id' + i, terms: [['dog', 1], ['later' + i, 1]], refs: ['two'] });
    index.delete('id' + i);
  }
  for (const [name, held] of Object.entries(index)) {
    if (typeof held === 'object') assert.ok((held.size ?? held.length) <= 1, name);
  }
});

test('DeltaIndex replaces a document at the largest total length', () => {
  const index = new DeltaIndex();
  const most = Number.MAX_SAFE_INTEGER;
  index.upsert({ id: 'a', terms: [['cat', most]] });
  assert.equal(index.upsert({ id: 'a', terms: [['cat', most - 1]] }), true);
  assert.equal(index.totalLength, most - 1);
});

test('DeltaIndex answers as a scan of all documents does, after 500 random series', () => {
  const names = ['a', 'b', 'c', 'd', 'e', '__proto__', 'constructor', '\ud800', '\ue000', '\u{1f419}', 'id1', 'id10', 'id2'];
  const words = ['cat', 'dog', 'owl', 'ant', '__proto__', 'toString', '\ud83d', '\uffff'];
  for (let seed = 0; seed < 500; seed++) {
    const int = random(seed);
    const some = (from, most) => [...new Set(Array.from({ length: int(most + 1) }, () => from[int(from.length)]))];
    const index = new DeltaIndex();
    const kept = new Map();
    const steps = 10 + int(50);
    for (let step = 0; step < steps; step++) {
      const id = names[int(names.length)];
      if (int(4) === 0) {
        assert.equal(index.delete(id), kept.delete(id));
      } else {
        // Few weights and lengths, so that many scores are equal.
        const document = { id, terms: some(words, 5).map((term) => [term, 1 + int(2)]), refs: some(names, 3) };
        assert.equal(index.upsert(document), kept.has(id));
        kept.set(id, document);
      }
      if (step % 10 !== 0 && step !== steps - 1) continue;
      const documents = [...kept.values()];
      const at = `seed ${seed} step ${step}`;
      assert.equal(index.size, documents.length, at);
      assert.equal(index.totalLength, documents.reduce((sum, d) => sum + d.terms.reduce((a, [, w]) => a + w, 0), 0), at);
      for (const word of words) assert.equal(index.df(word), documents.filter((d) => d.terms.some(([t]) => t === word)).length, at);
      for (const name of names) {
        assert.equal(index.has(name), kept.has(name), at);
        assert.deepEqual(index.related(name), naming(documents, name), at);
        const limits = { maxDepth: int(5), maxNodes: int(names.length + 2) };
        assert.deepEqual(index.walk(name, limits), walkScan(documents, name, limits), at);
      }
      for (const terms of [[words[int(8)]], some(words, 3), words]) {
        for (const k of [1, 1 + int(4), documents.length, 1e9]) {
          assert.deepEqual(index.lexical(terms, k), documents.length === 0 ? [] : scan(documents, terms, k), at);
        }
      }
      const rebuilt = new DeltaIndex();
      for (const document of documents.reverse()) rebuilt.upsert(document);
      assert.deepEqual(rebuilt.lexical(words, 1e9), index.lexical(words, 1e9), at);
    }
  }
});

test('DeltaIndex.lexical keeps the best k in any order of the scores', () => {
  const orders = { rising: (i) => i, falling: (i) => 300 - i, equal: () => 1, mixed: (i) => (i * 7) % 11 };
  for (const [name, order] of Object.entries(orders)) {
    const documents = Array.from({ length: 300 }, (_, i) => ({ id: 'id' + (i * 77) % 300, terms: [['cat', 1 + order(i)], ['x' + i % 3, 1]] }));
    const index = new DeltaIndex();
    for (const document of documents) index.upsert(document);
    for (const k of [1, 2, 3, 10, 299, 300, 301, 1e9]) {
      assert.deepEqual(index.lexical(['cat'], k), scan(documents, ['cat'], k), `${name} ${k}`);
      assert.deepEqual(index.lexical(['x1', 'cat', 'x2'], k), scan(documents, ['x1', 'cat', 'x2'], k), `${name} ${k}`);
    }
  }
});

test('DeltaIndex.lexical answers as a scan does when nearly all documents hold a term', () => {
  const shares = [1, 0.98, 0.9, 0.5, 0.5, 0.2, 0.05];
  for (let seed = 0; seed < 200; seed++) {
    const int = random(seed);
    // Weights that differ much, differ little, or are equal: then very many documents tie.
    const heaviest = [1, 2, 1000][seed % 3];
    const make = (i) => {
      const terms = shares.flatMap((share, t) => (int(1000) < share * 1000 ? [['t' + t, 1 + int(heaviest)]] : []));
      return { id: 'id' + i, terms };
    };
    const documents = Array.from({ length: 20 + int(130) }, (_, i) => make(i));
    const index = new DeltaIndex();
    for (const document of documents) index.upsert(document);
    for (let i = 0; i < 20; i++) {
      const at = int(documents.length);
      documents[at] = make(at);
      index.upsert(documents[at]);
    }
    for (let i = 0; i < 8; i++) {
      const terms = Array.from({ length: 2 + int(4) }, () => 't' + int(shares.length));
      const k = [1, 3, 10, 1 + int(documents.length)][i % 4];
      assert.deepEqual(index.lexical(terms, k), scan(documents, terms, k), `seed ${seed} ${terms} ${k}`);
    }
  }
});

test('DeltaIndex.lexical keeps the best k of a number of scores that a prime divides', () => {
  for (const count of [7907, 7919, 2 * 7919]) {
    const index = new DeltaIndex();
    for (let i = 0; i < count; i++) index.upsert({ id: 'id' + i, terms: [['cat', count - i]] });
    const all = index.lexical(['cat'], count);
    assert.equal(all.length, count);
    assert.deepEqual(index.lexical(['cat'], 10), all.slice(0, 10));
    assert.deepEqual(index.lexical(['cat'], 1000), all.slice(0, 1000));
  }
});

test('DeltaIndex.lexical looks up few more entries than its terms have postings', (t) => {
  const range = (count, make) => Array.from({ length: count }, (_, i) => make(i));
  const int = random(1);
  const word = () => 'w' + Math.floor(1000 ** (int(1e6) / 1e6));
  const pairs = (count, bits) => range(count, (j) => 'p' + j + ((bits >> j) & 1));
  const most = [...'bcde'];
  const cases = {
    // Very many documents tie, so that none can be left out.
    ties: [range(1000, (i) => ['all', 'also', 'r' + (i % 100)]), ['all', 'also', ...range(100, (i) => 'r' + i)], [10]],
    'ties, few postings of the rare terms': [
      range(1000, (i) => [...'abcdefgh', 'r' + (i % 100)]), [...'abcdefgh', ...range(100, (i) => 'r' + i)], [10],
    ],
    // Each document holds one term of every pair, so that nearly all tie. The pairs hold 5 of 12 and 5 of 11 postings.
    'ties, 5 of 12 in rare terms': [range(960, (i) => [...'abcdefg', ...pairs(5, i)]), [...'abcdefg', ...pairs(5, 0), ...pairs(5, 31)], [10]],
    'short, ties': [range(960, (i) => [...'abcdef', ...pairs(5, i)]), [...'abcdef', ...pairs(5, 0), ...pairs(5, 31)], [10]],
    'short, terms in nine of ten': [
      range(400, (i) => ['a', ...most.filter((_, j) => (i + j * 3) % 10 < 9), ...pairs(4, i)]), ['a', ...most, ...pairs(4, 0), ...pairs(4, 15)], [10],
    ],
    words: [range(600, () => [...new Set(range(30, word))]), [...new Set(range(200, word))], [10, 100, 500]],
  };
  const get = Map.prototype.get;
  for (const [name, [texts, terms, ks]] of Object.entries(cases)) {
    const documents = texts.map((words, i) => ({ id: 'id' + i, terms: words.map((term) => [term, 1]) }));
    const index = new DeltaIndex();
    for (const document of documents) index.upsert(document);
    const postings = terms.reduce((sum, term) => sum + index.df(term), 0);
    const limit = postings * (terms.length <= 16 ? 1.6 : 1.25) + terms.length;
    for (const k of ks) {
      let lookups = 0;
      const counted = t.mock.method(Map.prototype, 'get', function (key) {
        lookups++;
        return get.call(this, key);
      });
      const hits = index.lexical(terms, k);
      counted.mock.restore();
      assert.ok(lookups > 0 && lookups <= limit, `${name} ${k}: ${lookups} for ${postings}`);
      assert.deepEqual(hits, scan(documents, terms, k), `${name} ${k}`);
    }
  }
});

test('DeltaIndex.walk: cycles, self reference, diamond', () => {
  const all = { maxDepth: 9, maxNodes: 9 };
  const cycle = graph([['a', 'c'], ['b', 'a'], ['c', 'b']]);
  assert.deepEqual(cycle.walk('a', all), { ids: ['b', 'c', 'a'], truncated: false });
  assert.deepEqual(cycle.walk('a', { maxDepth: 3, maxNodes: 3 }), { ids: ['b', 'c', 'a'], truncated: false });
  assert.deepEqual(cycle.walk('a', { maxDepth: 2, maxNodes: 9 }), { ids: ['b', 'c'], truncated: true });
  assert.deepEqual(graph([['a', 'a']]).walk('a', { maxDepth: 1, maxNodes: 1 }), { ids: ['a'], truncated: false });
  const diamond = graph([['z', 'top'], ['b', 'top'], ['end', 'b', 'z'], ['c', 'z']]);
  assert.deepEqual(diamond.walk('top', all), { ids: ['b', 'z', 'end', 'c'], truncated: false });
});

test('DeltaIndex.walk says truncated only when an id was left out', () => {
  const chain = graph([['b', 'a'], ['c', 'b'], ['d', 'c', 'b']]);
  assert.deepEqual(chain.walk('a', { maxDepth: 0, maxNodes: 9 }), { ids: [], truncated: true });
  assert.deepEqual(chain.walk('d', { maxDepth: 0, maxNodes: 0 }), { ids: [], truncated: false });
  assert.deepEqual(chain.walk('a', { maxDepth: 9, maxNodes: 0 }), { ids: [], truncated: true });
  assert.deepEqual(chain.walk('a', { maxDepth: 1, maxNodes: 1 }), { ids: ['b'], truncated: true });
  assert.deepEqual(chain.walk('a', { maxDepth: 9, maxNodes: 2 }), { ids: ['b', 'c'], truncated: true });
  // The last level names only ids that are in the answer.
  assert.deepEqual(chain.walk('a', { maxDepth: 2, maxNodes: 3 }), { ids: ['b', 'c', 'd'], truncated: false });
});

test('DeltaIndex.walk takes the first ids of a document that very many name', () => {
  const index = new DeltaIndex();
  const count = 100_000;
  for (let i = 0; i < count; i++) index.upsert({ id: 'n' + (i * 7919) % count, terms: [], refs: ['hub', 'n0'] });
  const first = ['n0', 'n1', 'n10', 'n100', 'n1000', 'n10000', 'n10001', 'n10002', 'n10003', 'n10004'];
  assert.deepEqual(index.walk('hub', { maxDepth: 3, maxNodes: 10 }), { ids: first, truncated: true });
  assert.deepEqual(index.walk('hub', { maxDepth: 3, maxNodes: 1000 }).ids, index.related('hub').slice(0, 1000));
  const all = index.walk('hub', { maxDepth: 1, maxNodes: count });
  // Not deepEqual: the difference of two lists of this size takes all memory to print.
  assert.equal(all.truncated, false);
  assert.ok(isDeepStrictEqual(all.ids, index.related('hub')));
});
