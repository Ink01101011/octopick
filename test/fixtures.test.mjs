import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as core from 'octopick';
import { FileIndex } from 'octopick/files';
import { run } from '../fixtures/run.mjs';

const folder = new URL('../fixtures/', import.meta.url);
const files = fs.readdirSync(folder).filter((name) => name.endsWith('.json')).sort();
const read = (name) => JSON.parse(fs.readFileSync(new URL(name, folder), 'utf8'));

for (const name of files) {
  test('the answers of ' + name, () => {
    for (const item of read(name)) {
      const answers = run(item);
      item.steps.forEach(([call, args, answer], i) => {
        // As text: it tells the order of keys apart, and every double by its shortest digits.
        assert.equal(JSON.stringify(answers[i]), JSON.stringify(answer), `${item.name}, step ${i}: ${call} ${JSON.stringify(args)}`);
      });
    }
  });
}

test('the fixtures call every public part', () => {
  const PRIVATE = {
    RowTable: ['takeLowest'], PostingTable: ['scan', 'count'], DeltaIndex: ['remove'],
    FileIndex: ['termsOf', 'place', 'take', 'rootProblem', 'walk', 'visit', 'isWanted', 'enter', 'confirmed', 'listedInPlace', 'folderStats'],
  };
  const called = new Set();
  for (const name of files) for (const item of read(name)) for (const [call] of item.steps) called.add(item.of + '.' + call);
  const wanted = ['projectRuns.projectRuns', 'route.route', 'RowTable.from', 'PostingTable.from', 'FileIndex.new'];
  for (const name of ['list', 'stat', 'realpath', 'read']) wanted.push('nodeFileHost.' + name);
  for (const [name, Class] of Object.entries({ ...core, FileIndex })) {
    if (Class.prototype === undefined || PRIVATE[name] === undefined) continue;
    for (const key of Object.getOwnPropertyNames(Class.prototype)) {
      if (key !== 'constructor' && !PRIVATE[name].includes(key)) wanted.push(name + '.' + key);
    }
  }
  assert.deepEqual(wanted.filter((name) => !called.has(name)), []);
  assert.ok(wanted.length > 25);
});

test('1,000 random corpora', () => assert.equal(read('corpora.json').length, 1000));
