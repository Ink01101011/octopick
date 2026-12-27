// node fixtures/generate.mjs [folder]: write the fixture files, here or into the folder. The inputs are fixed; the answers are
// those of the built package on this machine. Files in another folder are for this machine alone: they also hold the cases
// whose order hangs on the last bits of the scores.
import fs from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DeltaIndex } from 'octopick';
import * as border from '../test/border-cases.mjs';
import { NEAR, encode, isNear, run } from './run.mjs';

const IS_RECORDED = process.argv[2] === undefined;
const FOLDER = IS_RECORDED ? fileURLToPath(new URL('.', import.meta.url)) : resolve(process.argv[2]);
fs.mkdirSync(FOLDER, { recursive: true });

let state = 20261227;
function random() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
}
const int = (n) => Math.floor(random() * n);
const pick = (list) => list[int(list.length)];
const some = (list, share) => list.filter(() => random() < share);

const LARGEST = Number.MAX_SAFE_INTEGER;
const NAMES = ['a', 'b', 'cat', 'dog', '__proto__', 'constructor', 'toString', '\ud800', '\udc19', '\ue000', '\uffff', '\u{1f419}', 'é', 'e\u0301', '\0', '1', '01'];
const WRONG = [NaN, -0, Infinity, -1, 1.5, 2 ** 53, null, undefined, '', '1', true, [], {}];

/**
 * Whether the order of a search hangs on the last bits of its scores, which another processor or system library may give
 * otherwise: two scores as near as the tolerance of the recorded ones, unless both come from the same numbers.
 */
function hangsOnBits({ steps }) {
  const index = new DeltaIndex();
  const held = new Map();
  for (const [call, args] of steps) {
    try {
      if (call === 'upsert' || call === 'document') {
        const document = call === 'upsert' ? args[0] : { id: args[0], terms: args[1] };
        index.upsert(document);
        held.set(document.id, document.terms);
      } else if (call === 'delete' && index.delete(args[0])) {
        held.delete(args[0]);
      } else if (call === 'lexical') {
        const from = (id) => {
          const weights = new Map(held.get(id));
          const parts = [...new Set(args[0])].filter((term) => weights.has(term)).map((term) => [index.df(term), weights.get(term)]);
          return JSON.stringify([parts, [...weights.values()].reduce((sum, weight) => sum + weight, 0)]);
        };
        const hits = index.lexical(args[0], Number.MAX_SAFE_INTEGER);
        for (let i = 1; i < hits.length; i++) {
          if (isNear(hits[i - 1].score, hits[i].score) && from(hits[i - 1].id) !== from(hits[i].id)) return true;
        }
      }
    } catch (error) {
      if (!(error instanceof TypeError)) throw error;
    }
  }
  return false;
}

let refused = 0;
/** The next case of `make` that can be recorded. */
function recordable(make) {
  for (;;) {
    const item = make();
    if (!hangsOnBits(item)) return item;
    refused++;
    if (!IS_RECORDED) return item;
  }
}

function write(file, cases) {
  const bad = IS_RECORDED && cases.find((item) => ['DeltaIndex', 'corpus'].includes(item.of) && hangsOnBits(item));
  if (bad) throw new Error(`${file}, ${bad.name}: the order of a search hangs on scores within ${NEAR}`);
  const lines = cases.map(({ name, of, steps }) => {
    const item = { name, of, steps: steps.map(([call, args]) => [call, args === null ? null : encode(args)]) };
    const answers = run(item);
    item.steps.forEach((step, i) => step.push(answers[i]));
    // Lone surrogates as escapes: the file is valid UTF-8 for every reader.
    return JSON.stringify(item).replace(/[\u007f-\uffff]/g, (unit) => '\\u' + unit.charCodeAt(0).toString(16).padStart(4, '0'));
  });
  fs.writeFileSync(join(FOLDER, file), '[\n' + lines.join(',\n') + '\n]\n');
}

// projectRuns
const one = (name, args) => ({ name, of: 'projectRuns', steps: [['projectRuns', args]] });
function randomRun(rows) {
  const run = [];
  let at = 0;
  while (at < rows && random() < 0.85) {
    at += int(5);
    const count = 1 + int(3);
    run.push(at, count, pick([0, 1, 2, 0.1, 1 / 3, 3, -0]));
    at += count;
  }
  return run;
}
const projections = border.projections.map(([name, args]) => one(name, args));
projections.push(one('the share without a third argument', [[[0, 30, 1]], 100]), one('one row over that share', [[[0, 31, 1]], 100]));
for (let i = 0; i < 400; i++) {
  const rows = pick([0, 1, 5, 30, 100]);
  const runs = Array.from({ length: int(5) }, () => randomRun(rows));
  if (random() < 0.2 && runs.length > 0 && runs[0].length > 0) runs[0][int(runs[0].length)] = pick(WRONG);
  projections.push(one('random ' + i, random() < 0.8 ? [runs, rows + 8, pick([0, 0.1, 0.29, 0.3, 0.5, 1])] : [runs, rows + 8]));
}
write('projection.json', projections);

// RowTable
const rowSteps = (length) => Array.from({ length }, () => pick([
  () => ['add', [pick(NAMES)]], () => ['add', [pick(NAMES)]], () => ['delete', [pick(NAMES)]], () => ['row', [pick(NAMES)]],
  () => ['id', [int(9)]], () => ['size', null], () => ['rowCount', null], () => ['entries', []],
])());
const rows = [
  { name: 'the lowest free row first', of: 'RowTable', steps: [
    ...['a', 'b', 'c', 'd'].map((id) => ['add', [id]]), ['delete', ['c']], ['delete', ['a']], ['entries', []], ['add', ['e']], ['add', ['f']], ['add', ['g']], ['entries', []],
  ] },
  { name: 'stored rows', of: 'RowTable', steps: [['from', [['a', null, 'b', null]]], ['size', null], ['rowCount', null], ['add', ['c']], ['id', [3]], ['entries', []]] },
  { name: 'damaged stored rows', of: 'RowTable', steps: [null, 'ab', ['a', 'a'], ['a', ''], [1], [undefined]].map((ids) => ['from', [ids]]) },
];
for (const call of ['add', 'delete', 'row', 'id']) {
  rows.push({ name: 'refused: ' + call, of: 'RowTable', steps: [['add', ['a']], ...WRONG.map((value) => [call, [value]]), ['entries', []]] });
}
for (let i = 0; i < 60; i++) rows.push({ name: 'random ' + i, of: 'RowTable', steps: [...rowSteps(40), ['entries', []]] });
write('rows.json', rows);

// PostingTable
/** Changes of rows that keep `held` (row to its terms) true. */
function change(held, row, terms) {
  const before = held.get(row) ?? [];
  held.set(row, terms.map(([term]) => term));
  return ['change', [row, before, terms]];
}
const weighted = (terms, most) => terms.map((term) => [term, 1 + int(most)]);
const postings = [
  { name: 'neighbours of one weight are one part', of: 'PostingTable', steps: [
    ['change', [1, [], [['cat', 2]]]], ['change', [3, [], [['cat', 2]]]], ['change', [2, [], [['cat', 2]]]], ['runs', ['cat']], ['df', ['cat']],
    ['change', [2, ['cat'], [['cat', 5]]]], ['runs', ['cat']], ['change', [2, ['cat'], []]], ['entries', []],
  ] },
  { name: 'stored postings', of: 'PostingTable', steps: [
    ['from', [[['dog', [0, 1, 1, 1, 2, 1]], ['cat', [5, 2, 3]]]]], ['entries', []], ['df', ['dog']], ['runs', ['bird']], ['change', [6, ['cat'], [['dog', 1]]]], ['entries', []],
  ] },
  { name: 'damaged stored postings', of: 'PostingTable', steps: [
    null, 'ab', [null], [['cat']], [['cat', []]], [['', [0, 1, 1]]], [['cat', [0, 1]]], [['cat', [0, 1, 0]]], [['cat', [2, 1, 1, 1, 1, 1]]],
    [['cat', [0, 1, 1]], ['cat', [1, 1, 1]]], [['cat', [0, LARGEST, 1, LARGEST, 1, 1]]], [['cat', '011']],
    ...WRONG.flatMap((value) => [[['cat', [value, 1, 1]]], [['cat', [0, value, 1]]], [['cat', [0, 1, value]]]]),
  ].map((entries) => ['from', [entries]]) },
  { name: 'refused changes', of: 'PostingTable', steps: [
    ['change', [1, [], [['cat', 1], ['dog', 2]]]],
    ...WRONG.flatMap((value) => [['change', [value, [], []]], ['change', [1, value, []]], ['change', [2, [], value]], ['change', [2, [], [['cat', value]]]], ['change', [2, [], [[value, 1]]]], ['change', [1, [value, 'cat'], []]]]),
    ['change', [1, ['cat'], []]], ['change', [1, ['cat', 'cat'], []]], ['change', [2, ['cat'], []]], ['change', [2, [], [['cat', 1], ['cat', 1]]]], ['change', [LARGEST, [], [['cat', 1]]]],
    ['runs', [1]], ['df', [null]], ['entries', []],
  ] },
];
for (let i = 0; i < 80; i++) {
  const held = new Map();
  const steps = Array.from({ length: 30 }, () => change(held, int(12), weighted(some(NAMES.slice(0, 7), 0.4), 3)));
  postings.push({ name: 'random ' + i, of: 'PostingTable', steps: [...steps, ['df', ['cat']], ['runs', ['dog']], ['entries', []]] });
}
write('postings.json', postings);

// DeltaIndex
const hold = border.held.map((document) => ['upsert', [document]]);
const whole = [['size', null], ['totalLength', null], ['lexical', [['cat', 'dog'], 99]], ['related', ['one']]];
const documents = [
  { name: 'an empty index', of: 'DeltaIndex', steps: [...whole, ['has', ['a']], ['df', ['cat']], ['walk', ['one', { maxDepth: 3, maxNodes: 3 }]]] },
  { name: 'answers', of: 'DeltaIndex', steps: [...hold, ...border.answers.map(([, call, args]) => [call, args]), ...border.searches.map((args) => ['lexical', args]), ...whole] },
  { name: 'a graph with a cycle', of: 'DeltaIndex', steps: [
    ...[['a', ['b']], ['b', ['c']], ['c', ['a']], ['d', ['a', 'b']], ['e', ['d']]].map(([id, refs]) => ['upsert', [{ id, terms: [], refs }]]),
    ...[0, 1, 2, 3, 9].flatMap((maxDepth) => [0, 1, 2, 4, 9].map((maxNodes) => ['walk', ['a', { maxDepth, maxNodes }]])),
    ['delete', ['d']], ['walk', ['a', { maxDepth: 9, maxNodes: 9 }]], ['related', ['a']],
  ] },
  ...border.refusals.map(([name, call, args]) => ({ name: 'refused: ' + name, of: 'DeltaIndex', steps: [...hold.slice(0, 3), [call, args], ...whole] })),
];
const document = (id) => {
  const made = { id, terms: weighted(some(NAMES, 0.25), 9) };
  if (random() < 0.7) made.refs = some(NAMES, 0.15);
  return made;
};
for (let i = 0; i < 60; i++) {
  documents.push(recordable(() => ({ name: 'random changes ' + i, of: 'DeltaIndex', steps: [...Array.from({ length: 40 }, () => pick([
    () => ['upsert', [document(pick(NAMES))]], () => ['upsert', [document(pick(NAMES))]], () => ['delete', [pick(NAMES)]], () => ['has', [pick(NAMES)]],
    () => ['lexical', [some(NAMES, 0.2), int(9)]], () => ['related', [pick(NAMES)]], () => ['df', [pick(NAMES)]],
    () => ['walk', [pick(NAMES), { maxDepth: int(4), maxNodes: int(12) }]],
  ])()), ...whole] })));
}
// More hits than the selection of the best ones keeps at once.
const many = Array.from({ length: 300 }, (_, i) => ['upsert', [{ id: 'd' + ((i * 7919) % 1000), terms: i % 3 === 0 ? [['cat', 1 + (i % 5)], ['dog', 1]] : [['cat', 1 + (i % 7)]] }]]);
documents.push({ name: 'many hits and ties', of: 'DeltaIndex', steps: [...many, ['lexical', [['cat']]], ...[1, 5, 10, 60, 299, 300, 1000].flatMap((k) => [['lexical', [['cat'], k]], ['lexical', [['dog', 'cat'], k]]])] });
documents.push({ name: 'refused: arrays for objects', of: 'DeltaIndex', steps: [['upsert', [[]]], ['walk', ['one', []]], ['has', [[]]], ['lexical', [[[]]]]] });
write('documents.json', documents);

// route
const backend = ($backend) => ({ $backend });
const all = (which) => Object.fromEntries(['exact', 'lexical', 'related', 'semantic'].map((kind) => [kind, which]));
const asked = [];
for (const kind of ['exact', 'lexical', 'related', 'semantic', 'vector', '__proto__', 'constructor']) {
  for (const more of [{}, { k: 0 }, { k: 3, fallback: 'lexical' }]) {
    for (const backends of [all(backend('echo')), all(backend('fail')), { lexical: backend('echo') }, { exact: backend('echo') }, { lexical: backend('fail') }, {}]) {
      asked.push(['route', [{ kind, query: 'x', ...more }, backends]]);
    }
  }
}
for (const value of WRONG) {
  const good = { kind: 'semantic', query: 'x', fallback: 'lexical' };
  for (const key of ['kind', 'query', 'k', 'fallback']) asked.push(['route', [{ ...good, [key]: value }, all(backend('echo'))]]);
  asked.push(['route', [value, all(backend('echo'))]], ['route', [good, value]], ['route', [good, { semantic: value }]], ['route', [good, { lexical: value }]]);
}
write('route.json', [{ name: 'route', of: 'route', steps: asked }]);

// FileIndex
let stamp = 0;
const file = (text, more) => ({ kind: 'file', size: Buffer.byteLength(text), mtime: String(++stamp), identity: '1:' + stamp, text, ...more });
const dir = (...names) => ({ kind: 'dir', size: 0, mtime: '1', identity: '1:0', names });
const options = (more) => ({ root: '/r', extensions: ['.md', '.ts'], ...more });
const search = (kind, query, k) => ['search', [k === undefined ? { kind, query } : { kind, query, k }]];
const opened = (changes, more) => [['put', [changes]], ['new', ['disk', options(more), 'analyse']], ['refresh', []], ['reads', []]];
const again = (changes) => [['put', [changes]], ['refresh', []], ['reads', []]];
const small = () => ({
  '/r': dir('b.md', 'a.ts', 'sub', 'x.txt'), '/r/a.ts': file('cat dog cat @sub/c.md'), '/r/b.md': file('cat @a.ts'), '/r/sub': dir('c.md'), '/r/sub/c.md': file('dog'), '/r/x.txt': file('cat'),
});
const fileCases = [
  { name: 'searches', of: 'FileIndex', steps: [
    ['put', [small()]], ['new', ['disk', options(), 'analyse']], search('lexical', 'cat'), ['refresh', []], ['reads', []], search('exact', 'a.ts'), search('exact', 'a.ts', 0), search('exact', 'x.txt'),
    search('lexical', 'cat'), search('lexical', 'cat dog', 1), search('lexical', 'bird'), search('related', 'a.ts'), search('related', 'a.ts', 0), search('related', 'sub/c.md', 5),
    search('semantic', 'cat'), ['search', [[]]], ['search', [{ kind: 'semantic', query: 'cat', fallback: 'lexical' }]], ['search', [null]], search('exact', 1), search('lexical', 'cat', -1), search('lexical', '!no'), ['refresh', []], ['reads', []],
  ] },
  { name: 'files that change', of: 'FileIndex', steps: [
    ...opened(small()), ...again({ '/r/b.md': file('bird') }), search('lexical', 'cat'), search('related', 'a.ts'),
    ...again({ '/r': dir('n.md', 'a.ts', 'sub'), '/r/n.md': file('cat'), '/r/b.md': null }), search('lexical', 'bird'), search('lexical', 'cat'),
    ...again({ '/r/a.ts': file('gone', { text: null }) }), search('exact', 'a.ts'), search('lexical', 'dog'), ...again({ '/r/a.ts': file('back') }), search('lexical', 'back'),
    ...again({ '/r/sub': { ...dir(), kind: 'link' } }), ...again({ '/r': null }), search('lexical', 'cat'),
  ] },
  { name: 'an analyser that fails', of: 'FileIndex', steps: [
    ...opened(small()), ...again({ '/r/a.ts': file('!no') }), search('exact', 'a.ts'), search('exact', 'b.md'), ...again({ '/r/a.ts': file('cat') }), search('lexical', 'cat'),
    ...again({ '/r/a.ts': file('dog'), '/r/b.md': null, '/r/sub/c.md': file('!no') }), search('exact', 'b.md'), search('lexical', 'dog'), ...again({ '/r/sub/c.md': file('dog') }), search('lexical', 'dog'), ...again({}),
  ] },
  { name: 'what is left out', of: 'FileIndex', steps: [
    ...opened({
      '/r': dir('.env', '.ENV.local', '.git', '.SSH', '.aws', '.\u017fsh', '.\u1e9eh', '.npmrc', '.Netrc', '.pypirc', 'k.pem', 'k.key', 'k.p12', '\u212aey.\u212aey', 'ok.md', '.md', 'link.md', 'big.md', 'pipe.md', 'none.md', 'dark', 'skip', 'part', '..', 'a/b.md', '', 'ok.md', '\ud800.md', '\u{1f419}.md', '\ue000.md'),
      '/r/ok.md': file('cat'), '/r/link.md': { ...file(''), kind: 'link' }, '/r/big.md': file('x'.repeat(41)), '/r/pipe.md': { ...file(''), kind: 'other' }, '/r/dark': { ...dir(), names: null },
      '/r/part': dir('one', 'two'), '/r/part/one': dir('f.md'), '/r/part/two': dir('f.md'), '/r/part/two/f.md': file('dog'), '/r/\ud800.md': file('cat'), '/r/\u{1f419}.md': file('cat'), '/r/\ue000.md': file('cat'),
    }, { ignore: ['skip', 'part/one/'], maxFileBytes: 40 }), search('lexical', 'cat'), search('exact', 'part/two/f.md'),
  ] },
  { name: 'one file too many', of: 'FileIndex', steps: [...opened(small(), { maxFiles: 2 }), search('exact', 'b.md'), search('exact', 'sub/c.md')] },
  { name: 'a root that leads elsewhere', of: 'FileIndex', steps: [
    ...opened({ '/r': { ...dir(), real: '/s' }, '/s': dir('a.md'), '/s/a.md': file('cat') }), search('lexical', 'cat'), ...again({ '/r': { ...dir(), real: '/t' }, '/t': dir() }), search('lexical', 'cat'),
  ] },
  { name: 'a root in a secret folder', of: 'FileIndex', steps: opened({ '/r': { ...dir(), real: '/x/.Git/y' } }) },
  { name: 'a root named like a secret', of: 'FileIndex', steps: opened({ '/r': { ...dir(), real: '/x/a.Key' }, '/x/a.Key': dir('a.md'), '/x/a.Key/a.md': file('cat') }) },
  { name: 'a root below a folder named like one', of: 'FileIndex', steps: opened({ '/r': { ...dir(), real: '/x/a.Key/y' }, '/x/a.Key/y': dir('a.md'), '/x/a.Key/y/a.md': file('cat') }) },
  { name: 'a folder that becomes a link', of: 'FileIndex', steps: [
    ...opened({ '/r': dir('sub'), '/r/sub': dir('c.md', '.env'), '/r/sub/c.md': file('cat') }), ...again({ '/r/sub': { ...dir('c.md', '.env'), kind: 'link', real: '/away' } }), search('lexical', 'cat'),
  ] },
  { name: 'refused options', of: 'FileIndex', steps: [
    ['new', [null, options(), 'analyse']], ['new', [1, options(), 'analyse']], ['new', ['disk', null, 'analyse']], ['new', ['disk', [], 'analyse']], ['new', ['disk', options(), null]], ['new', ['disk', options({ extensions: ['.md', '.a/b'] }), 'analyse']],
    ...['/x', 'a//b', '..', 'a/../b', ''].map((entry) => ['new', ['disk', options({ ignore: [entry] }), 'analyse']]),
    ...WRONG.flatMap((value) => ['root', 'extensions', 'ignore', 'maxFileBytes', 'maxFiles'].map((key) => ['new', ['disk', options({ [key]: value }), 'analyse']])),
  ] },
];
write('files.json', fileCases);

// nodeFileHost
const hex = (text) => Buffer.from(text).toString('hex');
write('host.json', [{ name: 'real files', of: 'nodeFileHost', steps: [
  ['make', ['a.md', 'file', hex('caf\u00e9 \u{1f419}\r\n')]], ['make', ['empty', 'file', '']], ['make', ['bom', 'file', 'efbbbf61']], ['make', ['bad', 'file', '61ff62e282c3a9f09f9080eda080c0af00']],
  ['make', ['sub/deep/x', 'file', hex('x')]], ['make', ['link', 'link', 'a.md']], ['make', ['way', 'link', 'sub']], ['make', ['broken', 'link', 'nowhere']], ['make', ['far', 'link', 'sub/deep']], ['make', ['odd\ufffd', 'file', hex('odd')]],
  ...['', 'sub', 'a.md', 'nowhere', 'a\0b'].map((path) => ['list', [path]]),
  ...['', 'a.md', 'empty', 'sub', 'link', 'way', 'broken', 'nowhere', 'a.md/x', 'a\0b', 'way/deep/x'].flatMap((path) => [['stat', [path]], ['realpath', [path]]]),
  ...['a.md', 'empty', 'bom', 'bad', 'sub/deep/x'].map((path) => ['read', [path, 1000, {}]]),
  ...['odd\ud800', 'far/..', 'far/../a.md', 'a.md/', 'sub//deep/./x', 'nowhere/..'].map((path) => ['realpath', [path]]),
  // Read by the name that `list` gives. By another spelling of it Linux answers null: /proc names the file as it is on the disk.
  ['read', ['odd\ufffd', 1000, {}]],
  ['read', ['a.md', 11, {}]], ['read', ['a.md', 10, {}]], ['read', ['a.md', 1000, { size: 10 }]], ['read', ['a.md', 1000, { size: 12 }]], ['read', ['a.md', 1000, { mtime: '1' }]], ['read', ['a.md', 1000, { identity: '1:1' }]],
  ['read', ['sub', 1000, {}]], ['read', ['sub', 1e6, { kind: 'file' }]], ['read', ['link', 1000, { kind: 'file' }]], ['read', ['way/deep/x', 1000, {}]], ['read', ['nowhere', 1e6, { kind: 'file' }]], ['read', ['a\0b', 1e6, { kind: 'file' }]],
] }]);

// Random corpora
function corpus(name) {
  const words = NAMES.slice(0, 3 + int(6));
  const ids = Array.from({ length: 1 + int(9) }, (_, n) => (random() < 0.15 ? pick(NAMES) : 'd' + n));
  const most = pick([3, 9, 1000, 2 ** 40]);
  const steps = [...ids, ...some(ids, 0.2)].map((id) => ['document', [id, weighted(some(words, 0.5), most), some(ids, 0.2)]]);
  for (const query of [[pick(words)], some(words, 0.5)]) steps.push(['lexical', [query, pick([1, 3, 10])]], ['project', [query, pick([0.3, 0.6, 1])]]);
  steps.push(['related', [pick(ids)]], ['walk', [pick(ids), { maxDepth: 1 + int(3), maxNodes: 1 + int(9) }]], ['entries', []]);
  return { name, of: 'corpus', steps };
}
write('corpora.json', Array.from({ length: 1000 }, (_, i) => recordable(() => corpus('corpus ' + i))));
console.log(`fixtures: written to ${FOLDER}; the order of ${refused} random cases hangs on the last bits, ${IS_RECORDED ? 'none of them is in' : 'they are in'}`);
