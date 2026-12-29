// A strict TypeScript consumer of the installed package: every public name, used with its type.
import { DeltaIndex, PostingTable, projectRuns, route, RowTable } from 'octopick';
import type {
  Backends, DocumentInput, Hit, PostingEntry, Projection, Route, Routed, RouteRequest, Run, WalkLimits, Walked,
} from 'octopick';
import { FileIndex } from 'octopick/files';
import type { Analyse, FileChange, FileHost, FileKind, FileOptions, FileStat, SkipReason } from 'octopick/files';
import { nodeFileHost } from 'octopick/node';

const index = new DeltaIndex();
const document: DocumentInput = { id: 'a.md', terms: [['memory', 2]] };
index.upsert(document);
const runs: Run[] = [[3, 1, 2]];
const projection: Projection | null = projectRuns(runs, 10);
const kind: Route = 'lexical';
const request: RouteRequest = { kind, query: 'memory', k: 3 };
const backends: Backends<Hit[]> = { lexical: (r) => index.lexical([r.query], r.k) };
const routed: Routed<Hit[]> = route(request, backends);
if (projection === null || routed.value[0]?.id !== 'a.md') throw new Error('wrong result');

const rows = new RowTable();
const postings = new PostingTable();
const entry: PostingEntry = ['memory', [rows.add('a.md'), 1, 2]];
postings.change(0, [], [[entry[0], 2]]);
const limits: WalkLimits = { maxDepth: 1, maxNodes: 10 };
const walked: Walked = index.walk('docs', limits);
if (postings.df('memory') !== 1 || walked.truncated) throw new Error('wrong result');

// Type-checked and never called: the file index reads the disk.
export function filesOfFolder(): FileChange {
  const stat: FileStat = { kind: 'file' satisfies FileKind, size: 0, mtime: '0', identity: '0:0' };
  const host: FileHost = { list: () => [], stat: () => stat, realpath: (path) => path, read: () => '' };
  const options: FileOptions = { root: '.', extensions: ['.md'] };
  const analyse: Analyse = () => ({ terms: [] });
  const files = new FileIndex(host, options, analyse);
  const skipped: SkipReason[] = files.refresh().skipped.map(([, reason]) => reason);
  files.search({ kind: 'exact', query: skipped.join() });
  new FileIndex(nodeFileHost(), options, analyse);
  return files.refresh();
}
console.log('consumer: compiled TypeScript passed');
