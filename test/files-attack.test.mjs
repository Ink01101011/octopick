import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { FileIndex } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

// Files made to mislead. All are made in a temporary folder; what must not be read holds the word `planted`.

const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];

function analyse(path, text) {
  const counts = new Map();
  for (const word of wordsOf(path + ' ' + text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const refs = [];
  for (const [, to] of text.matchAll(/^see (\S+)$/gm)) refs.push(to);
  return { terms: [...counts], refs };
}

function bed(t, files = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'oct-')));
  t.after(() => fs.rmSync(top, { recursive: true, force: true }));
  const root = join(top, 'root');
  const away = join(top, 'away');
  fs.mkdirSync(root);
  fs.mkdirSync(away);
  const at = (path) => join(root, path);
  const put = (path, text) => {
    fs.mkdirSync(dirname(at(path)), { recursive: true });
    fs.writeFileSync(at(path), text);
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  return { top, root, away, at, put };
}

/** An index that keeps the text of every file given to its analyser; a query has the path ''. */
function watched(root, more = {}, host = nodeFileHost()) {
  const texts = [];
  const index = new FileIndex(host, { root, extensions: ['.md'], ...more }, (path, text) => {
    if (path !== '') texts.push(text);
    return analyse(path, text);
  });
  return { index, texts };
}

const ids = (index, kind, query) => index.search({ kind, query, k: 1000 }).value.map((hit) => hit.id);
/** Let every file of this test be older than the two seconds in which `nodeFileHost` takes none for unchanged. */
function settle(t) {
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + 3000);
}

const nothing = { added: [], changed: [], removed: [], skipped: [] };

test('files attack: a link planted between stat and read, 1,000 tries', (t) => {
  const { root, away, at, put } = bed(t, { '.env': 'planted' });
  const time = new Date(1e12);
  fs.writeFileSync(join(away, 'a.md'), 'planted');
  fs.utimesSync(join(away, 'a.md'), time, time);
  /** Each puts a link where the path of the file to be read leads, and returns how to take it away. */
  const plants = [
    (path, target) => {
      fs.renameSync(path, path + '.kept');
      fs.symlinkSync(target, path);
      return () => fs.renameSync(path + '.kept', path);
    },
    (path) => plants[0](path, join(away, 'a.md')),
    (path) => plants[0](path, at('.env')),
    (path) => {
      const folder = dirname(path);
      fs.renameSync(folder, join(away, 'kept'));
      fs.symlinkSync(away, folder);
      return () => {
        fs.rmSync(folder);
        fs.renameSync(join(away, 'kept'), folder);
      };
    },
  ];
  let planted = 0;
  for (let trial = 0; trial < 1000; trial++) {
    put('sub/a.md', 'genuine');
    fs.utimesSync(at('sub/a.md'), time, time);
    const kind = trial % 4;
    // Every other time the first read is let through to fail on its own, and the link is there for the second try.
    const onRetry = trial % 8 >= 4;
    const host = nodeFileHost();
    let undo = null;
    let reads = 0;
    const attacked = {
      ...host,
      read(path, expect, maxBytes) {
        reads++;
        if (onRetry && reads === 1) return null;
        if (undo === null) {
          undo = kind === 0 ? plants[0](path, join(away, 'a.md')) : plants[kind](path);
          planted++;
        }
        return host.read(path, expect, maxBytes);
      },
    };
    const { index, texts } = watched(root, {}, attacked);
    const change = index.refresh();
    const label = 'trial ' + trial;
    assert.ok(undo !== null, label);
    assert.deepEqual([change.added, texts, ids(index, 'lexical', 'planted')], [[], [], []], label);
    // With the folder a link, the folder is named and nothing in it.
    const skipped = kind === 3 ? [['sub', 'outside']] : [['sub/a.md', 'unreadable']];
    assert.deepEqual(change.skipped.filter(([path]) => path.startsWith('sub')), skipped, label);
    undo();
  }
  assert.equal(planted, 1000);
});

test('files attack: a huge line', (t) => {
  settle(t);
  const limit = 1048576;
  const word = 'x'.repeat(limit);
  const many = Array.from({ length: 100000 }, (_, i) => 'n' + i).join(' ');
  const { root, put, at } = bed(t, { 'word.md': word, 'many.md': many, 'over.md': word + 'y', 'grows.md': 'small' });
  const host = nodeFileHost();
  const grown = {
    ...host,
    read(path, expect, maxBytes) {
      if (path === at('grows.md') && fs.statSync(path).size === 5) fs.appendFileSync(path, 'z'.repeat(64 * limit));
      return host.read(path, expect, maxBytes);
    },
  };
  const { index, texts } = watched(root, {}, grown);
  const change = index.refresh();
  assert.deepEqual(change.added, ['many.md', 'word.md']);
  assert.deepEqual(change.skipped, [['grows.md', 'unreadable'], ['over.md', 'too-large']]);
  assert.ok(texts.every((text) => text.length <= limit));
  assert.deepEqual(ids(index, 'lexical', word), ['word.md']);
  assert.deepEqual(ids(index, 'lexical', 'n99999'), ['many.md']);
  assert.deepEqual(ids(index, 'lexical', many), ['many.md']);
  assert.deepEqual(ids(index, 'exact', word), []);
  put('word.md', 'short');
  assert.deepEqual(index.refresh().changed, ['word.md']);
  assert.deepEqual(ids(index, 'lexical', word), []);
});

test('files attack: bytes that are not UTF-8', (t) => {
  settle(t);
  const cases = {
    lone: [0x80, 0xbf], overlong: [0xc0, 0xaf, 0xe0, 0x80, 0xaf], surrogate: [0xed, 0xa0, 0x80], cut: [0xe0, 0xb8],
    high: [0xf5, 0x90, 0x80, 0x80, 0xfe, 0xff], utf16: [0xff, 0xfe, 0x63, 0x00], zero: [0x00, 0x00],
  };
  const files = {};
  for (const [name, bytes] of Object.entries(cases)) {
    files[name + '.md'] = Buffer.concat([Buffer.from('before '), Buffer.from(bytes), Buffer.from(' after')]);
  }
  const { root } = bed(t, files);
  const texts = {};
  const index = new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => {
    texts[path] = text;
    return analyse(path, text);
  });
  assert.deepEqual(index.refresh(), { ...nothing, added: Object.keys(files).sort() });
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  for (const [path, bytes] of Object.entries(files)) assert.equal(texts[path], decoder.decode(bytes), path);
  for (const word of ['before', 'after']) assert.equal(ids(index, 'lexical', word).length, Object.keys(files).length);
  // The size is that of the bytes, not of the text: nothing is read a second time.
  assert.deepEqual(index.refresh(), nothing);
});

test('files attack: files named like a term, a reference or a part of an object', (t) => {
  const names = ['cat.md', '__proto__.md', 'constructor.md', 'toString.md', 'hasOwnProperty.md', 'lexical.md', 'cat/cat.md'];
  const files = Object.fromEntries(names.map((name) => [name, 'plain\nsee __proto__\nsee cat.md']));
  files['other.md'] = 'cat __proto__ constructor cat.md';
  const { root, at } = bed(t, files);
  const { index } = watched(root);
  const all = Object.keys(files).sort();
  assert.deepEqual(index.refresh(), { ...nothing, added: all });
  for (const name of all) assert.deepEqual(ids(index, 'exact', name), [name]);
  for (const query of ['cat', '__proto__', 'constructor', 'toString', 'valueOf']) assert.deepEqual(ids(index, 'exact', query), [], query);
  assert.deepEqual(ids(index, 'related', 'cat.md'), [...names].sort());
  assert.deepEqual(ids(index, 'related', '__proto__'), [...names].sort());
  for (const query of ['cat', 'constructor', 'other.md', 'toString']) assert.deepEqual(ids(index, 'related', query), [], query);
  assert.deepEqual(ids(index, 'lexical', 'constructor').sort(), ['constructor.md', 'other.md']);
  assert.deepEqual(ids(index, 'lexical', 'valueOf'), []);
  fs.rmSync(at('cat.md'));
  fs.rmSync(at('constructor.md'));
  assert.deepEqual(index.refresh().removed, ['cat.md', 'constructor.md']);
  assert.deepEqual(ids(index, 'exact', 'cat.md'), []);
  assert.deepEqual(ids(index, 'lexical', 'constructor'), ['other.md']);
  assert.deepEqual(ids(index, 'related', 'cat.md'), names.filter((name) => name !== 'cat.md' && name !== 'constructor.md').sort());
});

/** Go the way of a system that is not macOS, on which `readlink` of /proc/self/fd answers as `where` says. */
function elsewhere(t, where) {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const real = fs.readlinkSync;
  const asked = [];
  Object.defineProperty(process, 'platform', { ...platform, value: 'linux' });
  fs.readlinkSync = (path, ...rest) => {
    if (!path.startsWith('/proc/self/fd/')) return real(path, ...rest);
    asked.push(path);
    return where(path);
  };
  syncBuiltinESMExports();
  t.after(() => {
    Object.defineProperty(process, 'platform', platform);
    fs.readlinkSync = real;
    syncBuiltinESMExports();
  });
  return asked;
}

const noProc = () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }); };

test('files attack: without O_NOFOLLOW_ANY the system must say where the open file is (simulated)', (t) => {
  const { root, away, at } = bed(t, { 'a.md': 'genuine' });
  fs.writeFileSync(join(away, 'a.md'), 'planted');
  let answer = at('a.md');
  const asked = elsewhere(t, () => (answer === null ? noProc() : answer));
  const host = nodeFileHost();
  const stat = host.stat(at('a.md'));
  assert.equal(host.read(at('a.md'), stat, 100), 'genuine');
  assert.match(asked[0], /^\/proc\/self\/fd\/\d+$/);
  // Moved away, taken away, or not to be told.
  for (answer of [join(away, 'a.md'), at('a.md') + ' (deleted)', '', null]) assert.equal(host.read(at('a.md'), stat, 100), null);
  assert.deepEqual(watched(root).index.refresh(), { ...nothing, skipped: [['a.md', 'unreadable']] });
});

/**
 * Swaps the folder `root/sub` and a link to `away` until it is stopped, or for five seconds at most. The folder
 * stands still for 5 ms after every 200 swaps: without a pause a slow machine may never finish reading one file.
 */
const SWAP = `
const fs = require('node:fs');
const [top, sub, link] = process.argv.slice(1);
const end = Date.now() + 5000;
process.stdout.write('going');
const still = new Int32Array(new SharedArrayBuffer(4));
for (let i = 1; Date.now() < end; i++) {
  if (i % 200 === 0) Atomics.wait(still, 0, 0, 5);
  fs.renameSync(sub, top + '/spare');
  fs.renameSync(link, sub);
  fs.renameSync(sub, link);
  fs.renameSync(top + '/spare', sub);
}`;

for (const [name, way] of [['this system', () => {}], ['a system that is not macOS and has no /proc', (t) => elsewhere(t, noProc)]]) {
  test('files attack: another process swaps a folder and a link: ' + name, async (t) => {
    const files = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`sub/f${i}.md`, 'genuine']));
    const { top, root, away, at } = bed(t, files);
    for (const path of Object.keys(files)) fs.writeFileSync(join(away, path.slice(4)), 'planted');
    const link = join(top, 'link');
    fs.symlinkSync(away, link);
    way(t);
    const child = spawn(process.execPath, ['-e', SWAP, top, at('sub'), link], { stdio: ['ignore', 'pipe', 'inherit'] });
    const ended = new Promise((resolve) => child.on('exit', resolve));
    let texts = 0;
    let refreshes = 0;
    try {
      await new Promise((resolve) => child.stdout.once('data', resolve));
      const end = Date.now() + 2500;
      while (Date.now() < end) {
        const one = watched(root);
        one.index.refresh();
        refreshes++;
        texts += one.texts.length;
        assert.ok(one.texts.every((text) => text === 'genuine'), `refresh ${refreshes}`);
      }
      assert.equal(child.exitCode, null, 'the other process ran all the time');
    } finally {
      child.kill('SIGKILL');
      await ended;
    }
    t.diagnostic(`${refreshes} refreshes, ${texts} texts`);
    assert.ok(refreshes > 100, String(refreshes));
    if (name === 'this system') assert.ok(texts > 0);
    else assert.equal(texts, 0);
  });
}
