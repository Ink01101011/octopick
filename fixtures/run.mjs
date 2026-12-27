// Runs the cases of a fixture file on the package. `README.md` in this folder describes the format.
import fs from 'node:fs';
import os from 'node:os';
import { dirname, join } from 'node:path';
import { DeltaIndex, PostingTable, RowTable, projectRuns, route } from 'octopick';
import { FileIndex } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

const CLASSES = { DeltaIndex, PostingTable, RowTable };

class Failure extends Error { get name() { return 'Failure'; } }
const BACKENDS = {
  echo: (request) => [request.kind, request.query, request.k ?? null, request.fallback ?? null],
  fail: () => { throw new Failure('disk'); },
};

/** Relative. A logarithm may differ in its last bit from one processor or system library to another, and a score with it. */
export const NEAR = 1e-12;

export function isNear(a, b) {
  return a === b || Math.abs(a - b) <= NEAR * Math.max(Math.abs(a), Math.abs(b));
}

/** `answer` with each `score` that is near the one in `recorded` replaced by it. Nothing else has a tolerance. */
export function levelled(answer, recorded) {
  if (typeof answer !== 'object' || answer === null || typeof recorded !== 'object' || recorded === null) return answer;
  if (Array.isArray(answer)) return answer.map((item, i) => levelled(item, recorded[i]));
  return Object.fromEntries(Object.entries(answer).map(([key, item]) => {
    const isScore = key === 'score' && typeof item === 'number' && typeof recorded[key] === 'number';
    return [key, isScore ? (isNear(item, recorded[key]) ? recorded[key] : item) : levelled(item, recorded[key])];
  }));
}

export function encode(value) {
  if (value === undefined) return { $: 'undefined' };
  if (typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))) return { $: Object.is(value, -0) ? '-0' : String(value) };
  if (Array.isArray(value)) return Array.from(value, encode);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, encode(item)]));
}

export function decode(value) {
  if (Array.isArray(value)) return value.map(decode);
  if (typeof value !== 'object' || value === null) return value;
  if (Object.hasOwn(value, '$')) return value.$ === 'undefined' ? undefined : Number(value.$);
  if (Object.hasOwn(value, '$backend')) return BACKENDS[value.$backend];
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, decode(item)]));
}

function answerOf(call) {
  try {
    return encode(call());
  } catch (error) {
    return { $error: error.name + ': ' + error.message };
  }
}

/** Words apart by a space, counted; `@x` names `x`; `!x` fails. */
function analyse(path, text) {
  const counts = new Map();
  const refs = [];
  for (const word of text.split(' ')) {
    if (word.startsWith('!')) throw new Failure(word);
    if (word.startsWith('@')) refs.push(word.slice(1));
    else if (word !== '') counts.set(word, (counts.get(word) ?? 0) + 1);
  }
  return { terms: [...counts], refs };
}

/** A disk that is an object: path to {kind, size, mtime, identity, names, text, real}. Reads are written down. */
function memoryDisk() {
  const held = new Map();
  const reads = [];
  const host = {
    list: (path) => held.get(path)?.names ?? null,
    stat: (path) => {
      const node = held.get(path);
      return node === undefined ? null : { kind: node.kind, size: node.size, mtime: node.mtime, identity: node.identity };
    },
    realpath: (path) => held.get(path)?.real ?? (held.has(path) ? path : null),
    read: (path, expect, maxBytes) => {
      reads.push([path, expect.mtime, maxBytes]);
      return held.get(path)?.text ?? null;
    },
  };
  const put = (changes) => {
    for (const [path, node] of Object.entries(changes)) {
      if (node === null) held.delete(path);
      else held.set(path, node);
    }
    return null;
  };
  return { host, put, taken: () => reads.splice(0) };
}

function filesStep() {
  const disk = memoryDisk();
  let index;
  return (name, args) => {
    if (name === 'put') return disk.put(...args);
    if (name === 'reads') return disk.taken();
    if (name === 'new') {
      index = new FileIndex(args[0] === 'disk' ? disk.host : args[0], args[1], args[2] === 'analyse' ? analyse : args[2]);
      return 'made';
    }
    return index[name](...args);
  };
}

/**
 * Real files: `make` writes them, the other calls take paths below the folder. Of time and identity the answers tell the form:
 * device:inode:ctime, and for a file changed less than two seconds ago the time of the look and its number.
 */
function hostStep(folder) {
  const host = nodeFileHost();
  const at = (path) => (path === '' ? folder : folder + '/' + path);
  const stat = (path) => host.stat(at(path));
  return (name, args) => {
    if (name === 'make') {
      const [path, kind, content] = args;
      fs.mkdirSync(dirname(at(path)), { recursive: true });
      if (kind === 'dir') fs.mkdirSync(at(path));
      else if (kind === 'link') fs.symlinkSync(content, at(path));
      else fs.writeFileSync(at(path), Buffer.from(content, 'hex'));
      return null;
    }
    if (name === 'list') return host.list(at(args[0]))?.sort() ?? null;
    if (name === 'realpath') {
      const real = host.realpath(at(args[0]));
      return real === null ? null : real.slice(folder.length + 1);
    }
    const before = Date.now();
    const found = stat(args[0]);
    const after = Date.now();
    if (name === 'read') return host.read(at(args[0]), { ...(found ?? stat('')), ...args[2] }, args[1]);
    if (found === null) return null;
    const form = found.mtime + ' ' + found.identity;
    let isRight = /^\d+ \d+:\d+:\d+$/.test(form);
    if (found.kind === 'file') {
      // A machine that stood still may have let the file grow old.
      const changed = Math.max(Number(found.mtime), Number(found.identity.split(':')[2])) / 1e6;
      const isYoung = /^\d+ \d+:\d+:\d+:\d{13}:\d+$/.test(form);
      isRight = (isRight && after - changed >= 1999) || (isYoung && before - changed <= 2001);
    }
    return { kind: found.kind, size: found.kind === 'file' ? found.size : -1, form: isRight };
  };
}

function coreStep(of) {
  const Class = CLASSES[of];
  let it = new Class();
  return (name, args) => {
    if (args === null) return it[name];
    if (name !== 'from') return it[name](...args);
    const made = Class.from(...args);
    if (made !== null) it = made;
    return made === null ? null : 'made';
  };
}

/** The same documents as an index, and as rows with postings. */
function corpusStep() {
  const index = new DeltaIndex();
  const rows = new RowTable();
  const postings = new PostingTable();
  const held = new Map();
  return (name, args) => {
    if (name === 'document') {
      const [id, terms, refs] = args;
      const row = rows.add(id);
      const before = held.get(id) ?? [];
      held.set(id, terms.map(([term]) => term));
      return [index.upsert({ id, terms, refs }), row, postings.change(row, before, terms)];
    }
    if (name === 'project') return projectRuns(args[0].map((term) => postings.runs(term)), rows.rowCount, args[1]);
    if (name === 'entries') return [rows.entries(), postings.entries(), index.totalLength];
    return index[name](...args);
  };
}

/** The answers of one case, in the form of the fixture files. */
export function run(item) {
  let folder = null;
  let step;
  if (item.of === 'projectRuns') step = (_, args) => projectRuns(...args);
  else if (item.of === 'route') step = (_, args) => route(...args);
  else if (item.of === 'corpus') step = corpusStep();
  else if (item.of === 'FileIndex') step = filesStep();
  else if (item.of === 'nodeFileHost') {
    folder = fs.realpathSync(fs.mkdtempSync(join(os.tmpdir(), 'octopick-')));
    step = hostStep(folder);
  } else step = coreStep(item.of);
  try {
    return item.steps.map(([name, args]) => answerOf(() => step(name, args === null ? null : decode(args))));
  } finally {
    if (folder !== null) fs.rmSync(folder, { recursive: true, force: true });
  }
}
