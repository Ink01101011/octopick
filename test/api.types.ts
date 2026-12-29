// Checked by types.test.mjs against the built declarations: each line is an error when that part of the public API changes.
import * as core from 'octopick';
import type {
  Backends, DocumentInput, Hit, PostingEntry, Projection, Route, Routed, RouteRequest, Run, WalkLimits, Walked,
} from 'octopick';
import * as files from 'octopick/files';
import type { Analyse, FileChange, FileHost, FileKind, FileOptions, FileStat, SkipReason } from 'octopick/files';
import * as node from 'octopick/node';

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
declare function same<A, B>(yes: Same<A, B>): void;
type Members<T> = { [K in keyof T]: T[K] };

same<Run, readonly number[]>(true);
same<Members<Projection>, { ids: number[]; runs: number[][] }>(true);
same<typeof core.projectRuns, (runs: readonly Run[], rowCount: number, maxShare?: number) => Projection | null>(true);

same<ConstructorParameters<typeof core.RowTable>, []>(true);
same<Exclude<keyof typeof core.RowTable, 'prototype'>, 'from'>(true);
same<typeof core.RowTable.from, (ids: readonly (string | null)[]) => core.RowTable | null>(true);
same<Members<core.RowTable>, {
  readonly size: number;
  readonly rowCount: number;
  row: (id: string) => number;
  id: (row: number) => string | null;
  add: (id: string) => number;
  delete: (id: string) => number;
  entries: () => (string | null)[];
}>(true);

same<PostingEntry, readonly [term: string, run: readonly number[]]>(true);
same<ConstructorParameters<typeof core.PostingTable>, []>(true);
same<Exclude<keyof typeof core.PostingTable, 'prototype'>, 'from'>(true);
same<typeof core.PostingTable.from, (entries: readonly PostingEntry[]) => core.PostingTable | null>(true);
same<Members<core.PostingTable>, {
  runs: (term: string) => number[];
  df: (term: string) => number;
  change: (row: number, before: readonly string[], after: readonly (readonly [string, number])[]) => string[];
  entries: () => [string, number[]][];
}>(true);

same<Members<DocumentInput>, {
  id: string;
  terms: readonly (readonly [term: string, weight: number])[];
  refs?: readonly string[];
}>(true);
same<Members<Hit>, { id: string; score: number }>(true);
same<Members<WalkLimits>, { maxDepth: number; maxNodes: number }>(true);
same<Members<Walked>, { ids: string[]; truncated: boolean }>(true);
same<ConstructorParameters<typeof core.DeltaIndex>, []>(true);
same<Exclude<keyof typeof core.DeltaIndex, 'prototype'>, never>(true);
same<Members<core.DeltaIndex>, {
  readonly size: number;
  readonly totalLength: number;
  has: (id: string) => boolean;
  df: (term: string) => number;
  upsert: (document: DocumentInput) => boolean;
  delete: (id: string) => boolean;
  related: (ref: string) => string[];
  walk: (start: string, limits: WalkLimits) => Walked;
  lexical: (terms: readonly string[], k?: number) => Hit[];
}>(true);

same<Route, 'exact' | 'lexical' | 'related' | 'semantic'>(true);
same<Members<RouteRequest>, { kind: Route; query: string; k?: number; fallback?: 'lexical' }>(true);
type Backend = (r: RouteRequest) => Hit;
same<Members<Backends<Hit>>, { exact?: Backend; lexical?: Backend; related?: Backend; semantic?: Backend }>(true);
same<Members<Routed<Hit>>, { route: Route; value: Hit }>(true);
same<typeof core.route, <R>(request: RouteRequest, backends: Backends<R>) => Routed<R>>(true);

same<FileKind, 'file' | 'dir' | 'link' | 'other'>(true);
same<Members<FileStat>, { kind: FileKind; size: number; mtime: string; identity: string }>(true);
same<Members<FileHost>, {
  list: (dir: string) => string[] | null;
  stat: (path: string) => FileStat | null;
  realpath: (path: string) => string | null;
  read: (path: string, expect: FileStat, maxBytes: number) => string | null;
}>(true);
same<Members<FileOptions>, {
  root: string;
  extensions: readonly string[];
  ignore?: readonly string[];
  maxFileBytes?: number;
  maxFiles?: number;
}>(true);
same<SkipReason, 'ignored' | 'secret' | 'link' | 'outside' | 'too-large' | 'unreadable' | 'limit'>(true);
same<Members<FileChange>, {
  added: string[];
  changed: string[];
  removed: string[];
  skipped: [path: string, reason: SkipReason][];
}>(true);
same<Analyse, (path: string, text: string) => { terms: [string, number][]; refs?: string[] }>(true);
same<ConstructorParameters<typeof files.FileIndex>, [host: FileHost, options: FileOptions, analyse: Analyse]>(true);
same<Exclude<keyof typeof files.FileIndex, 'prototype'>, never>(true);
same<Members<files.FileIndex>, {
  refresh: () => FileChange;
  search: (request: RouteRequest) => Routed<Hit[]>;
}>(true);
same<typeof node.nodeFileHost, () => FileHost>(true);
