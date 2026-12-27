import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import { dirname, join, posix } from 'node:path';
import { FileIndex } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

// Every file here is made in a temporary folder. The "secrets" hold the word `planted` and nothing else.

const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

/** Words of the path and the text; `import ... from './x'` lines as paths from the root. */
function analyse(path, text) {
  const counts = new Map();
  for (const word of wordsOf(path + ' ' + text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const refs = [];
  for (const [, to] of text.matchAll(/^import .* from '(\.[^']*)'/gm)) refs.push(posix.join(posix.dirname(path), to));
  return { terms: [...counts], refs };
}

function bed(t, files = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'oct-')));
  t.after(() => {
    execFileSync('chmod', ['-R', '-P', 'u+rwX', top]);
    fs.rmSync(top, { recursive: true, force: true });
  });
  const root = join(top, 'root');
  fs.mkdirSync(root);
  fs.mkdirSync(join(top, 'away'));
  fs.writeFileSync(join(top, 'away', 'x.md'), 'planted');
  const put = (path, text) => {
    fs.mkdirSync(dirname(join(root, path)), { recursive: true });
    fs.writeFileSync(join(root, path), text);
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  return { top, root, away: join(top, 'away'), at: (path) => join(root, path), put };
}

/** The host with every call written down; `on` may act before a call. */
function spy(host = nodeFileHost(), on = {}) {
  const calls = { list: [], stat: [], realpath: [], read: [] };
  const spied = { calls };
  for (const name of Object.keys(calls)) {
    spied[name] = (...args) => {
      calls[name].push(args[0]);
      on[name]?.(args[0], calls[name].length);
      return host[name](...args);
    };
  }
  return spied;
}

/** A disk in memory: a folder is an object, a file a string, and a function makes any other answer of `stat`. */
function memoryHost(tree) {
  const find = (path) => {
    let node = tree;
    for (const part of path.split('/').slice(2)) {
      if (typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
      node = node[part];
    }
    return node;
  };
  const stat = (path) => {
    const node = find(path);
    if (node === undefined) return null;
    if (typeof node === 'function') return node();
    const kind = typeof node === 'string' ? 'file' : 'dir';
    return { kind, size: kind === 'file' ? Buffer.byteLength(node) : 0, mtime: '1', identity: '1:' + path };
  };
  return {
    list: (path) => (typeof find(path) === 'object' ? (tree.names?.(path) ?? Object.keys(find(path))) : null),
    stat,
    realpath: (path) => (find(path) === undefined ? null : path),
    read: (path) => (typeof find(path) === 'string' ? find(path) : null),
  };
}

/** Let every file of this test be older than the two seconds in which `nodeFileHost` takes none for unchanged. */
function settle(t) {
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + 3000);
}

const make = (host, root, more = {}) => new FileIndex(host, { root, extensions: ['.md', '.ts'], ...more }, analyse);
const ids = (index, kind, query, k) => index.search({ kind, query, ...(k === undefined ? {} : { k }) }).value.map((h) => h.id);
const nothing = { added: [], changed: [], removed: [], skipped: [] };
const isRoot = process.getuid?.() === 0;

/** Search every file again for each query, sharing no code with the package. */
function scan(root, paths, { kind, query, k }) {
  const docs = paths.map((id) => ({ id, ...analyse(id, fs.readFileSync(join(root, id), 'utf8')) }));
  if (kind === 'exact') return docs.filter((d) => d.id === query).map((d) => ({ id: d.id, score: 1 }));
  if (kind === 'related') {
    return docs.filter((d) => d.refs.includes(query)).map((d) => ({ id: d.id, score: 1 })).sort((a, b) => (a.id < b.id ? -1 : 1));
  }
  const lengths = docs.map((d) => d.terms.reduce((sum, [, n]) => sum + n, 0));
  const average = lengths.reduce((a, b) => a + b, 0) / docs.length || 1;
  const wanted = [...new Set(wordsOf(query))];
  const scores = docs.map(() => 0);
  for (const word of wanted) {
    const weights = docs.map((d) => new Map(d.terms).get(word) ?? 0);
    const df = weights.filter((w) => w > 0).length;
    weights.forEach((w, i) => {
      if (w > 0) {
        scores[i] += Math.log(1 + (docs.length - df + 0.5) / (df + 0.5)) * (w * 2.2) / (w + 1.2 * (0.25 + 0.75 * lengths[i] / average));
      }
    });
  }
  return docs.map((d, i) => ({ id: d.id, score: scores[i] })).filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, k ?? 10);
}

test('files: a wrong argument is refused', () => {
  const host = nodeFileHost();
  const good = { root: '/r', extensions: ['.md'] };
  for (const [args, message] of [
    [[null, good, analyse], 'invalid host'],
    [[host, null, analyse], 'invalid options'],
    [[host, good, null], 'invalid analyse'],
    [[host, { ...good, root: '' }, analyse], 'invalid root'],
    [[host, { ...good, root: 1 }, analyse], 'invalid root'],
    [[host, { root: '/r' }, analyse], 'invalid extensions'],
    ...['.', 'md', '', './md', 1].map((e) => [[host, { ...good, extensions: [e] }, analyse], 'invalid extensions']),
    ...['', '/', '/a', 'a//b', '..', 'a/../b', './a', '.', 'a\0', 1].map((e) => [[host, { ...good, ignore: [e] }, analyse], 'invalid ignore']),
    [[host, { ...good, ignore: 'dist' }, analyse], 'invalid ignore'],
    ...[-1, 1.5, NaN, null, '1'].flatMap((n) => [
      [[host, { ...good, maxFiles: n }, analyse], 'invalid maxFiles'],
      [[host, { ...good, maxFileBytes: n }, analyse], 'invalid maxFileBytes'],
    ]),
  ]) assert.throws(() => new FileIndex(...args), { name: 'TypeError', message });
});

test('files: search answers by path, by words and by reference', (t) => {
  const { root } = bed(t, {
    'a.ts': "import { b } from './lib/b.ts'\ncat dog", 'lib/b.ts': 'cat cat bird', 'c.ts': "import b from './lib/b.ts'\nfish", 'n.txt': 'cat',
  });
  const index = make(nodeFileHost(), root);
  assert.deepEqual(index.search({ kind: 'lexical', query: 'cat' }), { route: 'lexical', value: [] });
  assert.deepEqual(index.refresh(), { ...nothing, added: ['a.ts', 'c.ts', 'lib/b.ts'] });
  assert.deepEqual(index.search({ kind: 'exact', query: 'lib/b.ts' }), { route: 'exact', value: [{ id: 'lib/b.ts', score: 1 }] });
  for (const query of ['b.ts', './lib/b.ts', 'lib/../lib/b.ts', '../root/a.ts', 'LIB/b.ts', 'n.txt', '']) assert.deepEqual(ids(index, 'exact', query), []);
  assert.deepEqual(ids(index, 'exact', 'a.ts', 0), []);
  assert.deepEqual(ids(index, 'lexical', 'Cat, bird!'), ['lib/b.ts', 'a.ts']);
  assert.deepEqual(ids(index, 'lexical', 'cat', 1), ['lib/b.ts']);
  assert.deepEqual(ids(index, 'related', 'lib/b.ts'), ['a.ts', 'c.ts']);
  assert.deepEqual(ids(index, 'related', 'lib/b.ts', 1), ['a.ts']);
  assert.throws(() => index.search({ kind: 'semantic', query: 'cat' }), { name: 'Error', message: 'unsupported route: semantic' });
  assert.equal(index.search({ kind: 'semantic', query: 'cat', fallback: 'lexical' }).route, 'lexical');
});

test('files: related without k answers all of them', () => {
  const tree = {};
  for (let i = 0; i < 25; i++) tree[`f${i}.ts`] = "import x from './x.ts'";
  const index = make(memoryHost(tree), '/r');
  index.refresh();
  assert.equal(ids(index, 'related', 'x.ts').length, 25);
});

test('files: search equals a scan of all files, before and after changes', (t) => {
  const vocabulary = ['cat', 'dog', 'bird', 'fish', 'ไทย', 'é', '__proto__', 'x1', 'tree', 'root'];
  let seed = 7;
  const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  const text = () => {
    const lines = [];
    for (let i = next(3); i > 0; i--) lines.push(`import a from './f${next(60)}.ts'`);
    lines.push(Array.from({ length: next(30) }, () => vocabulary[next(vocabulary.length)]).join(' '));
    return lines.join('\n');
  };
  const { root, put, at } = bed(t);
  const live = new Set();
  const add = (path) => { put(path, text()); live.add(path); };
  for (let i = 0; i < 60; i++) add(i % 3 ? `f${i}.ts` : `d${i % 4}/f${i}.md`);
  const index = make(nodeFileHost(), root);
  let hits = 0;
  for (let round = 0; round < 6; round++) {
    index.refresh();
    const paths = [...live].sort();
    const queries = [...vocabulary, 'cat dog', 'dog dog fish', 'absent', 'ts'].flatMap((query) => [undefined, 0, 1, 3, 100].map((k) => ({ kind: 'lexical', query, k })));
    for (const query of [...paths, 'f1', 'd0']) queries.push({ kind: 'exact', query }, { kind: 'related', query });
    for (const request of queries) {
      const { route, value } = index.search(request);
      const wanted = scan(root, paths, request);
      assert.equal(route, request.kind);
      assert.deepEqual(value.map((h) => h.id), wanted.map((h) => h.id), JSON.stringify(request));
      value.forEach((h, i) => assert.ok(Math.abs(h.score - wanted[i].score) < 1e-12));
      hits += value.length;
    }
    for (let i = 0; i < 5; i++) {
      const path = [...live][next(live.size)];
      fs.rmSync(at(path));
      live.delete(path);
      add(`new/${round}-${i}.md`);
      add([...live][next(live.size)]);
    }
  }
  assert.ok(hits > 1000);
});

test('files: a refresh reads only what changed', (t) => {
  settle(t);
  const { root, put, at } = bed(t);
  for (let i = 0; i < 1000; i++) put(`d${i % 10}/f${i}.md`, `word${i} common`);
  const host = spy();
  const index = make(host, root);
  assert.equal(index.refresh().added.length, 1000);
  assert.equal(host.calls.read.length, 1000);
  host.calls.read.length = 0;
  assert.deepEqual(index.refresh(), nothing);
  assert.deepEqual(host.calls.read, []);
  put('d1/f1.md', 'other');
  fs.renameSync(at('d2/f2.md'), at('d2/g2.md'));
  fs.rmSync(at('d3/f3.md'));
  assert.deepEqual(index.refresh(), { added: ['d2/g2.md'], changed: ['d1/f1.md'], removed: ['d2/f2.md', 'd3/f3.md'], skipped: [] });
  assert.deepEqual(host.calls.read, [at('d1/f1.md'), at('d2/g2.md')]);
  for (const [word, found] of [['word1', []], ['other', ['d1/f1.md']], ['word2', ['d2/g2.md']], ['word3', []]]) assert.deepEqual(ids(index, 'lexical', word), found);
});

test('files: secrets are left out before stat, list and read', (t) => {
  const secret = [
    '.env', '.env.local', '.ENV.md', '.env.d/a.md', 'ID.PEM', 'a.key', 'b.P12', '.npmrc', '.netrc', '.PyPiRc', '.ssh/config', '.Aws/a.md',
    '.git/a.md', 'deep/.SSH/id.md', 'deep/x.pem',
  ];
  const { root, put } = bed(t, { 'ok.md': 'fine', 'environment.md': 'fine', 'my.env.md': 'fine', 'keys.md': 'fine' });
  for (const path of secret) put(path, 'planted');
  const host = spy();
  const index = make(host, root, { extensions: ['.md', '.local', '.PEM', '.key', '.P12', '.pem'] });
  const change = index.refresh();
  assert.deepEqual(change.added, ['environment.md', 'keys.md', 'my.env.md', 'ok.md']);
  assert.ok(change.skipped.every(([, reason]) => reason === 'secret'));
  const left = change.skipped.map(([path]) => path);
  for (const path of secret) assert.ok(left.some((l) => path === l || path.startsWith(l + '/')), path);
  const touched = Object.values(host.calls).flat().map((path) => path.slice(root.length + 1));
  for (const path of touched) assert.ok(!left.some((l) => path === l || path.startsWith(l + '/')), path);
  assert.deepEqual(ids(index, 'lexical', 'planted'), []);
});

test('files: a secret in letters that a disk takes for ASCII ones', () => {
  // A disk without case finds `.\u017fsh` under the name `.ssh`.
  const tree = { '.\u017fsh': { 'a.md': 'planted' }, 'k.\u212aey': 'planted' };
  assert.deepEqual(make(memoryHost(tree), '/r', { extensions: ['.md', '.\u212aey'] }).refresh(), {
    ...nothing, skipped: [['.\u017fsh', 'secret'], ['k.\u212aey', 'secret']],
  });
});

test('files: a secret in each letter that a disk without case takes for ASCII ones', () => {
  // All that APFS was found to do so with, among 4,734 likely code points.
  const letters = {
    '\u00df': 'ss', '\u017f': 's', '\u1e9e': 'ss', '\u212a': 'k', '\ufb00': 'ff', '\ufb01': 'fi', '\ufb02': 'fl', '\ufb05': 'st', '\ufb06': 'st',
  };
  const secrets = ['.env', '.ssh', '.aws', '.git', '.npmrc', '.netrc', '.pypirc', 'a.pem', 'a.key', 'a.p12'];
  const names = [];
  for (const [letter, ascii] of Object.entries(letters)) {
    for (const secret of secrets) {
      for (let at = secret.indexOf(ascii); at >= 0; at = secret.indexOf(ascii, at + 1)) {
        const [head, tail] = [secret.slice(0, at), secret.slice(at + ascii.length)];
        names.push(head + letter + tail, head.toUpperCase() + letter + tail.toUpperCase());
      }
    }
  }
  assert.ok(names.includes('.\u1e9eh') && names.includes('.\u00dfH') && names.includes('A.\u212aEY'));
  names.push('.\u017f\u017fh');
  const tree = Object.fromEntries(names.map((name) => [name, 'planted']));
  const host = spy(memoryHost(tree));
  const change = make(host, '/r', { extensions: ['.md', 'h', 'H'].map((e) => (e.startsWith('.') ? e : '.\u1e9e' + e)) }).refresh();
  assert.deepEqual(change, { ...nothing, skipped: [...new Set(names)].sort().map((name) => [name, 'secret']) });
  assert.deepEqual(host.calls.read, []);
});

test('files: a root named like a secret holds nothing, a folder above it only when it is a secret folder', (t) => {
  const { root, at } = bed(t, { '.env/a.md': 'planted', 'k.KEY/a.md': 'planted', '.env/in/a.md': 'cat', 'k.KEY/in/a.md': 'cat', '.Git/in/a.md': 'planted' });
  for (const path of ['.env', 'k.KEY', '.Git', '.Git/in']) {
    const host = spy();
    assert.deepEqual(make(host, join(root, path)).refresh(), { ...nothing, skipped: [['', 'secret']] }, path);
    assert.deepEqual([host.calls.list, host.calls.read], [[], []]);
  }
  fs.symlinkSync('.env', at('plain'));
  assert.deepEqual(make(nodeFileHost(), at('plain')).refresh(), { ...nothing, skipped: [['', 'secret']] });
  for (const path of ['.env/in', 'k.KEY/in']) assert.deepEqual(make(nodeFileHost(), join(root, path)).refresh().added, ['a.md'], path);
});

test('files: a chain of folders is not looked at once for each folder at its end', (t) => {
  const { root, put } = bed(t);
  const chain = 'd/'.repeat(100);
  for (let i = 0; i < 50; i++) {
    put(`${chain}e${i}/a.md`, 'cat');
    put(`${chain}e${i}/.env`, 'planted');
  }
  const host = spy();
  const change = make(host, root).refresh();
  assert.deepEqual([change.added.length, change.skipped.length], [50, 50]);
  // 151 folders and 50 files: a few looks at each, and no question that walks the chain but for the root.
  assert.ok(host.calls.stat.length < 5 * 201, String(host.calls.stat.length));
  assert.deepEqual([...new Set(host.calls.realpath)], [root]);
});

test('files: nothing is looked at in a folder that is, or lies below, a link by the time it is listed', () => {
  // The stats of all others stay as they are, as with a clock that stands still.
  for (const swapped of ['/r/p/q', '/r/p']) {
    let linked = false;
    const inner = memoryHost({ 'a.md': 'cat', p: { q: { 'x.md': 'planted' } } });
    const host = spy({
      ...inner,
      list: (path) => {
        if (path === '/r/p/q') linked = true;
        return inner.list(path);
      },
      stat: (path) => (linked && path === swapped ? { kind: 'link', size: 0, mtime: '1', identity: '1:l' } : inner.stat(path)),
      realpath: (path) => (linked && (path + '/').startsWith(swapped + '/') ? '/away' + path.slice(swapped.length) : path),
    });
    assert.deepEqual(make(host, '/r').refresh().added, ['a.md'], swapped);
    assert.ok(!host.calls.stat.includes('/r/p/q/x.md'), swapped);
  }
});

test('files: a root inside a secret folder holds nothing', (t) => {
  const { root } = bed(t, { '.ssh/keys/a.md': 'planted' });
  const host = spy();
  assert.deepEqual(make(host, join(root, '.ssh/keys')).refresh(), { ...nothing, skipped: [['', 'secret']] });
  assert.deepEqual([host.calls.list, host.calls.read], [[], []]);
});

test('files: ignore takes names at any depth and paths from the root', (t) => {
  const { root } = bed(t, {
    'dist/a.md': '', 'x/dist/a.md': '', 'docs/old/a.md': '', 'docs/older/a.md': '', 'x/docs/old/a.md': '', 'x/b.md': '', '.env': 'planted',
  });
  const index = make(nodeFileHost(), root, { ignore: ['dist/', 'docs/old', 'b.md', '.env'] });
  assert.deepEqual(index.refresh(), {
    ...nothing,
    added: ['docs/older/a.md', 'x/docs/old/a.md'],
    skipped: [['.env', 'secret'], ['dist', 'ignored'], ['docs/old', 'ignored'], ['x/b.md', 'ignored'], ['x/dist', 'ignored']],
  });
});

test('files: extensions need a name before them; size limits', (t) => {
  const { root, put } = bed(t, { '.md': 'cat', 'a.md': '12345', 'b.md': '123456', 'c.MD': 'cat' });
  const index = make(nodeFileHost(), root, { maxFileBytes: 5 });
  assert.deepEqual(index.refresh(), { ...nothing, added: ['a.md'], skipped: [['b.md', 'too-large']] });
  put('a.md', '1234567');
  assert.deepEqual(index.refresh(), { ...nothing, removed: ['a.md'], skipped: [['a.md', 'too-large'], ['b.md', 'too-large']] });
  assert.deepEqual(ids(index, 'lexical', '12345'), []);
});

test('files: maxFiles keeps the first files, also after a change', (t) => {
  settle(t);
  const { root, put } = bed(t, { 'b.md': 'x', 'c.md': 'x', 'd.md': 'x', 'e.md': 'x' });
  const index = make(nodeFileHost(), root, { maxFiles: 2 });
  assert.deepEqual(index.refresh(), { ...nothing, added: ['b.md', 'c.md'], skipped: [['d.md', 'limit']] });
  put('a.md', 'x');
  assert.deepEqual(index.refresh(), { ...nothing, added: ['a.md'], removed: ['c.md'], skipped: [['c.md', 'limit']] });
  assert.deepEqual(make(nodeFileHost(), root, { maxFiles: 0 }).refresh(), { ...nothing, skipped: [['a.md', 'limit']] });
});

test('files: the order of the disk does not matter', () => {
  const tree = { 'c.md': 'x', 'a.md': 'x', b: { 'z.md': 'x', 'y.md': 'x' }, 'b.md': 'x' };
  const change = make(memoryHost(tree), '/r', { maxFiles: 3 }).refresh();
  assert.deepEqual(change, { ...nothing, added: ['a.md', 'b/y.md', 'b/z.md'], skipped: [['b.md', 'limit']] });
});

test('files: each part of a stat tells a change', (t) => {
  const { root, at, put } = bed(t, { 'a.md': 'cat' });
  const index = make(nodeFileHost(), root);
  const time = new Date(1e12);
  const set = (path) => fs.utimesSync(at(path), time, time);
  set('a.md');
  index.refresh();
  put('a.md', 'dog');
  assert.deepEqual([index.refresh().changed, ids(index, 'lexical', 'cat'), ids(index, 'lexical', 'dog')], [['a.md'], [], ['a.md']]);
  set('a.md');
  assert.deepEqual(index.refresh().changed, ['a.md']);
  put('new', 'cow');
  set('new');
  fs.renameSync(at('new'), at('a.md'));
  assert.deepEqual([index.refresh().changed, ids(index, 'lexical', 'cow')], [['a.md'], ['a.md']]);
  put('a.md', 'cows');
  set('a.md');
  assert.deepEqual([index.refresh().changed, ids(index, 'lexical', 'cows')], [['a.md'], ['a.md']]);
});

test('files: 100,000 entries with maxFiles 100 cost 101 stats', () => {
  const tree = {};
  for (let i = 0; i < 100000; i++) tree[`f${String(i).padStart(6, '0')}.md`] = 'x';
  const host = spy(memoryHost(tree));
  const change = make(host, '/r', { maxFiles: 100 }).refresh();
  assert.equal(change.added.length, 100);
  assert.deepEqual(change.skipped, [['f000100.md', 'limit']]);
  // 101 entries, the root once when it is listed and twice to confirm the name that is reported.
  assert.deepEqual([host.calls.stat.length, host.calls.read.length], [104, 100]);
});

test('files: 200 folders deep', (t) => {
  const { root, put } = bed(t);
  const path = 'd/'.repeat(200) + 'a.md';
  put(path, 'deep');
  const index = make(nodeFileHost(), root);
  assert.deepEqual(index.refresh(), { ...nothing, added: [path] });
  assert.deepEqual(ids(index, 'lexical', 'deep'), [path]);
});

test('files: links are not followed', (t) => {
  const { root, away, at } = bed(t, { 'a.md': 'cat', 'sub/b.md': 'cat' });
  fs.symlinkSync(join(away, 'x.md'), at('file.md'));
  fs.symlinkSync(away, at('folder'));
  fs.symlinkSync('self.md', at('self.md'));
  fs.symlinkSync('nowhere', at('dangling.md'));
  fs.symlinkSync('a.md', at('inside.md'));
  fs.symlinkSync('..', at('sub/up'));
  const host = spy();
  const index = make(host, root);
  assert.deepEqual(index.refresh(), {
    ...nothing,
    added: ['a.md', 'sub/b.md'],
    skipped: ['dangling.md', 'file.md', 'folder', 'inside.md', 'self.md', 'sub/up'].map((path) => [path, 'link']),
  });
  // Each folder is listed once to walk it and once to confirm the names it reports.
  assert.deepEqual(host.calls.list, [root, at('sub'), root, at('sub')]);
  fs.rmSync(at('a.md'));
  fs.symlinkSync(join(away, 'x.md'), at('a.md'));
  assert.deepEqual(index.refresh().removed, ['a.md']);
  assert.deepEqual(ids(index, 'lexical', 'planted cat'), ['sub/b.md']);
});

test('files: a root that is a link stays where it led first', (t) => {
  const { top, root, away } = bed(t, { 'a.md': 'cat' });
  const link = join(top, 'link');
  fs.symlinkSync(root, link);
  const index = make(nodeFileHost(), link);
  assert.deepEqual(index.refresh(), { ...nothing, added: ['a.md'] });
  fs.rmSync(link);
  fs.symlinkSync(away, link);
  assert.deepEqual(index.refresh(), { ...nothing, removed: ['a.md'], skipped: [['', 'outside']] });
  assert.deepEqual(ids(index, 'lexical', 'cat planted'), []);
  fs.rmSync(link);
  assert.deepEqual(index.refresh(), { ...nothing, skipped: [['', 'unreadable']] });
  fs.symlinkSync(root, link);
  assert.deepEqual(index.refresh(), { ...nothing, added: ['a.md'] });
});

test('files: a root that is a file, or is not there', (t) => {
  const { root, at } = bed(t, { 'a.md': 'cat' });
  for (const path of [at('a.md'), at('absent')]) assert.deepEqual(make(nodeFileHost(), path).refresh(), { ...nothing, skipped: [['', 'unreadable']] });
  assert.ok(root);
});

test('files: a root or folder replaced by a link during a refresh gives nothing from outside', (t) => {
  for (const [what, call] of [['root', 'read'], ['root', 'stat'], ['root', 'list'], ['sub', 'read'], ['sub', 'stat'], ['sub', 'list']]) {
    const { top, root, away, at } = bed(t, { 'sub/x.md': 'cat', 'sub/y.md': 'cat' });
    fs.mkdirSync(join(away, 'sub'));
    for (const name of ['x.md', 'y.md', 'z.md']) for (const dir of [away, join(away, 'sub')]) fs.writeFileSync(join(dir, name), 'planted');
    const folder = what === 'root' ? root : at('sub');
    let done = false;
    const host = spy(nodeFileHost(), {
      [call]: (path) => {
        if (done || !path.startsWith(at('sub'))) return;
        done = true;
        fs.renameSync(folder, join(top, 'moved'));
        fs.symlinkSync(away, folder);
      },
    });
    const index = make(host, root);
    const change = index.refresh();
    assert.ok(done, what + ' ' + call);
    assert.deepEqual([change.added, ids(index, 'lexical', 'planted cat')], [[], []], what + ' ' + call);
    // What is no longer in its place is named itself, not what was in it.
    if (call === 'list') assert.deepEqual(change.skipped, [[what === 'root' ? '' : 'sub', 'outside']]);
    assert.deepEqual(index.refresh().added, []);
  }
});

test('host: stat takes the time before it looks at the file', (t) => {
  const { at, put } = bed(t, { 'a.md': 'cat' });
  // The file changes while the time is asked for: the look comes after it and sees the change.
  const now = Date.now;
  t.mock.method(Date, 'now', () => {
    put('a.md', 'cat dog');
    return now();
  });
  assert.equal(nodeFileHost().stat(at('a.md')).size, 7);
});

test('host: read takes only the file it was told of', (t) => {
  const { root, away, at, put } = bed(t, { 'a.md': 'cat', 'sub/x.md': 'planted' });
  const host = nodeFileHost();
  assert.match(host.stat(at('a.md')).identity, /^\d+:\d+:\d{19}:\d{13}:\d+$/);
  settle(t);
  const stat = host.stat(at('a.md'));
  assert.deepEqual([stat.kind, stat.size, /^\d{19}$/.test(stat.mtime), /^\d+:\d+:\d{19}$/.test(stat.identity)], ['file', 3, true, true]);
  assert.equal(host.read(at('a.md'), stat, 3), 'cat');
  assert.equal(host.read(at('a.md'), stat, 2), null);
  for (const wrong of [{ size: 2 }, { size: 4 }, { mtime: '1' }, { identity: '1:1' }, { kind: 'link' }]) assert.equal(host.read(at('a.md'), { ...stat, ...wrong }, 100), null);
  // The file is the right one, but a folder on the way to it is a link.
  fs.symlinkSync(root, join(away, 'to'));
  assert.equal(host.read(join(away, 'to', 'a.md'), stat, 100), null);
  fs.symlinkSync(at('a.md'), at('l.md'));
  assert.equal(host.read(at('l.md'), stat, 100), null);
  fs.rmSync(at('a.md'));
  put('a.md', 'dog');
  assert.equal(host.read(at('a.md'), stat, 100), null);
  assert.deepEqual([host.stat(at('no')), host.list(at('no')), host.list(at('a.md')), host.realpath(at('no')), host.read(at('no'), stat, 9)], [null, null, null, null, null]);
});

test('host: read leaves no file open', (t) => {
  const { at } = bed(t, { 'a.md': 'cat' });
  const host = nodeFileHost();
  const stat = host.stat(at('a.md'));
  const open = () => fs.readdirSync('/dev/fd').length;
  const before = open();
  for (let i = 0; i < 50; i++) {
    assert.equal(host.read(at('a.md'), stat, 100), 'cat');
    assert.equal(host.read(at('a.md'), { ...stat, mtime: '1' }, 100), null);
  }
  assert.equal(open(), before);
});

test('host: a FIFO in the place of a file does not hold the process', (t) => {
  const { at } = bed(t, { 'a.md': 'cat' });
  const stat = nodeFileHost().stat(at('a.md'));
  fs.rmSync(at('a.md'));
  execFileSync('mkfifo', [at('a.md')]);
  // In a process of its own, which can be stopped.
  const code = `import { nodeFileHost } from 'octopick/node';
    console.log(nodeFileHost().read(${JSON.stringify(at('a.md'))}, ${JSON.stringify(stat)}, 100));`;
  const options = { cwd: import.meta.dirname, timeout: 10000, killSignal: 'SIGKILL', encoding: 'utf8' };
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', code], options), 'null\n');
});

test('files: FIFO, socket and device are not opened', async (t) => {
  const { root, at } = bed(t, { 'a.md': 'cat' });
  execFileSync('mkfifo', [at('fifo.md')]);
  // A socket path has a short limit: bind it from inside the folder.
  const before = process.cwd();
  process.chdir(root);
  const server = net.createServer();
  try {
    await new Promise((resolve, reject) => server.on('error', reject).listen('socket.md', resolve));
  } finally {
    process.chdir(before);
  }
  t.after(() => server.close());
  const host = spy();
  assert.deepEqual(make(host, root).refresh(), { ...nothing, added: ['a.md'], skipped: [['fifo.md', 'unreadable'], ['socket.md', 'unreadable']] });
  assert.deepEqual(host.calls.read, [at('a.md')]);
  assert.equal(host.stat('/dev/null').kind, 'other');
  const device = () => ({ kind: 'other', size: 0, mtime: '1', identity: '1:2' });
  assert.deepEqual(make(memoryHost({ 'null.md': device, null: device }), '/r').refresh(), { ...nothing, skipped: [['null.md', 'unreadable']] });
});

test('files: a file that grows after its stat', (t) => {
  settle(t);
  const { root, at } = bed(t, { 'a.md': 'cat', 'b.md': 'cat' });
  const grow = (times) => spy(nodeFileHost(), { read: (path, n) => { if (path === at('a.md') && n <= times) fs.appendFileSync(path, ' dog'); } });
  const once = make(grow(1), root);
  assert.deepEqual(once.refresh(), { ...nothing, added: ['a.md', 'b.md'] });
  assert.deepEqual(ids(once, 'lexical', 'dog'), ['a.md']);
  assert.deepEqual(once.refresh(), nothing);
  const always = make(grow(2), root);
  assert.deepEqual(always.refresh(), { ...nothing, added: ['b.md'], skipped: [['a.md', 'unreadable']] });
  assert.deepEqual(always.refresh(), { ...nothing, added: ['a.md'] });
  const over = make(grow(1), root, { maxFileBytes: fs.statSync(at('a.md')).size });
  assert.deepEqual(over.refresh(), { ...nothing, added: ['b.md'], skipped: [['a.md', 'unreadable']] });
});

test('files: permission taken away and given back', { skip: isRoot }, (t) => {
  const { root, at } = bed(t, { 'a.md': 'cat', 'sub/b.md': 'cat', 'seen/c.md': 'cat' });
  const index = make(nodeFileHost(), root);
  index.refresh();
  fs.chmodSync(at('a.md'), 0);
  fs.chmodSync(at('sub'), 0);
  fs.chmodSync(at('seen'), 0o400);
  assert.deepEqual(index.refresh(), {
    ...nothing,
    removed: ['a.md', 'seen/c.md', 'sub/b.md'],
    skipped: [['a.md', 'unreadable'], ['seen/c.md', 'unreadable'], ['sub', 'unreadable']],
  });
  assert.deepEqual(ids(index, 'lexical', 'cat'), []);
  fs.chmodSync(at('a.md'), 0o600);
  fs.chmodSync(at('sub'), 0o700);
  fs.chmodSync(at('seen'), 0o700);
  assert.deepEqual(index.refresh().added, ['a.md', 'seen/c.md', 'sub/b.md']);
});

test('files: names with line ends, control codes, dots and a backslash are names', (t) => {
  const names = ['a\nb.md', 'a\r\nb.md', '\u001b[31mred\u001b[0m.md', '..a.md', 'a..b.md', '...md', 'back\\slash.md', '-rf.md', ' .md', '\u202egnp.md'];
  const { root } = bed(t, Object.fromEntries(names.map((name) => [name, 'cat'])));
  const index = make(nodeFileHost(), root);
  assert.deepEqual(index.refresh(), { ...nothing, added: [...names].sort() });
  for (const name of names) assert.deepEqual(ids(index, 'exact', name), [name]);
});

test('files: names that lead elsewhere are not joined to a path', () => {
  const tree = { 'a.md': 'cat', sub: { 'b.md': 'cat' } };
  const bad = ['..', '.', '', '../a.md', '/etc/x.md', 'sub/b.md', 'a\0.md'];
  tree.names = (path) => (path === '/r' ? [...bad, 'a.md', 'a.md'] : null);
  Object.defineProperty(tree, 'names', { enumerable: false });
  const host = spy(memoryHost(tree));
  assert.deepEqual(make(host, '/r').refresh(), { ...nothing, added: ['a.md'], skipped: [...bad].sort().map((name) => [name, 'outside']) });
  assert.deepEqual(host.calls.stat, ['/r', '/r/a.md']);
});

test('files: names with lone bytes', (t) => {
  // As the Node host lists them: U+FFFD, under which there is no file.
  const tree = { 'a.md': 'cat', 'b\ud800.md': 'cat' };
  Object.defineProperty(tree, 'names', { value: () => ['a.md', 'x\ufffd.md', 'b\ud800.md'] });
  assert.deepEqual(make(memoryHost(tree), '/r').refresh(), { ...nothing, added: ['a.md', 'b\ud800.md'], skipped: [['x\ufffd.md', 'unreadable']] });
  const { root } = bed(t, { 'a.md': 'cat' });
  try {
    fs.writeFileSync(Buffer.concat([Buffer.from(root + '/x'), Buffer.from([0xff]), Buffer.from('.md')]), 'cat');
  } catch {
    t.diagnostic('this disk takes no such name');
    return;
  }
  assert.deepEqual(make(nodeFileHost(), root).refresh(), { ...nothing, added: ['a.md'], skipped: [['x\ufffd.md', 'unreadable']] });
});

test('files: on a disk without case a path has the case it was listed with', (t) => {
  const { root, at } = bed(t, { 'Read.md': 'cat', '.Env.Local': 'planted' });
  if (!fs.existsSync(at('READ.MD'))) t.diagnostic('this disk tells case');
  const index = make(nodeFileHost(), root, { extensions: ['.md', '.Local'] });
  assert.deepEqual(index.refresh(), { ...nothing, added: ['Read.md'], skipped: [['.Env.Local', 'secret']] });
  assert.deepEqual(ids(index, 'exact', 'read.md'), []);
  fs.renameSync(at('Read.md'), at('READ.md'));
  assert.deepEqual(index.refresh(), { ...nothing, added: ['READ.md'], removed: ['Read.md'], skipped: [['.Env.Local', 'secret']] });
});

test('files: bytes that are not UTF-8 become U+FFFD; empty files and a BOM are kept', (t) => {
  const { root } = bed(t, { 'bad.md': Buffer.from([0x63, 0xff, 0x64]), 'bom.md': '\ufeffcat', 'empty.md': '' });
  const texts = {};
  new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => { texts[path] = text; return { terms: [] }; }).refresh();
  assert.deepEqual(texts, { 'bad.md': 'c\ufffdd', 'bom.md': '\ufeffcat', 'empty.md': '' });
});

test('files: what the analyser throws passes through, and no old text answers', (t) => {
  settle(t);
  const { root, put, at } = bed(t, { 'a.md': 'cat', 'b.md': 'cat', 'c.md': 'cat' });
  let fault = null;
  const index = new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => {
    if (path === 'b.md' && fault === 'throw') throw new RangeError('no');
    return path === 'b.md' && fault === 'terms' ? { terms: [['', 1]] } : analyse(path, text);
  });
  index.refresh();
  for (const [kind, error] of [['throw', { name: 'RangeError', message: 'no' }], ['terms', { name: 'TypeError', message: 'invalid term' }]]) {
    fault = kind;
    put('b.md', 'dog ' + kind);
    fs.rmSync(at('c.md'));
    assert.throws(() => index.refresh(), error);
    assert.deepEqual(ids(index, 'lexical', 'cat dog'), ['a.md']);
    fault = null;
    put('c.md', 'cat');
    // Both were in the last answer that the caller got.
    assert.deepEqual(index.refresh(), { ...nothing, changed: ['b.md', 'c.md'] });
    put('b.md', 'cat');
    index.refresh();
  }
});

test('files: a refresh that throws keeps what it took out and in for the next answer', (t) => {
  settle(t);
  const { root, put, at } = bed(t, { 'a.md': 'cat', 'b.md': 'cat', 'c.md': 'cat', 'd.md': 'cat' });
  let failing = '';
  const index = new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => {
    if (path !== '' && path === failing) throw new RangeError('no');
    return analyse(path, text);
  });
  index.refresh();
  fs.rmSync(at('a.md'));
  for (const path of ['b.md', 'c.md', 'd.md', 'bb.md']) put(path, 'dog');
  failing = 'c.md';
  assert.throws(() => index.refresh(), { name: 'RangeError' });
  assert.deepEqual(ids(index, 'lexical', 'cat dog'), ['b.md', 'bb.md']);
  // Changed again, gone again and new again before an answer: each is told once, against the last answer.
  put('b.md', 'cow');
  fs.rmSync(at('bb.md'));
  put('new.md', 'cow');
  assert.throws(() => index.refresh(), { name: 'RangeError' });
  put('a.md', 'cow');
  fs.rmSync(at('d.md'));
  failing = '';
  assert.deepEqual(index.refresh(), { added: ['new.md'], changed: ['a.md', 'b.md', 'c.md'], removed: ['d.md'], skipped: [] });
  assert.deepEqual(index.refresh(), nothing);
});
