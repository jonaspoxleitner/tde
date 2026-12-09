import type { Dirent } from 'node:fs';
import { open, readdir, realpath, type FileHandle } from 'node:fs/promises';
import path from 'node:path';

import { imageMime, MAX_IMAGE_BYTES, toImageData, type ImageData } from './images.ts';

export const MAX_DIR_ENTRIES = 2000;
export const MAX_FILE_BYTES = 1 << 20;
export const MAX_FILE_LINES = 20_000;

const GIT_DIR = '.git';
const BINARY_SNIFF_BYTES = 8 * 1024;
const IMAGE_SNIFF_BYTES = 16;
const OUTSIDE_LABEL = 'outside repository';

export type EntryKind = 'dir' | 'file' | 'symlink';

export type TreeEntry = {
  name: string;
  path: string;
  kind: EntryKind;
};

export type DirectoryListing = {
  entries: TreeEntry[];
  truncated: boolean;
};

export type FileContent =
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'binary' }
  | { kind: 'image'; image: ImageData }
  | { kind: 'image-too-large'; bytes: number };

type FileRead = { bytes: Buffer; size: number };

function displayPath(relPath: string): string {
  return relPath === '' ? '.' : relPath;
}

function errorCode(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | null | undefined)?.code;
  if (typeof code === 'string') return code;

  return error instanceof Error ? error.message : String(error);
}

function directoryFailure(relPath: string, error: unknown): Error {
  return new Error(`cannot read ${displayPath(relPath)}: ${errorCode(error)}`);
}

function fileFailure(relPath: string, error: unknown): Error {
  const code = errorCode(error);
  if (code === 'ENOENT' || code === 'ENOTDIR') return new Error(`${displayPath(relPath)} no longer exists`);

  return new Error(`cannot read ${displayPath(relPath)}: ${code}`);
}

function outsideFailure(relPath: string): Error {
  return new Error(`cannot read ${displayPath(relPath)}: ${OUTSIDE_LABEL}`);
}

function childPath(relPath: string, name: string): string {
  return relPath === '' ? name : `${relPath}/${name}`;
}

function kindOf(dirent: Dirent): EntryKind {
  if (dirent.isSymbolicLink()) return 'symlink';
  if (dirent.isDirectory()) return 'dir';

  return 'file';
}

function groupRank(kind: EntryKind): number {
  return kind === 'dir' ? 0 : 1;
}

function compareEntries(left: TreeEntry, right: TreeEntry): number {
  const rank = groupRank(left.kind) - groupRank(right.kind);
  if (rank !== 0) return rank;

  const leftName = left.name.toLowerCase();
  const rightName = right.name.toLowerCase();
  if (leftName !== rightName) return leftName < rightName ? -1 : 1;
  if (left.name === right.name) return 0;

  return left.name < right.name ? -1 : 1;
}

export async function readDirectory(root: string, relPath: string): Promise<DirectoryListing> {
  let dirents: Dirent[];
  try {
    dirents = await readdir(path.resolve(root, relPath), { withFileTypes: true });
  } catch (error) {
    throw directoryFailure(relPath, error);
  }

  const entries = dirents
    .filter((dirent) => dirent.name !== GIT_DIR)
    .map((dirent): TreeEntry => ({
      name: dirent.name,
      path: childPath(relPath, dirent.name),
      kind: kindOf(dirent),
    }))
    .sort(compareEntries);

  if (entries.length <= MAX_DIR_ENTRIES) return { entries, truncated: false };

  return { entries: entries.slice(0, MAX_DIR_ENTRIES), truncated: true };
}

function assertRepoPath(relPath: string): void {
  if (path.isAbsolute(relPath) || relPath.split(/[\\/]/).includes('..')) throw outsideFailure(relPath);
}

async function resolveInside(root: string, relPath: string): Promise<string> {
  const target = path.resolve(root, relPath);
  let realRoot: string;
  let realTarget: string;

  try {
    realRoot = await realpath(root);
    realTarget = await realpath(target);
  } catch (error) {
    throw fileFailure(relPath, error);
  }

  if (realTarget !== realRoot && !realTarget.startsWith(`${realRoot}${path.sep}`)) throw outsideFailure(relPath);

  return realTarget;
}

function limitLines(text: string): { text: string; truncated: boolean } {
  const lines = text.split('\n');
  const lineCount = lines.length > 1 && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length;
  if (lineCount <= MAX_FILE_LINES) return { text, truncated: false };

  return { text: lines.slice(0, MAX_FILE_LINES).join('\n'), truncated: true };
}

async function readAtMost(target: string, relPath: string, limit: number): Promise<FileRead> {
  let handle: FileHandle;
  try {
    handle = await open(target, 'r');
  } catch (error) {
    throw fileFailure(relPath, error);
  }

  try {
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, limit));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    return { bytes: buffer.subarray(0, bytesRead), size };
  } catch (error) {
    throw fileFailure(relPath, error);
  } finally {
    await handle.close();
  }
}

export async function isImageFile(root: string, relPath: string): Promise<boolean> {
  try {
    assertRepoPath(relPath);
    const target = await resolveInside(root, relPath);
    const { bytes } = await readAtMost(target, relPath, IMAGE_SNIFF_BYTES);

    return imageMime(bytes) !== null;
  } catch {
    return false;
  }
}

export async function readFileContent(root: string, relPath: string): Promise<FileContent> {
  assertRepoPath(relPath);
  const target = await resolveInside(root, relPath);
  const { bytes, size } = await readAtMost(target, relPath, MAX_FILE_BYTES);
  const mime = imageMime(bytes);

  if (mime !== null) {
    if (size > MAX_IMAGE_BYTES) return { kind: 'image-too-large', bytes: size };

    const complete = size > bytes.length ? (await readAtMost(target, relPath, MAX_IMAGE_BYTES)).bytes : bytes;
    const image = toImageData(complete, mime);
    if (image !== null) return { kind: 'image', image };

    return { kind: 'binary' };
  }

  if (bytes.subarray(0, BINARY_SNIFF_BYTES).includes(0)) return { kind: 'binary' };

  const limited = limitLines(bytes.toString('utf8'));

  return { kind: 'text', text: limited.text, truncated: limited.truncated || size > MAX_FILE_BYTES };
}
