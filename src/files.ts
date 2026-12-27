import { DeltaIndex } from './delta.js';
import { route } from './route.js';
import type { Hit, Routed, RouteRequest } from './types.js';

export type FileKind = 'file' | 'dir' | 'link' | 'other';

/**
 * mtime: nanoseconds as text. identity: what else tells one state from another, compared as a whole; `nodeFileHost` gives
 * device:inode:ctime, so that an mtime put back does not hide an edit, and more for a file that changed just now.
 */
export interface FileStat { kind: FileKind; size: number; mtime: string; identity: string }

/** All that this module knows of a file system. */
export interface FileHost {
  /** Names; null = cannot be listed. */
  list(dir: string): string[] | null;
  /** Of the link itself; null = nothing there, or a file that cannot be read. */
  stat(path: string): FileStat | null;
  realpath(path: string): string | null;
  /** Opened without following a link; null when it is not the file of `expect` any more, or is over `maxBytes`. */
  read(path: string, expect: FileStat, maxBytes: number): string | null;
}

export interface FileOptions {
  root: string;
  /** With the dot: ['.md', '.ts']. */
  extensions: readonly string[];
  /** A name, at any depth, or a path from the root with all below it; no glob. */
  ignore?: readonly string[];
  /** Default 1 MiB. */
  maxFileBytes?: number;
  /** Default 20,000. */
  maxFiles?: number;
}

export type SkipReason = 'ignored' | 'secret' | 'link' | 'outside' | 'too-large' | 'unreadable' | 'limit';

/**
 * Paths from the root, sorted; '' is the root itself. `changed` means read again: the text may be the same. 'limit' names the
 * first file left out: nothing after it is looked at.
 */
export interface FileChange {
  added: string[];
  changed: string[];
  removed: string[];
  skipped: [path: string, reason: SkipReason][];
}

/** The terms and references of a file. A lexical query is analysed too, as the text of a file with the path ''. */
export type Analyse = (path: string, text: string) => { terms: [string, number][]; refs?: string[] };

/** Left out whatever the options say. Compared without case: a disk may not tell `.ENV` from `.env`. */
const SECRET_FOLDERS: readonly string[] = ['.ssh', '.aws', '.git'];
const SECRET_FILES: readonly string[] = ['.npmrc', '.netrc', '.pypirc'];
const SECRET_ENDINGS: readonly string[] = ['.pem', '.key', '.p12'];

/**
 * As a disk without case compares names. The way over upper case folds the letters whose capital is an ASCII letter, and
 * splits ligatures; lower case before it does the same for the capital sharp s, which has no other upper case.
 */
function foldCase(name: string): string {
  return name.toLowerCase().toUpperCase().toLowerCase();
}

function isSecret(name: string): boolean {
  const folded = foldCase(name);
  if (folded.startsWith('.env') || SECRET_FOLDERS.includes(folded) || SECRET_FILES.includes(folded)) return true;
  for (const ending of SECRET_ENDINGS) if (folded.endsWith(ending)) return true;
  return false;
}

/** Whether a listed name is one part of a path, and not a way to another folder. */
function isPlainName(name: string): boolean {
  return name !== '' && name !== '.' && name !== '..' && !name.includes('/') && !name.includes('\0');
}

function checkedExtensions(extensions: readonly string[]): string[] {
  if (!Array.isArray(extensions)) throw new TypeError('invalid extensions');
  const checked: string[] = [];
  for (const extension of extensions as readonly string[]) {
    if (typeof extension !== 'string' || extension.length < 2 || !extension.startsWith('.') || extension.includes('/')) {
      throw new TypeError('invalid extensions');
    }
    checked.push(extension);
  }
  return checked;
}

function checkedIgnore(ignore: readonly string[] | undefined): Set<string> {
  const checked = new Set<string>();
  if (ignore === undefined) return checked;
  if (!Array.isArray(ignore)) throw new TypeError('invalid ignore');
  for (const entry of ignore as readonly string[]) {
    if (typeof entry !== 'string') throw new TypeError('invalid ignore');
    const path = entry.endsWith('/') ? entry.slice(0, -1) : entry;
    for (const part of path.split('/')) if (!isPlainName(part)) throw new TypeError('invalid ignore');
    checked.add(path);
  }
  return checked;
}

function checkedLimit(value: number | undefined, otherwise: number, what: string): number {
  if (value === undefined) return otherwise;
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError('invalid ' + what);
  return value;
}

function isSame(a: FileStat, b: FileStat): boolean {
  return a.kind === b.kind && a.size === b.size && a.mtime === b.mtime && a.identity === b.identity;
}

function byPath(a: readonly [string, SkipReason], b: readonly [string, SkipReason]): number {
  return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0;
}

/** The folder that holds a path; that of a name in the root, and of the root, is ''. */
function folderOf(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash < 0 ? '' : path.slice(0, slash);
}

/** The same paths with every folder above them, each once and after the one that holds it. */
function withFoldersAbove(folders: Iterable<string>): string[] {
  const all = new Set<string>(['']);
  for (const folder of folders) {
    let path = folder;
    while (!all.has(path)) {
      all.add(path);
      path = folderOf(path);
    }
  }
  return [...all].sort();
}

/** What one walk under the root found: the files to hold, in walk order, and what was left out. */
interface Found {
  paths: string[];
  stats: Map<string, FileStat>;
  skipped: [string, SkipReason][];
  /** Listed names that are not one part of a path; no disk lists one. */
  refused: [string, SkipReason][];
  /** The folders gone into, as they were then. */
  folders: Map<string, FileStat>;
}

/**
 * The files under one root, searchable by path, terms and references. No link is followed, and no secret is read. The root
 * may be a link: where it leads on the first `refresh` stays the root, and it is 'outside' once it leads elsewhere.
 */
export class FileIndex {
  private host: FileHost;
  private root: string;
  private extensions: string[];
  private ignored: Set<string>;
  private maxFileBytes: number;
  private maxFiles: number;
  private analyse: Analyse;
  /** The real path of the root; null until the first refresh that finds it. */
  private realRoot: string | null = null;
  private stats = new Map<string, FileStat>();
  private index = new DeltaIndex();
  /** Since the last refresh that returned: the paths it left in the index that were taken out, and those taken in. */
  private takenOut = new Set<string>();
  private takenIn = new Set<string>();

  constructor(host: FileHost, options: FileOptions, analyse: Analyse) {
    if (typeof host !== 'object' || host === null) throw new TypeError('invalid host');
    if (typeof options !== 'object' || options === null) throw new TypeError('invalid options');
    if (typeof analyse !== 'function') throw new TypeError('invalid analyse');
    const root = options.root;
    if (typeof root !== 'string' || root === '') throw new TypeError('invalid root');
    this.host = host;
    this.root = root;
    this.extensions = checkedExtensions(options.extensions);
    this.ignored = checkedIgnore(options.ignore);
    this.maxFileBytes = checkedLimit(options.maxFileBytes, 1048576, 'maxFileBytes');
    this.maxFiles = checkedLimit(options.maxFiles, 20000, 'maxFiles');
    this.analyse = analyse;
  }

  /**
   * Bring the index up to date. Reads only files whose stat changed. What `analyse` throws passes through: no old text
   * answers after it, and the next refresh takes in the files not reached and reports the changes of both.
   */
  refresh(): FileChange {
    const found = this.walk();
    const skipped = found.skipped;
    const gone: string[] = [];
    for (const [path, stat] of this.stats) {
      const now = found.stats.get(path);
      if (now === undefined || !isSame(now, stat)) gone.push(path);
    }
    for (const path of gone) {
      this.stats.delete(path);
      this.index.delete(path);
      if (!this.takenIn.delete(path)) this.takenOut.add(path);
    }
    for (const path of found.paths) {
      if (!this.stats.has(path)) {
        if (this.take(path, found.stats.get(path)!)) this.takenIn.add(path);
        else skipped.push([path, 'unreadable']);
      }
    }
    const reported = this.confirmed(skipped);
    for (const entry of found.refused) reported.push(entry);
    const added: string[] = [];
    const changed: string[] = [];
    for (const path of this.takenIn) {
      if (this.takenOut.delete(path)) changed.push(path);
      else added.push(path);
    }
    const removed = [...this.takenOut].sort();
    this.takenIn.clear();
    this.takenOut.clear();
    return { added: added.sort(), changed: changed.sort(), removed, skipped: reported.sort(byPath) };
  }

  /**
   * exact: the file with this path. lexical: BM25 over the terms of the query, the best `k`, default 10. related: the files
   * that name the query as a reference, all of them without `k`. Exact and related hits score 1.
   */
  search(request: RouteRequest): Routed<Hit[]> {
    return route<Hit[]>(request, {
      exact: (r) => (r.k !== 0 && this.index.has(r.query) ? [{ id: r.query, score: 1 }] : []),
      lexical: (r) => this.index.lexical(this.termsOf(r.query), r.k ?? 10),
      related: (r) => {
        const ids = this.index.related(r.query);
        const hits: Hit[] = [];
        for (const id of r.k === undefined ? ids : ids.slice(0, r.k)) hits.push({ id, score: 1 });
        return hits;
      },
    });
  }

  private termsOf(query: string): string[] {
    const analyse = this.analyse;
    const terms: string[] = [];
    for (const entry of analyse('', query).terms) terms.push(entry[0]);
    return terms;
  }

  /** Where a path from the root is on the disk. */
  private place(path: string): string {
    const root = this.realRoot!;
    if (path === '') return root;
    return root.endsWith('/') ? root + path : root + '/' + path;
  }

  /** Read one file into the index. false = it cannot be read. A file that changes just then gets a second try. */
  private take(path: string, first: FileStat): boolean {
    const place = this.place(path);
    let stat: FileStat | null = first;
    let text = this.host.read(place, first, this.maxFileBytes);
    if (text === null) {
      stat = this.host.stat(place);
      if (stat === null || stat.kind !== 'file' || stat.size > this.maxFileBytes) return false;
      text = this.host.read(place, stat, this.maxFileBytes);
      if (text === null) return false;
    }
    const analyse = this.analyse;
    const analysed = analyse(path, text);
    this.index.upsert({ id: path, terms: analysed.terms, refs: analysed.refs });
    this.stats.set(path, stat);
    return true;
  }

  /**
   * The entries whose name is still listed by its folder. A folder that was a link for the moment of its listing gives the
   * names of another folder: none of those is reported. A folder that is no longer in its place is reported 'outside'
   * instead of what was in it. It costs nothing when nothing is skipped.
   */
  private confirmed(skipped: readonly [string, SkipReason][]): [string, SkipReason][] {
    const reported: [string, SkipReason][] = [];
    const folders = new Map<string, [string, SkipReason][]>();
    for (const entry of skipped) {
      const path = entry[0];
      if (path === '') {
        reported.push(entry);
        continue;
      }
      const folder = folderOf(path);
      const inFolder = folders.get(folder);
      if (inFolder === undefined) folders.set(folder, [entry]);
      else inFolder.push(entry);
    }
    if (folders.size === 0) return reported;
    // All folders at once: each folder above them is looked at once and not once for each of them.
    const chain = withFoldersAbove(folders.keys());
    const before = new Map<string, FileStat | null>();
    for (const folder of chain) before.set(folder, this.host.stat(this.place(folder)));
    const names = new Map<string, string[] | null>();
    for (const folder of folders.keys()) names.set(folder, this.host.list(this.place(folder)));
    const steady = new Set<string>();
    for (const folder of chain) {
      const first = before.get(folder)!;
      const last = this.host.stat(this.place(folder));
      if (first === null || last === null || last.kind !== 'dir' || !isSame(first, last)) continue;
      if (folder === '' || steady.has(folderOf(folder))) steady.add(folder);
    }
    const inPlace = this.host.realpath(this.place('')) === this.place('');
    const lost: string[] = [];
    for (const [folder, entries] of folders) {
      const found = names.get(folder)!;
      let listed: Set<string> | null;
      if (inPlace && found !== null && steady.has(folder)) {
        listed = new Set<string>();
        for (const name of found) listed.add(folder === '' ? name : folder + '/' + name);
      } else listed = this.listedInPlace(folder);
      if (listed === null) lost.push(folder);
      else for (const entry of entries) if (listed.has(entry[0])) reported.push(entry);
    }
    const named = new Set<string>();
    for (const entry of reported) named.add(entry[0]);
    for (const folder of lost) if (!named.has(folder)) reported.push([folder, 'outside']);
    return reported;
  }

  /**
   * The paths that a folder lists while it, and every folder above it up to the root, stays the same folder; none when
   * that is not to be had in three tries, and null when it is not a folder in its place. A folder that is moved away and
   * back is not the same: its stat tells. For a folder that `confirmed` did not find steady among the others.
   */
  private listedInPlace(folder: string): Set<string> | null {
    const chain = [''];
    let above = '';
    if (folder !== '') {
      for (const part of folder.split('/')) {
        above = above === '' ? part : above + '/' + part;
        chain.push(above);
      }
    }
    const place = this.place(folder);
    const prefix = folder === '' ? '' : folder + '/';
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = this.folderStats(chain);
      if (before === null) return null;
      const names = this.host.list(place);
      if (names === null) break;
      const after = this.folderStats(chain);
      if (after === null || this.host.realpath(place) !== place) return null;
      let same = true;
      for (let i = 0; i < chain.length; i++) if (!isSame(before[i]!, after[i]!)) same = false;
      if (same) {
        const listed = new Set<string>();
        for (const name of names) listed.add(prefix + name);
        return listed;
      }
    }
    return new Set<string>();
  }

  /** null when one of them is not a folder. */
  private folderStats(paths: readonly string[]): FileStat[] | null {
    const stats: FileStat[] = [];
    for (const path of paths) {
      const stat = this.host.stat(this.place(path));
      if (stat === null || stat.kind !== 'dir') return null;
      stats.push(stat);
    }
    return stats;
  }

  /** Why the root cannot be walked; null = it can. */
  private rootProblem(): SkipReason | null {
    const real = this.host.realpath(this.root);
    if (real === null) return 'unreadable';
    if (this.realRoot === null) this.realRoot = real;
    if (real !== this.realRoot) return 'outside';
    if (isSecret(real.slice(real.lastIndexOf('/') + 1))) return 'secret';
    for (const part of real.split('/')) if (SECRET_FOLDERS.includes(foldCase(part))) return 'secret';
    return null;
  }

  /** Depth first, names sorted in each folder, with a list of what is left to do: depth costs no stack. */
  private walk(): Found {
    const found: Found = { paths: [], stats: new Map<string, FileStat>(), skipped: [], refused: [], folders: new Map<string, FileStat>() };
    const problem = this.rootProblem();
    if (problem !== null) {
      found.skipped.push(['', problem]);
      return found;
    }
    const pending: string[] = [];
    this.enter('', null, pending, found);
    while (pending.length > 0) {
      const path = pending.pop()!;
      if (!this.visit(path, pending, found)) {
        found.skipped.push([path, 'limit']);
        break;
      }
    }
    return found;
  }

  /** false = one file too many. */
  private visit(path: string, pending: string[], found: Found): boolean {
    const skipped = found.skipped;
    const name = path.slice(path.lastIndexOf('/') + 1);
    if (isSecret(name)) {
      skipped.push([path, 'secret']);
      return true;
    }
    if (this.ignored.has(name) || this.ignored.has(path)) {
      skipped.push([path, 'ignored']);
      return true;
    }
    const stat = this.host.stat(this.place(path));
    if (stat === null) skipped.push([path, 'unreadable']);
    else if (stat.kind === 'link') skipped.push([path, 'link']);
    else if (stat.kind === 'dir') this.enter(path, stat, pending, found);
    else if (this.isWanted(name)) {
      if (stat.kind !== 'file') skipped.push([path, 'unreadable']);
      else if (stat.size > this.maxFileBytes) skipped.push([path, 'too-large']);
      else {
        if (found.paths.length === this.maxFiles) return false;
        found.paths.push(path);
        found.stats.set(path, stat);
      }
    }
    return true;
  }

  private isWanted(name: string): boolean {
    for (const extension of this.extensions) if (name.length > extension.length && name.endsWith(extension)) return true;
    return false;
  }

  /** Put what a folder holds on `pending`, the first name last. `first`: its stat before now; null for the root. */
  private enter(folder: string, first: FileStat | null, pending: string[], found: Found): void {
    const place = this.place(folder);
    const names = this.host.list(place);
    if (names === null) {
      found.skipped.push([folder, 'unreadable']);
      return;
    }
    // A link put in the place of the folder since its stat, or of one above it: the names may be those of another folder.
    // When it and the folder that holds it are what they were, neither has happened; only else is every part looked at.
    const now = this.host.stat(place);
    const above = folder === '' ? undefined : found.folders.get(folderOf(folder));
    let steady = false;
    if (first !== null && now !== null && above !== undefined && isSame(first, now)) {
      const aboveNow = this.host.stat(this.place(folderOf(folder)));
      steady = aboveNow !== null && isSame(above, aboveNow);
    }
    if (now !== null) found.folders.set(folder, now);
    if (!steady && this.host.realpath(place) !== place) {
      found.skipped.push([folder, 'outside']);
      return;
    }
    const prefix = folder === '' ? '' : folder + '/';
    const sorted = [...new Set(names)].sort();
    for (let i = sorted.length - 1; i >= 0; i--) {
      const name = sorted[i]!;
      if (isPlainName(name)) pending.push(prefix + name);
      else found.refused.push([prefix + name, 'outside']);
    }
  }
}
