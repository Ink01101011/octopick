/** Flat triples [firstRow, rowCount, weight, ...]: rows ascending, no overlap, rowCount >= 1, weight finite and >= 0. */
export type Run = readonly number[];

export interface Projection {
  /** Original rows with a weight above 0 in at least one run, ascending. */
  ids: number[];
  /** One per input run, same order; rows are positions in `ids`. Weight-0 parts are left out. */
  runs: number[][];
}

/** A term and its run of rows, the stored form of a posting. */
export type PostingEntry = readonly [term: string, run: readonly number[]];

export interface DocumentInput {
  /** Not empty. */
  id: string;
  /** Each term once and not empty; weight: safe integer > 0. */
  terms: readonly (readonly [term: string, weight: number])[];
  /** Not empty strings; a repeated one counts once. */
  refs?: readonly string[];
}

export interface Hit { id: string; score: number }

/** Both are safe integers >= 0. */
export interface WalkLimits { maxDepth: number; maxNodes: number }

export interface Walked { ids: string[]; truncated: boolean }

export type Route = 'exact' | 'lexical' | 'related' | 'semantic';

export interface RouteRequest {
  kind: Route;
  query: string;
  /** Safe integer >= 0. */
  k?: number;
  /** Where a semantic request goes when there is no semantic backend. */
  fallback?: 'lexical';
}

export interface Backends<R> {
  exact?: (r: RouteRequest) => R;
  lexical?: (r: RouteRequest) => R;
  related?: (r: RouteRequest) => R;
  semantic?: (r: RouteRequest) => R;
}

export interface Routed<R> { route: Route; value: R }
