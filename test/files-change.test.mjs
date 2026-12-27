import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { FileIndex } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

// Changes on disk between and during refreshes: the index must answer as one built anew does. Every file is made in a
// temporary folder. What lies outside the root holds the word `planted`.

const wordsOf = (text) => text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? [];
const isRoot = process.getuid?.() === 0;

function analyse(path, text) {
  const counts = new Map();
  for (const word of wordsOf(path + ' ' + text)) counts.set(word, (counts.get(word) ?? 0) + 1);
  const refs = [];
  for (const [, to] of text.matchAll(/^see (\S+)$/gm)) refs.push(to);
  return { terms: [...counts], refs };
}

function random(seed) {
  let state = seed;
  return (n) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return (state >>> 8) % n;
  };
}

function bed(t, files = {}) {
  const top = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'oct-')));
  const remove = () => {
    if (!fs.existsSync(top)) return;
    execFileSync('chmod', ['-R', '-P', 'u+rwX', top]);
    fs.rmSync(top, { recursive: true, force: true });
  };
  t.after(remove);
  const root = join(top, 'root');
  const away = join(top, 'away');
  fs.mkdirSync(root);
  fs.mkdirSync(away);
  for (const name of ['x.md', 'y.md', 'z.md']) fs.writeFileSync(join(away, name), 'planted');
  const at = (path) => join(root, path);
  const put = (path, text) => {
    fs.mkdirSync(dirname(at(path)), { recursive: true });
    fs.writeFileSync(at(path), text);
  };
  for (const [path, text] of Object.entries(files)) put(path, text);
  return { top, root, away, at, put, remove };
}

const make = (host, root) => new FileIndex(host, { root, extensions: ['.md'] }, analyse);
/** Let every file of this test be older than the two seconds in which `nodeFileHost` takes none for unchanged. */
function settle(t) {
  const now = Date.now;
  t.mock.method(Date, 'now', () => now() + 3000);
}

/**
 * Let the file system have a clock that moves every `ms` milliseconds, as the times that a stat tells show it. Files keep
 * the age they have: with such a clock an edit may leave every time as it was.
 */
function coarse(t, ms) {
  const tick = BigInt(ms) * 1000000n;
  for (const name of ['lstatSync', 'fstatSync']) {
    const real = fs[name];
    t.mock.method(fs, name, (...args) => {
      const stats = real(...args);
      if (typeof stats?.mtimeNs !== 'bigint') return stats;
      const down = (time) => ({ value: time / tick * tick, enumerable: true });
      return Object.create(stats, { mtimeNs: down(stats.mtimeNs), ctimeNs: down(stats.ctimeNs) });
    });
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
}

/** With the clock of this disk, and with one of 4 ms. */
const CLOCKS = [['', () => {}], [' (a clock of 4 ms)', (t) => coarse(t, 4)]];

const ids = (index, query) => index.search({ kind: 'lexical', query, k: 1000 }).value.map((hit) => hit.id);

/** The host with `act` run before every call of `list`, `stat`, `realpath` and `read`. */
function hooked(act, host = nodeFileHost()) {
  const hookedHost = {};
  for (const name of ['list', 'stat', 'realpath', 'read']) {
    hookedHost[name] = (...args) => {
      act(name, args[0]);
      return host[name](...args);
    };
  }
  return hookedHost;
}

/**
 * The paths, references and words that may answer are asked of `index` and of an index built now; `seen` gathers them over
 * time, so that a path or word that is gone is asked too. Returns the paths that are held.
 */
function assertFresh(index, root, seen, change, label) {
  const fresh = make(nodeFileHost(), root);
  const built = fresh.refresh();
  assert.equal(JSON.stringify(change.skipped), JSON.stringify(built.skipped), label);
  for (const path of built.added) seen.add(path);
  const queries = [];
  for (const word of seen) queries.push({ kind: 'exact', query: word }, { kind: 'related', query: word }, { kind: 'lexical', query: word, k: 1000 });
  queries.push({ kind: 'lexical', query: 'common md planted', k: 1000 });
  for (const request of queries) {
    assert.equal(JSON.stringify(index.search(request)), JSON.stringify(fresh.search(request)), label + ' ' + JSON.stringify(request));
  }
  return built.added;
}

/** Take a change into the set of held paths, as a caller of `refresh` would. */
function follow(held, change, label) {
  for (const path of change.removed) assert.ok(held.delete(path), label + ' removed ' + path);
  for (const path of change.changed) assert.ok(held.has(path), label + ' changed ' + path);
  for (const path of change.added) {
    assert.ok(!held.has(path), label + ' added ' + path);
    held.add(path);
  }
}

/** Every entry under the root, without following a link. */
function entries(root) {
  const found = [];
  const pending = [''];
  while (pending.length > 0) {
    const folder = pending.pop();
    let names = [];
    try {
      names = fs.readdirSync(join(root, folder));
    } catch {
      continue;
    }
    for (const name of names.sort()) {
      const path = folder === '' ? name : folder + '/' + name;
      const stats = fs.lstatSync(join(root, path), { throwIfNoEntry: false });
      if (stats === undefined) continue;
      const kind = stats.isDirectory() ? 'dir' : stats.isSymbolicLink() ? 'link' : 'file';
      found.push({ path, kind, mode: stats.mode & 0o777 });
      if (kind === 'dir') pending.push(path);
    }
  }
  return found;
}

const KINDS = ['add', 'edit', 'same-size', 'rename', 'swap', 'delete', 'to-link', 'to-folder', 'folder-to-link', 'deny', 'allow'];

/** One random change of the tree. Returns its kind, or null when it could not be made. */
function changeOne(where, next, seen, done) {
  const { root, away, at, put } = where;
  const all = entries(root);
  const files = all.filter((e) => e.kind === 'file');
  const pick = (list) => list[next(list.length)];
  const name = () => ['', 'd0/', 'd1/', 'd0/e/'][next(4)] + 'f' + next(6) + '.md';
  // Words of one width, so that two texts with the same count of words have the same size.
  const word = () => {
    const fresh = 'w' + String(100000 + done.words++);
    seen.add(fresh);
    return fresh;
  };
  const text = () => `common ${word()} ${word()}\nsee ${name()}`;
  const kind = KINDS[next(KINDS.length)];
  try {
    if (kind === 'add') put(name(), text());
    else if (kind === 'edit') fs.writeFileSync(at(pick(files).path), text() + ' more '.repeat(next(3)));
    else if (kind === 'same-size') {
      const path = at(pick(files).path);
      const old = fs.readFileSync(path, 'utf8');
      fs.writeFileSync(path, old.replace(/w\d{6}/, word()));
    } else if (kind === 'rename') fs.renameSync(at(pick(all).path), at(name()));
    else if (kind === 'swap') {
      const [a, b] = [at(pick(files).path), at(pick(files).path)];
      const spare = join(where.top, 'spare');
      fs.renameSync(a, spare);
      fs.renameSync(b, a);
      fs.renameSync(spare, b);
    } else if (kind === 'delete') fs.rmSync(at(pick(all).path), { recursive: true });
    else if (kind === 'to-link') {
      const path = at(pick(files).path);
      fs.rmSync(path);
      fs.symlinkSync(join(away, 'x.md'), path);
    } else if (kind === 'to-folder') {
      const path = pick(files).path;
      fs.rmSync(at(path));
      put(path + '/inner.md', text());
    } else if (kind === 'folder-to-link') {
      const path = at(pick(all.filter((e) => e.kind === 'dir')).path);
      fs.rmSync(path, { recursive: true });
      fs.symlinkSync(away, path);
    } else if (kind === 'deny') {
      if (isRoot) return null;
      const entry = pick(all.filter((e) => e.kind !== 'link' && e.mode !== 0));
      fs.chmodSync(at(entry.path), 0);
    } else {
      const entry = pick(all.filter((e) => e.kind !== 'link' && e.mode === 0));
      fs.chmodSync(at(entry.path), entry.kind === 'dir' ? 0o700 : 0o600);
    }
  } catch (error) {
    // Nothing to pick, a name that is taken by a folder, or a part of the path that is closed.
    if (typeof error.code !== 'string' && !(error instanceof TypeError)) throw error;
    return null;
  }
  done.kinds.add(kind);
  return kind;
}

for (const [clock, use] of CLOCKS) test('files change: each kind of change, then the answers of an index built anew' + clock, (t) => {
  if (clock === '') settle(t);
  use(t);
  const where = bed(t, { 'a.md': 'common cat', 'b.md': 'common dog', 'sub/c.md': 'common cow' });
  const { root, away, at, put } = where;
  const index = make(nodeFileHost(), root);
  const seen = new Set(['a.md', 'b.md', 'sub/c.md', 'cat', 'dog', 'cow', 'owl', 'elk', 'yak', 'ant', 'bee']);
  const held = new Set();
  const step = (label, act, expected, skipped = []) => {
    act();
    const change = index.refresh();
    // A file of the last two seconds may be read again without a change.
    const told = clock === '' ? change.changed : change.changed.filter((path) => expected[1].includes(path));
    assert.deepEqual([change.added, told, change.removed], expected, label);
    assert.deepEqual(change.skipped, skipped, label);
    follow(held, change, label);
    assert.deepEqual(assertFresh(index, root, seen, change, label), [...held].sort(), label);
  };
  step('first', () => {}, [['a.md', 'b.md', 'sub/c.md'], [], []]);
  step('edit', () => put('a.md', 'common owl and more'), [[], ['a.md'], []]);
  step('same size at once', () => put('a.md', 'common elk and more'), [[], ['a.md'], []]);
  step('rename', () => fs.renameSync(at('a.md'), at('r.md')), [['r.md'], [], ['a.md']]);
  step('swap', () => {
    fs.renameSync(at('r.md'), at('spare'));
    fs.renameSync(at('b.md'), at('r.md'));
    fs.renameSync(at('spare'), at('b.md'));
  }, [[], ['b.md', 'r.md'], []]);
  step('delete', () => fs.rmSync(at('r.md')), [[], [], ['r.md']]);
  const time = new Date(1e12);
  const timed = (path, text) => {
    put(path, text);
    fs.utimesSync(at(path), time, time);
  };
  step('two of one size and time', () => {
    timed('s.md', 'common ant');
    timed('t.md', 'common bee');
  }, [['s.md', 't.md'], [], []]);
  step('their names swapped', () => {
    fs.renameSync(at('s.md'), at('spare'));
    fs.renameSync(at('t.md'), at('s.md'));
    fs.renameSync(at('spare'), at('t.md'));
  }, [[], ['s.md', 't.md'], []]);
  step('both deleted', () => {
    fs.rmSync(at('s.md'));
    fs.rmSync(at('t.md'));
  }, [[], [], ['s.md', 't.md']]);
  step('file to link', () => {
    fs.rmSync(at('b.md'));
    fs.symlinkSync(join(away, 'x.md'), at('b.md'));
  }, [[], [], ['b.md']], [['b.md', 'link']]);
  step('link to file', () => {
    fs.rmSync(at('b.md'));
    put('b.md', 'common yak');
  }, [['b.md'], [], []]);
  step('file to folder', () => {
    fs.rmSync(at('b.md'));
    put('b.md/in.md', 'common yak');
  }, [['b.md/in.md'], [], ['b.md']]);
  step('folder to file', () => {
    fs.rmSync(at('b.md'), { recursive: true });
    put('b.md', 'common owl');
  }, [['b.md'], [], ['b.md/in.md']]);
  step('folder to link', () => {
    fs.renameSync(at('sub'), join(where.top, 'kept'));
    fs.symlinkSync(away, at('sub'));
  }, [[], [], ['sub/c.md']], [['sub', 'link']]);
  step('link to folder', () => {
    fs.rmSync(at('sub'));
    fs.renameSync(join(where.top, 'kept'), at('sub'));
  }, [['sub/c.md'], [], []]);
  step('folder renamed', () => fs.renameSync(at('sub'), at('bus')), [['bus/c.md'], [], ['sub/c.md']]);
  if (isRoot) return;
  step('file closed', () => fs.chmodSync(at('b.md'), 0), [[], [], ['b.md']], [['b.md', 'unreadable']]);
  step('file opened', () => fs.chmodSync(at('b.md'), 0o600), [['b.md'], [], []]);
  step('root closed', () => fs.chmodSync(root, 0), [[], [], ['b.md', 'bus/c.md']], [['', 'unreadable']]);
  step('root opened', () => fs.chmodSync(root, 0o700), [['b.md', 'bus/c.md'], [], []]);
});

for (const [clock, use] of CLOCKS) test('files change: an edit during a refresh is there one quiet refresh later' + clock, (t) => {
  use(t);
  const paths = ['a.md', 'b.md', 'sub/c.md', 'sub/d.md'];
  const calls = [];
  {
    const where = bed(t, Object.fromEntries(paths.map((path) => [path, 'common w100000'])));
    make(hooked((name) => calls.push(name)), where.root).refresh();
  }
  const acts = {
    edit: ({ put }, path) => put(path, 'common w200000 and more'),
    'same size': ({ put }, path) => put(path, 'common w200000'),
    delete: ({ at }, path) => fs.rmSync(at(path)),
    rename: ({ at }, path) => fs.renameSync(at(path), at(path + '.old.md')),
  };
  for (const [kind, act] of Object.entries(acts)) {
    for (const path of paths) {
      for (let when = 1; when <= calls.length; when++) {
        const where = bed(t, Object.fromEntries(paths.map((p) => [p, 'common w100000'])));
        let n = 0;
        const index = make(hooked(() => { if (++n === when) act(where, path); }), where.root);
        const label = `${kind} ${path} before call ${when}`;
        const held = new Set();
        follow(held, index.refresh(), label);
        const change = index.refresh();
        follow(held, change, label);
        const seen = new Set([...paths, path + '.old.md', 'w100000', 'w200000']);
        assert.deepEqual(assertFresh(index, where.root, seen, change, label), [...held].sort(), label);
        where.remove();
      }
    }
  }
});

for (const [clock, use] of CLOCKS) test('files change: 200 random series against an index built anew' + clock, (t) => {
  use(t);
  const done = { words: 0, kinds: new Set() };
  let during = 0;
  for (let series = 0; series < 200; series++) {
    const next = random(series + 1);
    const where = bed(t);
    const seen = new Set();
    for (let i = 0; i < 6; i++) {
      const path = ['', 'd0/', 'd1/', 'd0/e/'][i % 4] + 'f' + i + '.md';
      const word = 'w' + String(100000 + done.words++);
      seen.add(word);
      seen.add(path);
      where.put(path, `common ${word}\nsee f${next(6)}.md`);
    }
    let armed = false;
    const index = make(hooked(() => {
      if (armed && next(12) === 0 && changeOne(where, next, seen, done) !== null) during++;
    }), where.root);
    const held = new Set();
    for (let round = 0; round < 4; round++) {
      const label = `series ${series} round ${round}`;
      for (let i = next(4); i >= 0; i--) changeOne(where, next, seen, done);
      armed = next(2) === 0;
      let change = index.refresh();
      follow(held, change, label);
      assert.deepEqual(ids(index, 'planted'), [], label);
      if (armed) {
        armed = false;
        change = index.refresh();
        follow(held, change, label);
      }
      assert.deepEqual(assertFresh(index, where.root, seen, change, label), [...held].sort(), label);
    }
    where.remove();
  }
  assert.deepEqual([...done.kinds].sort(), KINDS.filter((k) => !isRoot || (k !== 'deny' && k !== 'allow')).sort());
  assert.ok(during > 100, String(during));
});

/** Run by another process until it is stopped, or for a minute at most. */
const CHURN = `
const fs = require('node:fs');
const [root, away] = [process.argv[1], process.argv[2]];
const end = Date.now() + 60000;
const quiet = (act) => { try { act(); } catch (error) { if (!error.code) throw error; } };
for (let i = 0; Date.now() < end; i++) {
  const path = root + '/' + (i % 3 ? 'd' + (i % 2) + '/' : '') + 'f' + (i % 7) + '.md';
  quiet(() => fs.mkdirSync(root + '/d' + (i % 2)));
  quiet(() => fs.writeFileSync(path, 'common n' + i));
  if (i % 5 === 0) quiet(() => fs.renameSync(path, root + '/r' + (i % 3) + '.md'));
  if (i % 7 === 0) quiet(() => fs.rmSync(root + '/f' + (i % 4) + '.md', { recursive: true }));
  if (i % 11 === 0) quiet(() => { fs.rmSync(path); fs.symlinkSync(away + '/x.md', path); });
  if (i % 13 === 0) quiet(() => fs.rmSync(path, { recursive: true }));
  if (i % 17 === 0) quiet(() => {
    fs.renameSync(root + '/d0', away + '/../flip');
    fs.symlinkSync(away, root + '/d0');
    for (let spin = 0; spin < 200; spin++) fs.existsSync(root);
    fs.rmSync(root + '/d0');
    fs.renameSync(away + '/../flip', root + '/d0');
  });
  if (i % 19 === 0) quiet(() => { fs.chmodSync(path, 0); fs.chmodSync(path, 0o600); });
  if (i === 100) process.stdout.write('going');
}`;

for (const [clock, use] of CLOCKS) test('files change: another process changes files during 100 refreshes' + clock, { timeout: 120000 }, async (t) => {
  use(t);
  const where = bed(t, { 'a.md': 'common still' });
  const child = spawn(process.execPath, ['-e', CHURN, where.root, where.away], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise((resolve) => child.on('exit', (code, signal) => resolve(signal ?? code)));
  t.after(() => child.kill('SIGKILL'));
  await new Promise((resolve, reject) => {
    child.stdout.once('data', resolve);
    child.once('exit', () => reject(new Error('the other process ended at once')));
  });
  const texts = [];
  const index = new FileIndex(nodeFileHost(), { root: where.root, extensions: ['.md'] }, (path, text) => {
    texts.push(text);
    return analyse(path, text);
  });
  const held = new Set();
  let changes = 0;
  for (let i = 0; i < 100; i++) {
    const change = index.refresh();
    follow(held, change, 'refresh ' + i);
    changes += change.added.length + change.changed.length + change.removed.length;
  }
  assert.equal(child.exitCode, null, 'the other process ran through all refreshes');
  child.kill('SIGKILL');
  assert.equal(await ended, 'SIGKILL');
  assert.ok(changes > 100, String(changes));
  assert.ok(texts.every((text) => !text.includes('planted')));
  const change = index.refresh();
  follow(held, change, 'quiet');
  const seen = new Set([...held, 'still', 'common']);
  for (const text of texts.slice(-300)) for (const word of wordsOf(text)) seen.add(word);
  assert.deepEqual(assertFresh(index, where.root, seen, change, 'quiet'), [...held].sort());
  t.diagnostic(`changes seen ${changes}, texts read ${texts.length}`);
});

/**
 * Run `act` inside the Nth read of bytes, after the stat of the open file. With `first`, that read gives only so many
 * bytes, so that the change falls between two parts of the text.
 */
function duringRead(t, acts, first) {
  const real = fs.readSync;
  let n = 0;
  const restore = () => {
    fs.readSync = real;
    syncBuiltinESMExports();
  };
  t.after(restore);
  fs.readSync = (fd, buffer, offset, length, position) => {
    const act = acts[++n];
    if (act === undefined) return real(fd, buffer, offset, length, position);
    if (first === undefined) {
      act();
      return real(fd, buffer, offset, length, position);
    }
    const count = real(fd, buffer, offset, first, position);
    act();
    return count;
  };
  syncBuiltinESMExports();
  return { restore, count: () => n };
}

test('files change: a same-size edit during a read is not indexed half', (t) => {
  settle(t);
  for (const first of [undefined, 4]) {
    const { root, at, put } = bed(t, { 'a.md': 'oldone oldtwo' });
    const before = new Date(1e12);
    fs.utimesSync(at('a.md'), before, before);
    const texts = [];
    const index = new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => {
      texts.push(text);
      return analyse(path, text);
    });
    const patch = duringRead(t, { 1: () => put('a.md', 'newone newtwo') }, first);
    assert.deepEqual(index.refresh().added, ['a.md']);
    patch.restore();
    assert.ok(patch.count() > 1);
    assert.deepEqual(texts, ['newone newtwo']);
    assert.deepEqual(index.refresh().changed, []);
  }
});

for (const [clock, use] of CLOCKS) test('files change: a file that changes during both tries is left to the next refresh' + clock, (t) => {
  use(t);
  const { root, at, put } = bed(t, { 'a.md': 'oldone oldtwo' });
  const index = make(nodeFileHost(), root);
  index.refresh();
  put('a.md', 'two222 two222');
  let version = 0;
  const change = () => {
    put('a.md', `v${++version}xxxx yyyyyy`);
    const time = new Date(1e12 + version * 1000);
    fs.utimesSync(at('a.md'), time, time);
  };
  // Each try reads the bytes and then their end.
  const patch = duringRead(t, { 1: change, 3: change });
  assert.deepEqual(index.refresh(), { added: [], changed: [], removed: ['a.md'], skipped: [['a.md', 'unreadable']] });
  patch.restore();
  assert.equal(version, 2);
  assert.deepEqual(ids(index, 'oldone two222 v1xxxx v2xxxx'), []);
  assert.deepEqual(index.refresh().added, ['a.md']);
  assert.deepEqual(ids(index, 'v2xxxx'), ['a.md']);
});

/** A tree whose folder `sub` can be swapped for a link to a folder outside, and back. */
function flipBed(t) {
  const where = bed(t, { 'a.md': 'common one', 'sub/x.md': 'planted', 'sub/y.md': 'planted' });
  // The files outside have the size and time of those inside: only their identity differs.
  const time = new Date(1e12);
  for (const path of [where.at('sub/x.md'), where.at('sub/y.md')]) fs.writeFileSync(path, 'genuine');
  for (const path of ['sub/x.md', 'sub/y.md']) fs.utimesSync(where.at(path), time, time);
  for (const name of ['x.md', 'y.md', 'z.md']) fs.utimesSync(join(where.away, name), time, time);
  let linked = false;
  where.flip = (toLink) => {
    if (toLink === linked) return;
    linked = toLink;
    if (toLink) {
      fs.renameSync(where.at('sub'), join(where.top, 'real'));
      fs.symlinkSync(where.away, where.at('sub'));
    } else {
      fs.rmSync(where.at('sub'));
      fs.renameSync(join(where.top, 'real'), where.at('sub'));
    }
  };
  return where;
}

/** `trials` refreshes, each with its own places at which `sub` flips. Calls `check` after every one. */
function flips(t, check, trials = 1000) {
  const where = flipBed(t);
  const next = random(5);
  for (let trial = 0; trial < trials; trial++) {
    where.flip(false);
    const share = 2 + next(5);
    let linked = false;
    let armed = true;
    const texts = [];
    const index = new FileIndex(hooked(() => {
      if (!armed) return;
      if (next(share) === 0) linked = !linked;
      where.flip(linked);
    }), { root: where.root, extensions: ['.md'] }, (path, text) => {
      if (path !== '') texts.push(text);
      return analyse(path, text);
    });
    const change = index.refresh();
    armed = false;
    where.flip(false);
    check(trial, { where, index, change, texts });
  }
}

for (const [clock, use] of CLOCKS) test('files change: a folder that flips between real and link during a refresh gives nothing from outside' + clock, (t) => {
  use(t);
  let read = 0;
  flips(t, (trial, { where, index, change, texts }) => {
    const label = 'trial ' + trial;
    assert.ok(texts.every((text) => !text.includes('planted')), label);
    assert.deepEqual(ids(index, 'planted'), [], label);
    read += texts.length;
    const held = new Set();
    follow(held, change, label);
    const quiet = index.refresh();
    follow(held, quiet, label);
    assert.deepEqual([...held].sort(), ['a.md', 'sub/x.md', 'sub/y.md'], label);
    if (trial % 50 === 0) assertFresh(index, where.root, new Set(['genuine', 'one']), quiet, label);
  });
  assert.ok(read > 1000, String(read));
});

test('files change: names of a folder outside do not reach `skipped`', (t) => {
  const leaked = [];
  flips(t, (trial, { change }) => {
    if (change.skipped.some(([path]) => path === 'sub/z.md')) leaked.push(trial);
  }, 5000);
  assert.equal(leaked.length, 0, `${leaked.length} of 5000 refreshes`);
});

test('files change: nor do names from below a folder that flips', (t) => {
  const { top, root, away, at } = bed(t, { 'p/q/a.md': 'common' });
  fs.mkdirSync(join(away, 'q', '.ssh'), { recursive: true });
  for (const name of ['z.md', '.env']) fs.writeFileSync(join(away, 'q', name), 'planted');
  fs.symlinkSync('z.md', join(away, 'q', 'l.md'));
  let linked = false;
  const flip = (toLink) => {
    if (toLink === linked) return;
    linked = toLink;
    if (toLink) {
      fs.renameSync(at('p'), join(top, 'real'));
      fs.symlinkSync(away, at('p'));
    } else {
      fs.rmSync(at('p'));
      fs.renameSync(join(top, 'real'), at('p'));
    }
  };
  const next = random(11);
  for (let trial = 0; trial < 5000; trial++) {
    const share = 2 + next(5);
    let armed = true;
    let toLink = false;
    const index = make(hooked(() => {
      if (!armed) return;
      if (next(share) === 0) toLink = !toLink;
      flip(toLink);
    }), root);
    const change = index.refresh();
    armed = false;
    flip(false);
    assert.deepEqual(change.skipped.filter(([path]) => !['p', 'p/q', 'p/q/a.md'].includes(path)), [], 'trial ' + trial);
  }
});

for (const [clock, use] of CLOCKS) test('files change: files added while a folder is listed hide neither its files nor what it skips' + clock, (t) => {
  use(t);
  const { root, at, put } = bed(t, { 'a.md': 'common cat', 'sub/b.md': 'common cat', '.env': 'planted', 'sub/.env': 'planted' });
  const host = nodeFileHost();
  let lists = 0;
  let added = 0;
  let again = false;
  const index = make({
    ...host,
    list(path) {
      const names = host.list(path);
      // Every listing of the walk, and the first one that confirms a folder, sees an entry added.
      lists++;
      if (lists <= 3 || (again && lists % 2 === 1)) put(path.slice(root.length + 1) + '/n' + ++added + '.txt', 'x');
      return names;
    },
  }, root);
  const skipped = [['.env', 'secret'], ['sub/.env', 'secret']];
  let change = index.refresh();
  assert.deepEqual([change.added, change.skipped], [['a.md', 'sub/b.md'], skipped]);
  assert.ok(added >= 3, String(added));
  again = true;
  change = index.refresh();
  assert.deepEqual([change.added, change.removed, change.skipped], [[], [], skipped]);
  assert.deepEqual(ids(index, 'cat'), ['a.md', 'sub/b.md']);
});

test('files change: a skipped name that is gone by the end of a refresh is not reported', (t) => {
  const { root, at } = bed(t, { 'a.md': 'cat', '.env': 'planted' });
  const host = nodeFileHost();
  const index = make({ ...host, read: (...args) => {
    fs.rmSync(at('.env'), { force: true });
    return host.read(...args);
  } }, root);
  assert.deepEqual(index.refresh().skipped, []);
});

test('files change: a new mode or another hard link costs one read and changes no answer', (t) => {
  settle(t);
  const { top, root, at } = bed(t, { 'a.md': 'common cat', 'b.md': 'common cat' });
  const host = nodeFileHost();
  const read = [];
  const index = make({ ...host, read: (path, ...rest) => {
    read.push(path);
    return host.read(path, ...rest);
  } }, root);
  index.refresh();
  const answers = () => JSON.stringify(index.search({ kind: 'lexical', query: 'common cat' }));
  const before = answers();
  for (const act of [() => fs.chmodSync(at('a.md'), 0o640), () => fs.linkSync(at('a.md'), join(top, 'second'))]) {
    act();
    read.length = 0;
    assert.deepEqual(index.refresh(), { added: [], changed: ['a.md'], removed: [], skipped: [] });
    assert.deepEqual([read, answers()], [[at('a.md')], before]);
    read.length = 0;
    assert.deepEqual([index.refresh().changed, read], [[], []]);
  }
});

test('files change: a same-size edit that puts mtime back is seen', (t) => {
  const { root, at, put } = bed(t, { 'a.md': 'oldone' });
  const time = new Date(1e12);
  fs.utimesSync(at('a.md'), time, time);
  const host = nodeFileHost();
  const index = make(host, root);
  index.refresh();
  const before = host.stat(at('a.md'));
  put('a.md', 'newone');
  fs.utimesSync(at('a.md'), time, time);
  const after = host.stat(at('a.md'));
  assert.deepEqual([after.size, after.mtime], [before.size, before.mtime]);
  assert.notEqual(after.identity, before.identity);
  assert.equal(host.read(at('a.md'), before, 100), null);
  assert.deepEqual(index.refresh().changed, ['a.md']);
  assert.deepEqual([ids(index, 'oldone'), ids(index, 'newone')], [[], ['a.md']]);
});

test('files change: an edit that puts mtime back during a read leaves no half-old text', (t) => {
  for (const first of [undefined, 7]) {
    const { root, at, put } = bed(t, { 'a.md': 'oldone oldtwo' });
    const time = new Date(1e12);
    fs.utimesSync(at('a.md'), time, time);
    const texts = [];
    const index = new FileIndex(nodeFileHost(), { root, extensions: ['.md'] }, (path, text) => {
      if (path !== '') texts.push(text);
      return analyse(path, text);
    });
    const patch = duringRead(t, { 1: () => {
      put('a.md', 'newone newtwo');
      fs.utimesSync(at('a.md'), time, time);
    } }, first);
    assert.deepEqual(index.refresh().added, ['a.md']);
    patch.restore();
    assert.deepEqual(texts, ['newone newtwo']);
  }
});

test('files change: a folder above the root that becomes a link gives no names', (t) => {
  const { top, away } = bed(t);
  const root = join(top, 'upper', 'root');
  for (const folder of [root, join(away, 'root')]) {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(join(folder, 'a.md'), 'cat');
    fs.writeFileSync(join(folder, '.env'), 'planted');
  }
  const host = nodeFileHost();
  let moved = false;
  const index = make({ ...host, read: (...args) => {
    if (!moved) {
      moved = true;
      fs.renameSync(join(top, 'upper'), join(top, 'kept'));
      fs.symlinkSync(away, join(top, 'upper'));
    }
    return host.read(...args);
  } }, root);
  assert.deepEqual(index.refresh().skipped, [['', 'outside']]);
});

for (const ms of [1, 4, 10, 1000]) test(`files change: a same-size edit at once is seen with a clock of ${ms} ms`, (t) => {
  coarse(t, ms);
  const { root, put } = bed(t);
  let equal = 0;
  for (let i = 0; i < 200; i++) {
    put('a.md', 'oldone');
    const host = nodeFileHost();
    const index = make(host, root);
    index.refresh();
    const times = () => fs.lstatSync(join(root, 'a.md'), { bigint: true });
    const before = times();
    put('a.md', 'newone');
    const after = times();
    if (before.mtimeNs === after.mtimeNs && before.ctimeNs === after.ctimeNs) equal++;
    index.refresh();
    assert.deepEqual([ids(index, 'oldone'), ids(index, 'newone')], [[], ['a.md']], 'edit ' + i);
  }
  t.diagnostic(`edits that left every time as it was: ${equal} of 200`);
  // At 1 ms the disk decides; at more the clock stands still between most of the edits.
  if (ms > 1) assert.ok(equal > 20, String(equal));
});

test('files change: nor does an edit at once hide that puts an old mtime back', (t) => {
  coarse(t, 1000);
  const { root, at, put } = bed(t);
  const time = new Date(1e12);
  const old = (text) => {
    put('a.md', text);
    fs.utimesSync(at('a.md'), time, time);
  };
  for (let i = 0; i < 20; i++) {
    old('oldone');
    const index = make(nodeFileHost(), root);
    index.refresh();
    old('newone');
    index.refresh();
    assert.deepEqual([ids(index, 'oldone'), ids(index, 'newone')], [[], ['a.md']], 'edit ' + i);
  }
});

test('files change: a file is read again until it is two seconds old, and then no more', async (t) => {
  const { root, at, put } = bed(t, { 'a.md': 'cat', 'sub/b.md': 'cat' });
  const host = nodeFileHost();
  const read = [];
  const index = make({ ...host, read: (path, ...rest) => {
    read.push(path);
    return host.read(path, ...rest);
  } }, root);
  const both = ['a.md', 'sub/b.md'];
  const next = () => {
    read.length = 0;
    return [index.refresh().changed, read.length];
  };
  index.refresh();
  assert.deepEqual(next(), [both, 2]);
  await new Promise((resolve) => setTimeout(resolve, 2100));
  // Once more: an edit may have come right after the last look.
  assert.deepEqual(next(), [both, 2]);
  assert.deepEqual(next(), [[], 0]);
  put('a.md', 'dog');
  assert.deepEqual([next(), next()], [[['a.md'], 1], [['a.md'], 1]]);
  // The same for a time in the future, however long ago it was given.
  settle(t);
  next();
  const time = new Date(Date.now() + 86400000);
  fs.utimesSync(at('sub/b.md'), time, time);
  assert.deepEqual([next(), next()], [[['sub/b.md'], 1], [['sub/b.md'], 1]]);
});

test('files change: only a young file has another identity at each look', (t) => {
  const { root, at } = bed(t, { 'a.md': 'cat' });
  const host = nodeFileHost();
  const looks = (path) => new Set(Array.from({ length: 100 }, () => host.stat(path).identity)).size;
  assert.deepEqual([looks(at('a.md')), looks(root)], [100, 1]);
  const stat = host.stat(at('a.md'));
  assert.equal(host.read(at('a.md'), stat, 100), 'cat');
  settle(t);
  assert.equal(looks(at('a.md')), 1);
  assert.equal(host.read(at('a.md'), stat, 100), 'cat');
});
