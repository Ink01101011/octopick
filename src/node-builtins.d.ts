// The part of Node's API that `node.ts` uses. It is not part of the package: the published types name no Node type.
declare module 'node:fs' {
  export interface BigIntStats {
    readonly dev: bigint;
    readonly ino: bigint;
    readonly size: bigint;
    readonly mtimeNs: bigint;
    readonly ctimeNs: bigint;
    isFile(): boolean;
    isDirectory(): boolean;
    isSymbolicLink(): boolean;
  }
  export const constants: {
    readonly O_RDONLY: number;
    readonly O_NOFOLLOW: number;
    readonly O_NONBLOCK: number;
    readonly R_OK: number;
  };
  export function accessSync(path: string, mode: number): void;
  export function closeSync(fd: number): void;
  export function fstatSync(fd: number, options: { bigint: true }): BigIntStats;
  export function lstatSync(path: string, options: { bigint: true }): BigIntStats;
  export function openSync(path: string, flags: number): number;
  export function readdirSync(path: string): string[];
  export function readlinkSync(path: string): string;
  export function readSync(fd: number, buffer: Buffer, offset: number, length: number, position: null): number;
  export function realpathSync(path: string): string;
}

interface Buffer { toString(encoding: 'utf8', start: number, end: number): string }
declare const Buffer: { alloc(size: number): Buffer };
declare const process: { readonly platform: string };
