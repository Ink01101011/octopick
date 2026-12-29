import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from 'octopick';

const answer = (request) => request;
const refused = (message) => ({ name: 'TypeError', message });

for (const [name, request, message] of [
  ['request: null', null, 'invalid request'],
  ['request: text', 'exact', 'invalid request'],
  ['kind: absent', { query: 'x' }, 'invalid route'],
  ['kind: unknown', { kind: 'vector', query: 'x' }, 'invalid route'],
  ['kind: __proto__', { kind: '__proto__', query: 'x' }, 'invalid route'],
  ['kind: constructor', { kind: 'constructor', query: 'x' }, 'invalid route'],
  ['kind: an array', { kind: ['exact'], query: 'x' }, 'invalid route'],
  ['query: absent', { kind: 'exact' }, 'invalid query'],
  ['query: a number', { kind: 'exact', query: 1 }, 'invalid query'],
  ['k: below 0', { kind: 'exact', query: 'x', k: -1 }, 'invalid k'],
  ['k: NaN', { kind: 'exact', query: 'x', k: NaN }, 'invalid k'],
  ['k: 2^53', { kind: 'exact', query: 'x', k: 2 ** 53 }, 'invalid k'],
  ['k: null', { kind: 'exact', query: 'x', k: null }, 'invalid k'],
  ['fallback: not lexical', { kind: 'semantic', query: 'x', fallback: 'exact' }, 'invalid fallback'],
]) {
  test('route refuses, and asks no backend: ' + name, () => {
    const never = () => assert.fail('asked');
    assert.throws(() => route(request, { exact: never, lexical: never, related: never, semantic: never }), refused(message));
  });
}

test('route refuses backends that are none', () => {
  const request = { kind: 'exact', query: 'x' };
  assert.throws(() => route(request, null), refused('invalid backends'));
  assert.throws(() => route(request, { exact: 1 }), refused('invalid backend'));
  assert.throws(() => route({ kind: 'semantic', query: 'x', fallback: 'lexical' }, { lexical: null }), refused('invalid backend'));
});

test('route hands the request on and says who answered', () => {
  const request = Object.freeze({ kind: 'semantic', query: '', k: 0, fallback: 'lexical' });
  assert.deepEqual(route(request, { semantic: answer, lexical: () => assert.fail('asked') }), { route: 'semantic', value: request });
  assert.deepEqual(route(request, { lexical: answer }), { route: 'lexical', value: { ...request, kind: 'lexical' } });
});

test('route: the fallback gets what a class instance answers, from getters and inherited fields', () => {
  class Base { get query() { return 'x'; } get k() { return 3; } }
  class Request extends Base { get kind() { return 'semantic'; } get fallback() { return 'lexical'; } }
  assert.deepEqual(route(new Request(), { lexical: answer }).value, { kind: 'lexical', query: 'x', k: 3, fallback: 'lexical' });
  const inherited = Object.create({ kind: 'semantic', query: 'y', fallback: 'lexical' });
  const got = route(inherited, { lexical: answer }).value;
  assert.deepEqual(got, { kind: 'lexical', query: 'y', fallback: 'lexical' });
  assert.equal(Object.hasOwn(got, 'k'), false);
});

test('route: the fallback gets the values that were checked, each read once', () => {
  const reads = {};
  const once = (name, first) => ({ enumerable: true, get: () => (reads[name] = (reads[name] ?? 0) + 1) === 1 ? first : 7 });
  const request = Object.defineProperties({}, {
    kind: once('kind', 'semantic'), query: once('query', 'x'), k: once('k', 2), fallback: once('fallback', 'lexical'),
  });
  assert.deepEqual(route(request, { lexical: answer }).value, { kind: 'lexical', query: 'x', k: 2, fallback: 'lexical' });
  assert.deepEqual(reads, { kind: 1, query: 1, k: 1, fallback: 1 });
});

test('route: a route without a backend is unsupported, not a wrong argument', () => {
  const unsupported = (error) => error.constructor === Error && error.message.startsWith('unsupported route: ');
  assert.throws(() => route({ kind: 'exact', query: 'x', fallback: 'lexical' }, { lexical: answer }), unsupported);
  assert.throws(() => route({ kind: 'semantic', query: 'x' }, { lexical: answer }), unsupported);
  assert.throws(() => route({ kind: 'semantic', query: 'x', fallback: 'lexical' }, { exact: answer }), unsupported);
  assert.throws(() => route({ kind: 'exact', query: 'x' }, { exact: undefined }), unsupported);
  assert.throws(() => route({ kind: 'exact', query: 'x' }, Object.create({ exact: answer })), unsupported);
});

test('route takes backends from own keys only', () => {
  const backends = Object.create({ exact: answer, lexical: answer, semantic: answer });
  const request = { kind: 'semantic', query: 'x', fallback: 'lexical' };
  assert.throws(() => route(request, backends), { name: 'Error', message: 'unsupported route: semantic' });
  backends.lexical = answer;
  assert.equal(route(request, backends).route, 'lexical');
});

test('route: what a backend throws passes through', () => {
  const failure = new RangeError('disk');
  const throws = () => { throw failure; };
  const request = { kind: 'semantic', query: 'x', fallback: 'lexical' };
  assert.throws(() => route(request, { semantic: throws, lexical: () => assert.fail('asked') }), (error) => error === failure);
  assert.throws(() => route(request, { lexical: throws }), (error) => error === failure);
  for (const kind of ['exact', 'lexical', 'related']) {
    assert.throws(() => route({ kind, query: 'x' }, { [kind]: throws, semantic: () => assert.fail('asked') }), (error) => error === failure);
  }
});
