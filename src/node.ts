import {
  accessSync, closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readlinkSync, readSync, realpathSync,
} from 'node:fs';
import type { BigIntStats } from 'node:fs';
import type { FileHost, FileKind, FileStat } from './files.js';

/**
 * Milliseconds. The clock of a file system may stand still for as long as two seconds, and an edit within one tick leaves
 * no trace in a stat.
 */
const SETTLED_AFTER = 2000;

/** macOS: open refuses a link in any part of the path, not only the last. Node has no name for it. */
const O_NOFOLLOW_ANY = 0x20000000;

function kindOf(stats: BigIntStats): FileKind {
  if (stats.isFile()) return 'file';
  if (stats.isDirectory()) return 'dir';
  return stats.isSymbolicLink() ? 'link' : 'other';
}

function statOf(stats: BigIntStats): FileStat {
  return {
    kind: kindOf(stats),
    size: Number(stats.size),
    mtime: String(stats.mtimeNs),
    identity: String(stats.dev) + ':' + String(stats.ino) + ':' + String(stats.ctimeNs),
  };
}

function isSame(a: FileStat, b: FileStat): boolean {
  return a.kind === b.kind && a.size === b.size && a.mtime === b.mtime && a.identity === b.identity;
}

/** Whether the file changed so short a time ago that its next edit may have the same times. So is one from the future. */
function isYoung(stats: BigIntStats, now: number): boolean {
  return now - Number(stats.mtimeNs) / 1e6 < SETTLED_AFTER || now - Number(stats.ctimeNs) / 1e6 < SETTLED_AFTER;
}

/** `expect` without what `stat` adds to the identity of a young file. */
function settled(expect: FileStat): FileStat {
  return { ...expect, identity: expect.identity.split(':').slice(0, 3).join(':') };
}

/** Open for reading without following a link. Non-blocking: a FIFO put in the place of the file does not hold the process. */
function openPlain(path: string): number {
  const noFollow = process.platform === 'darwin' ? O_NOFOLLOW_ANY : constants.O_NOFOLLOW;
  return openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | noFollow);
}

/**
 * Whether the open file was reached without a link in a folder of its path. On macOS `openPlain` has settled it; elsewhere
 * the system says where the open file is. Throws where there is no /proc: no other question is safe from a link that is
 * taken away in between.
 */
function isPlain(fd: number, path: string): boolean {
  return process.platform === 'darwin' || readlinkSync('/proc/self/fd/' + String(fd)) === path;
}

/** The text of an open file of exactly `expect.size` bytes; null when it is another file, or changes meanwhile. */
function readOpen(fd: number, path: string, expect: FileStat): string | null {
  if (!isSame(statOf(fstatSync(fd, { bigint: true })), expect) || !isPlain(fd, path)) return null;
  // One byte more than expected: a file that grew fills it.
  const room = expect.size + 1;
  const bytes = Buffer.alloc(room);
  let length = 0;
  while (length < room) {
    const count = readSync(fd, bytes, length, room - length, null);
    if (count === 0) break;
    length += count;
  }
  if (length !== expect.size || !isSame(statOf(fstatSync(fd, { bigint: true })), expect)) return null;
  return bytes.toString('utf8', 0, length);
}

/**
 * The file system of this process. Every failure answers null. `stat` also answers null for a file that this process may
 * not read, and a file changed less than two seconds ago has another identity at each `stat`. `read` takes a path without
 * links (as `realpath` gives it), and decodes UTF-8 with U+FFFD for invalid bytes. On Linux it needs /proc.
 */
export function nodeFileHost(): FileHost {
  let looks = 0;
  return {
    list(dir: string): string[] | null {
      try {
        return readdirSync(dir);
      } catch {
        return null;
      }
    },
    stat(path: string): FileStat | null {
      try {
        // Before the stat: a pause between the two must not make the file look old.
        const now = Date.now();
        const stats = lstatSync(path, { bigint: true });
        const found = statOf(stats);
        if (found.kind !== 'file') return found;
        accessSync(path, constants.R_OK);
        if (!isYoung(stats, now)) return found;
        // The count tells two looks within one millisecond apart.
        looks += 1;
        return { ...found, identity: found.identity + ':' + String(now) + ':' + String(looks) };
      } catch {
        return null;
      }
    },
    realpath(path: string): string | null {
      try {
        return realpathSync(path);
      } catch {
        return null;
      }
    },
    read(path: string, expect: FileStat, maxBytes: number): string | null {
      if (expect.kind !== 'file' || expect.size > maxBytes) return null;
      let fd: number;
      try {
        fd = openPlain(path);
      } catch {
        return null;
      }
      try {
        return readOpen(fd, path, settled(expect));
      } catch {
        return null;
      } finally {
        closeSync(fd);
      }
    },
  };
}
