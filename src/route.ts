import type { Backends, Route, Routed, RouteRequest } from './types.js';

const ROUTES: readonly string[] = ['exact', 'lexical', 'related', 'semantic'];

function backendOf<R>(backends: Backends<R>, kind: Route): ((r: RouteRequest) => R) | undefined {
  if (!Object.hasOwn(backends, kind)) return undefined;
  const backend = backends[kind];
  if (backend !== undefined && typeof backend !== 'function') throw new TypeError('invalid backend');
  return backend;
}

/**
 * Ask the backend of `request.kind` and say which one answered. A route without a backend throws: it is unsupported,
 * not a "no hit". Only a semantic request with `fallback: 'lexical'` may go elsewhere, and only when there is no
 * semantic backend. What a backend throws passes through.
 */
export function route<R>(request: RouteRequest, backends: Backends<R>): Routed<R> {
  if (typeof request !== 'object' || request === null) throw new TypeError('invalid request');
  if (typeof backends !== 'object' || backends === null) throw new TypeError('invalid backends');
  const kind = request.kind;
  const query = request.query;
  const k = request.k;
  const fallback = request.fallback;
  if (typeof kind !== 'string' || !ROUTES.includes(kind)) throw new TypeError('invalid route');
  if (typeof query !== 'string') throw new TypeError('invalid query');
  if (k !== undefined && (!Number.isSafeInteger(k) || k < 0)) throw new TypeError('invalid k');
  if (fallback !== undefined && fallback !== 'lexical') throw new TypeError('invalid fallback');
  const backend = backendOf(backends, kind);
  if (backend !== undefined) return { route: kind, value: backend(request) };
  if (kind === 'semantic' && fallback === 'lexical') {
    const lexical = backendOf(backends, 'lexical');
    if (lexical !== undefined) {
      // From the values read and checked above: a copy of the request would lose getters and inherited fields.
      const checked: RouteRequest = { kind: 'lexical', query, fallback };
      if (k !== undefined) checked.k = k;
      return { route: 'lexical', value: lexical(checked) };
    }
  }
  throw new Error('unsupported route: ' + kind);
}
